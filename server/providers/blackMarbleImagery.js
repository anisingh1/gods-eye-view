import { readFile, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { BLACK_MARBLE_ROOT, createBlackMarbleCache } from './blackMarble.js';
import {
  cellBounds,
  overlaps,
  rasterFingerprint,
  tileBounds,
} from './blackMarbleRaster.js';
import {
  coalesceProxyRequest,
  readResponseBytesCapped,
  readResponseJsonCapped,
} from '../../src/sources/httpBody.js';

const HD_ORIGIN = 'https://openveda.cloud';
const HD_COLLECTION = 'nightlights-hd-monthly';
const HD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const unavailable = () =>
  Object.assign(new Error('Black Marble imagery unavailable'), { status: 503 });

export async function discoverBlackMarbleHd(fetchImpl, signal) {
  let url = new URL(`${HD_ORIGIN}/api/stac/search`);
  for (const [key, value] of Object.entries({
    collections: HD_COLLECTION,
    limit: '1000',
    fields: 'id,bbox,properties.start_datetime,properties.end_datetime',
  }))
    url.searchParams.set(key, value);
  const latest = new Map();
  for (let page = 0; page < 8; page++) {
    if (
      url.origin !== HD_ORIGIN ||
      url.pathname !== '/api/stac/search' ||
      url.searchParams.get('collections') !== HD_COLLECTION
    )
      throw new Error('Unapproved HD catalog page');
    const timed = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const response = await fetchImpl(url.href, {
      signal: timed,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('HD catalog unavailable');
    }
    const body = await readResponseJsonCapped(response, 4 * 1024 * 1024, timed);
    if (!Array.isArray(body.features) || body.features.length > 1000)
      throw new Error('Invalid HD catalog');
    for (const item of body.features) {
      const region = item.id?.replace(/_\d{6}(?:_cog)?$/, '');
      const bbox = item.bbox;
      const start = item.properties?.start_datetime;
      const end = item.properties?.end_datetime;
      if (
        !HD_ID.test(item.id) ||
        region === item.id ||
        item.collection !== HD_COLLECTION ||
        !Array.isArray(bbox) ||
        bbox.length !== 4 ||
        !bbox.every(Number.isFinite) ||
        bbox[0] < -180 ||
        bbox[2] > 180 ||
        bbox[1] < -90 ||
        bbox[3] > 90 ||
        bbox[0] >= bbox[2] ||
        bbox[1] >= bbox[3] ||
        !Number.isFinite(Date.parse(start)) ||
        !Number.isFinite(Date.parse(end)) ||
        Date.parse(start) > Date.parse(end)
      )
        throw new Error('Invalid HD item');
      const previous = latest.get(region);
      if (!previous || Date.parse(end) > Date.parse(previous.end))
        latest.set(region, { id: item.id, bbox, start, end });
    }
    const next = body.links?.find((link) => link.rel === 'next');
    if (!next) {
      if (!latest.size) throw new Error('Empty HD catalog');
      // Some newer products cover only part of an older city's footprint.
      // Keep both regional series, compositing the newest valid pixels last.
      return [...latest.values()].sort(
        (a, b) =>
          Date.parse(a.end) - Date.parse(b.end) || a.id.localeCompare(b.id),
      );
    }
    url = new URL(next.href);
  }
  throw new Error('HD catalog exceeds page budget');
}

/** Global observations are local; public HD imagery is fetched only in covered tiles. */
export function createBlackMarbleImagery({
  root = BLACK_MARBLE_ROOT,
  cache = createBlackMarbleCache({ root }),
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  let active, worker, ready, metadata;
  let state = null;
  let regions = [];
  let hdIssue = null;
  let hdRetryAt = 0;
  let hdDiscovery = null;
  let nextId = 0;
  let ownsLock = false;
  const controller = new AbortController();
  const pending = new Map();
  const inFlight = new Map();
  const tiles = new Map();
  const hdWaiters = [];
  let activeHd = 0;
  const lock = path.join(root, 'raster.lock');

  async function acquireLock() {
    await mkdir(root, { recursive: true });
    for (let attempt = 0; attempt < 1800; attempt++) {
      controller.signal.throwIfAborted();
      try {
        const handle = await open(lock, 'wx', 0o600);
        await handle.writeFile(String(process.pid));
        await handle.close();
        ownsLock = true;
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      let contents;
      try {
        contents = await readFile(lock, 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      const pid = Number(contents);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw unavailable();
      try {
        process.kill(pid, 0);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
        if ((await readFile(lock, 'utf8')) === contents)
          await rm(lock, { force: true });
        continue;
      }
      await delay(1000, undefined, { signal: controller.signal });
    }
    throw unavailable();
  }

  async function releaseLock() {
    if (!ownsLock) return;
    ownsLock = false;
    await rm(lock, { force: true });
  }

  async function prepare() {
    state = { state: 'preparing', completedFiles: 0, totalFiles: 0 };
    await acquireLock();
    const inventory = JSON.parse(
      await readFile(path.join(root, 'inventory.json'), 'utf8'),
    );
    if (!Array.isArray(inventory.cells) || inventory.cells.length !== 648)
      throw unavailable();
    const cells = inventory.cells
      .filter((cell) => cell.available)
      .map(({ tile, name, date, sha256 }) => {
        cellBounds(tile);
        if (
          /^VJ146A2\.A\d{7}\.(h\d{2}v\d{2})\.002\.\d{13}\.h5$/.exec(
            name,
          )?.[1] !== tile ||
          !/^[a-f0-9]{64}$/.test(sha256) ||
          !Number.isFinite(Date.parse(date))
        )
          throw unavailable();
        return { tile, name, date, sha256 };
      });
    if (
      !cells.length ||
      new Set(cells.map((cell) => cell.tile)).size !== cells.length
    )
      throw unavailable();
    state.totalFiles = cells.length;
    worker = new Worker(new URL('./blackMarbleWorker.js', import.meta.url), {
      workerData: { root, cells, fingerprint: rasterFingerprint(cells) },
      execArgv: [],
    });
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        state = { state: 'failed', issue: 'raster_preparation_timeout' };
        reject(unavailable());
        void worker.terminate();
      }, 30 * 60_000);
      timer.unref();
      worker.on('message', (message) => {
        if (message.type === 'progress')
          state = {
            state: 'preparing',
            completedFiles: message.completedFiles,
            totalFiles: message.totalFiles,
          };
        if (message.type === 'ready') {
          clearTimeout(timer);
          metadata = {
            dateRange: message.dateRange,
            totalFiles: message.totalFiles,
          };
          resolve();
        }
        if (message.type === 'failed') {
          clearTimeout(timer);
          state = { state: 'failed', issue: message.issue };
          reject(unavailable());
        }
        if (message.type === 'tile' || message.type === 'tile-error') {
          const task = pending.get(message.id);
          if (!task) return;
          pending.delete(message.id);
          clearTimeout(task.timer);
          if (message.type === 'tile') task.resolve(Buffer.from(message.bytes));
          else task.reject(unavailable());
        }
      });
      const failed = () => {
        clearTimeout(timer);
        state = { state: 'failed', issue: 'raster_worker_unavailable' };
        reject(unavailable());
        for (const task of pending.values()) {
          clearTimeout(task.timer);
          task.reject(unavailable());
        }
        pending.clear();
      };
      worker.on('error', failed);
      worker.on('exit', failed);
    });
    await ready;
    await releaseLock();
  }

  function globalTile(at) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        state = { state: 'failed', issue: 'raster_tile_timeout' };
        reject(unavailable());
        void worker.terminate();
      }, 30_000);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ id, at });
    });
  }

  function hdSlot() {
    controller.signal.throwIfAborted();
    if (activeHd < 4) {
      activeHd++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        abort() {
          hdWaiters.splice(hdWaiters.indexOf(waiter), 1);
          reject(controller.signal.reason);
        },
      };
      controller.signal.addEventListener('abort', waiter.abort, { once: true });
      hdWaiters.push(waiter);
    });
  }

  function releaseHd() {
    const waiter = hdWaiters.shift();
    if (waiter) {
      controller.signal.removeEventListener('abort', waiter.abort);
      waiter.resolve();
    } else activeHd--;
  }

  async function hdTile(region, at) {
    await hdSlot();
    try {
      return await fetchHdTile(region, at);
    } finally {
      releaseHd();
    }
  }

  async function fetchHdTile(region, at) {
    const url = `${HD_ORIGIN}/api/raster/collections/${HD_COLLECTION}/items/${region.id}/tiles/WebMercatorQuad/${at.z}/${at.x}/${at.y}.png?assets=cog_default&bidx=1&rescale=0,255&colormap_name=inferno&nodata=0`;
    const timed = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15_000),
    ]);
    const response = await fetchImpl(url, { signal: timed, redirect: 'error' });
    if (
      !response.ok ||
      response.headers.get('content-type')?.split(';')[0] !== 'image/png'
    ) {
      await response.body?.cancel();
      throw unavailable();
    }
    const bytes = await readResponseBytesCapped(
      response,
      2 * 1024 * 1024,
      timed,
    );
    const image = sharp(bytes, { limitInputPixels: 256 * 256 });
    const info = await image.metadata();
    if (info.width !== 256 || info.height !== 256 || !info.hasAlpha)
      throw unavailable();
    return image.png().toBuffer();
  }

  function refreshHd() {
    if (hdDiscovery) return hdDiscovery;
    hdDiscovery = discoverBlackMarbleHd(fetchImpl, controller.signal)
      .then((items) => {
        regions = items;
        hdIssue = null;
        hdRetryAt = 0;
        tiles.clear();
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        hdIssue = 'hd_catalog_unavailable';
        hdRetryAt = now() + 30_000;
        console.warn(
          '[BlackMarble] HD catalog unavailable; using global observations.',
        );
      })
      .finally(() => {
        hdDiscovery = null;
      });
    return hdDiscovery;
  }

  async function render(at) {
    if (hdIssue === 'hd_catalog_unavailable' && now() >= hdRetryAt)
      void refreshHd();
    const global = await globalTile(at);
    const matching =
      at.z >= 8
        ? regions.filter((region) => overlaps(region.bbox, tileBounds(at)))
        : [];
    if (!matching.length || now() < hdRetryAt)
      return { bytes: global, degraded: Boolean(hdIssue) };
    try {
      if (matching.length > 8) throw unavailable();
      const overlays = await Promise.all(
        matching.map(async (region) => ({
          input: await hdTile(region, at),
          blend: 'over',
        })),
      );
      const bytes = await sharp(global).composite(overlays).png().toBuffer();
      hdIssue = null;
      return { bytes, degraded: false };
    } catch (error) {
      if (controller.signal.aborted) throw error;
      hdIssue = 'hd_tiles_unavailable';
      hdRetryAt = now() + 30_000;
      console.warn(
        '[BlackMarble] HD tiles unavailable; using global observations.',
      );
      return { bytes: global, degraded: true };
    }
  }

  return {
    start() {
      if (active) return active;
      active = (async () => {
        await cache.start();
        if (cache.getStatus().state !== 'complete') return;
        await Promise.all([prepare(), refreshHd()]);
        if (state?.state === 'failed') throw unavailable();
        state = { state: 'complete', mapReady: true };
      })().catch(async () => {
        state = {
          state: controller.signal.aborted ? 'paused' : 'failed',
          issue: state?.issue || 'raster_preparation_failed',
        };
        console.warn('[BlackMarble] Map preparation stopped.');
        await releaseLock();
      });
      return active;
    },
    getStatus() {
      return {
        ...cache.getStatus(),
        ...state,
        ...metadata,
        hdIssue,
        hdRegions: regions,
        hdDateRange: regions.length
          ? [
              regions
                .map((r) => r.start.slice(0, 10))
                .sort()
                .at(0),
              regions
                .map((r) => r.end.slice(0, 10))
                .sort()
                .at(-1),
            ]
          : null,
      };
    },
    async tile(at) {
      if (!metadata || state?.state !== 'complete') throw unavailable();
      const key = `${at.z}/${at.x}/${at.y}`;
      if (tiles.has(key)) return tiles.get(key);
      if (!inFlight.has(key) && inFlight.size >= 64)
        throw Object.assign(new Error('Black Marble busy'), { status: 429 });
      return coalesceProxyRequest(inFlight, key, async () => {
        const result = await render(at);
        if (!result.degraded) {
          tiles.set(key, result);
          while (tiles.size > 128) tiles.delete(tiles.keys().next().value);
        }
        return result;
      }).promise;
    },
    async close() {
      controller.abort();
      await cache.close();
      await worker?.terminate();
      await active;
      await hdDiscovery;
      await releaseLock();
    },
  };
}

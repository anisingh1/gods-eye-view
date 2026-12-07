import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { readResponseJsonCapped } from '../../src/sources/httpBody.js';
import { defaultSourceRoot } from './common/source-root.js';

const COLLECTION = 'C3370789118-LAADS';
const ORIGIN = 'https://data.laadsdaac.earthdatacloud.nasa.gov';
const CDN = 'd13j1jds5ybppo.cloudfront.net';
const FILE = /^VJ146A2\.A\d{7}\.(h\d{2}v\d{2})\.002\.\d{13}\.h5$/;
const HDF5 = '894844460d0a1a0a';
const MAX_FILE = 128 * 1024 * 1024;
export const BLACK_MARBLE_ROOT = path.join(
  defaultSourceRoot,
  '.gev-cache',
  'black-marble',
);
const CELLS = Array.from(
  { length: 648 },
  (_, i) =>
    `h${String(Math.floor(i / 18)).padStart(2, '0')}v${String(i % 18).padStart(2, '0')}`,
);
const failure = (code) =>
  Object.assign(new Error(`Black Marble: ${code}`), { code });

async function parallel(items, concurrency, callback) {
  let index = 0,
    error;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (index < items.length && !error) {
        try {
          await callback(items[index++]);
        } catch (caught) {
          error ??= caught;
        }
      }
    }),
  );
  if (error) throw error;
}

function validCell(entry) {
  if (!CELLS.includes(entry?.tile) || typeof entry.available !== 'boolean')
    return false;
  if (!entry.available) return true;
  return (
    FILE.exec(entry.name)?.[1] === entry.tile &&
    entry.url === `${ORIGIN}/prod-lads/VJ146A2/${entry.name}` &&
    Number.isSafeInteger(entry.bytes) &&
    entry.bytes >= 8 &&
    entry.bytes <= MAX_FILE &&
    Number.isFinite(Date.parse(entry.date)) &&
    (entry.sha256 === undefined || /^[a-f0-9]{64}$/.test(entry.sha256))
  );
}

/** Persistent, first-time acquisition only. Constructing it performs no I/O. */
export function createBlackMarbleCache({
  root = BLACK_MARBLE_ROOT,
  token = () => process.env.EARTHDATA_TOKEN,
  fetchImpl = (...args) => globalThis.fetch(...args),
  retryMs = 1500,
} = {}) {
  const raw = path.join(root, 'raw');
  const inventoryPath = path.join(root, 'inventory.json');
  const progressPath = path.join(root, 'download-progress.json');
  const lock = path.join(root, 'download.lock');
  let active = null,
    controller = null;
  let state = {
    state: 'idle',
    completedFiles: 0,
    totalFiles: 0,
    completedBytes: 0,
    totalBytes: 0,
  };

  async function save(file, value) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(value, null, 2), {
        mode: 0o600,
      });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  async function jsonFile(file) {
    try {
      if ((await stat(file)).size > 2 * 1024 * 1024)
        throw failure('invalid_cache');
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw failure('invalid_cache');
    }
  }
  const persist = () => save(progressPath, state);

  async function retry(work, signal) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await work();
      } catch (error) {
        if (
          signal.aborted ||
          attempt === 3 ||
          [
            'authentication_failed',
            'unapproved_redirect',
            'invalid_granule',
          ].includes(error.code)
        )
          throw error;
        await delay(retryMs * 2 ** attempt, undefined, { signal });
      }
    }
  }

  async function acquireLock(signal) {
    for (let attempt = 0; attempt < 120; attempt++) {
      signal.throwIfAborted();
      try {
        const handle = await open(lock, 'wx', 0o600);
        try {
          await handle.writeFile(String(process.pid));
        } finally {
          await handle.close();
        }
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
      if (Number.isSafeInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          if (error.code !== 'ESRCH') throw failure('cache_busy');
          if ((await readFile(lock, 'utf8')) === contents)
            await rm(lock, { force: true });
          continue;
        }
      }
      await delay(250, undefined, { signal });
    }
    throw failure('cache_busy');
  }

  async function discover(tile, signal) {
    const url = new URL('https://cmr.earthdata.nasa.gov/search/granules.json');
    for (const [key, value] of Object.entries({
      collection_concept_id: COLLECTION,
      producer_granule_id: `VJ146A2.*.${tile}.002.*.h5`,
      'options[producer_granule_id][pattern]': 'true',
      sort_key: '-start_date',
      page_size: '1',
    }))
      url.searchParams.set(key, value);
    return retry(async () => {
      const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(45_000),
      ]);
      const response = await fetchImpl(url.href, {
        redirect: 'error',
        signal: requestSignal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw failure('catalog_unavailable');
      }
      const json = await readResponseJsonCapped(
        response,
        128 * 1024,
        requestSignal,
      );
      if (!Array.isArray(json.feed?.entry)) throw failure('invalid_catalog');
      const entry = json.feed.entry[0];
      if (!entry) return { tile, available: false };
      // Some catalog titles are opaque LAADS IDs; the approved download names the file.
      const href = entry.links?.find(
        ({ href }) =>
          typeof href === 'string' &&
          href.startsWith(`${ORIGIN}/prod-lads/VJ146A2/`),
      )?.href;
      const value = {
        tile,
        available: true,
        url: href,
        name: href?.slice(`${ORIGIN}/prod-lads/VJ146A2/`.length),
        date: entry.time_start,
        bytes: Math.round(Number(entry.granule_size) * 1024 * 1024),
      };
      if (!validCell(value)) throw failure('invalid_granule');
      return value;
    }, signal);
  }

  async function inspect(entry, signal, trusted = false) {
    const file = path.join(raw, entry.name);
    let info;
    try {
      info = await stat(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    if (!info.isFile() || info.size !== entry.bytes) return null;
    // A verified, unchanged cache need not reread 8+ GB on every launch.
    if (trusted && entry.sha256 && info.mtimeMs <= Date.parse(entry.verifiedAt))
      return entry.sha256;
    const hash = createHash('sha256');
    let header = Buffer.alloc(0);
    for await (const chunk of createReadStream(file, { signal })) {
      if (header.length < 8)
        header = Buffer.concat([header, chunk.subarray(0, 8 - header.length)]);
      hash.update(chunk);
    }
    if (header.toString('hex') !== HDF5) return null;
    const sha256 = hash.digest('hex');
    return entry.sha256 && sha256 !== entry.sha256 ? null : sha256;
  }

  async function download(entry, key, signal) {
    return retry(async () => {
      const temporary = path.join(raw, `${entry.name}.part`);
      const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(10 * 60_000),
      ]);
      try {
        let response = await fetchImpl(entry.url, {
          headers: { Authorization: `Bearer ${key}` },
          redirect: 'manual',
          signal: requestSignal,
        });
        if ([302, 303].includes(response.status)) {
          const location = response.headers.get('location');
          let next;
          try {
            next = location && new URL(location);
          } catch {
            throw failure('unapproved_redirect');
          }
          await response.body?.cancel();
          if (
            !next ||
            next.protocol !== 'https:' ||
            next.hostname !== CDN ||
            next.username ||
            next.password ||
            (next.port && next.port !== '443')
          )
            throw failure('unapproved_redirect');
          response = await fetchImpl(next.href, {
            redirect: 'error',
            signal: requestSignal,
          });
        }
        if (response.status !== 200 || !response.body) {
          await response.body?.cancel();
          throw failure(
            [401, 403].includes(response.status)
              ? 'authentication_failed'
              : 'download_unavailable',
          );
        }
        const length = response.headers.get('content-length');
        if (length !== null && Number(length) !== entry.bytes) {
          await response.body.cancel();
          throw failure('invalid_download_size');
        }
        let bytes = 0,
          header = Buffer.alloc(0);
        const hash = createHash('sha256');
        const verify = new Transform({
          transform(chunk, _encoding, done) {
            bytes += chunk.length;
            if (bytes > entry.bytes)
              return done(failure('invalid_download_size'));
            if (header.length < 8)
              header = Buffer.concat([
                header,
                chunk.subarray(0, 8 - header.length),
              ]);
            if (header.length === 8 && header.toString('hex') !== HDF5)
              return done(failure('not_hdf5'));
            hash.update(chunk);
            done(null, chunk);
          },
        });
        await pipeline(
          response.body,
          verify,
          createWriteStream(temporary, { mode: 0o600 }),
          { signal: requestSignal },
        );
        if (bytes !== entry.bytes || header.toString('hex') !== HDF5)
          throw failure('truncated_download');
        await rename(temporary, path.join(raw, entry.name));
        return hash.digest('hex');
      } finally {
        await rm(temporary, { force: true });
      }
    }, signal);
  }

  async function run(key, signal) {
    await mkdir(raw, { recursive: true, mode: 0o700 });
    await acquireLock(signal);
    let inventory;
    try {
      inventory = await jsonFile(inventoryPath);
      const previous = await jsonFile(progressPath);
      if (
        inventory &&
        (inventory.collectionConceptId !== COLLECTION ||
          !Array.isArray(inventory.cells) ||
          inventory.cells.length > 648 ||
          !inventory.cells.every(validCell) ||
          new Set(inventory.cells.map(({ tile }) => tile)).size !==
            inventory.cells.length)
      )
        throw failure('invalid_cache');
      inventory ??= {
        product: 'VJ146A2',
        collection: '002',
        collectionConceptId: COLLECTION,
        discoveredAt: new Date().toISOString(),
        cells: [],
      };
      state = {
        ...state,
        state: 'discovering',
        discoveredCells: inventory.cells.length,
      };
      const known = new Set(inventory.cells.map(({ tile }) => tile));
      try {
        await parallel(
          CELLS.filter((tile) => !known.has(tile)),
          4,
          async (tile) => {
            inventory.cells.push(await discover(tile, signal));
            state.discoveredCells++;
            if (state.discoveredCells % 16 === 0) {
              await save(inventoryPath, inventory);
              await persist();
            }
          },
        );
      } finally {
        await save(inventoryPath, inventory);
      }
      const entries = inventory.cells.filter(({ available }) => available);
      if (!entries.length) throw failure('no_granules');
      const dates = entries.map(({ date }) => date).sort();
      state = {
        state: 'downloading',
        completedFiles: 0,
        completedBytes: 0,
        totalFiles: entries.length,
        totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
        dateRange: [dates.at(0), dates.at(-1)],
      };
      const pending = [];
      for (const entry of entries) {
        signal.throwIfAborted();
        const sha256 = await inspect(
          entry,
          signal,
          previous?.state === 'complete',
        );
        if (sha256) {
          entry.sha256 = sha256;
          state.completedFiles++;
          state.completedBytes += entry.bytes;
        } else pending.push(entry);
      }
      const disk = await statfs(root);
      if (
        pending.length &&
        pending.reduce((sum, entry) => sum + entry.bytes, 0) + 1024 ** 3 >
          disk.bavail * disk.bsize
      )
        throw failure('insufficient_disk_space');
      await persist();
      try {
        await parallel(pending, 2, async (entry) => {
          entry.sha256 = await download(entry, key, signal);
          entry.verifiedAt = new Date().toISOString();
          state.completedFiles++;
          state.completedBytes += entry.bytes;
          await persist();
        });
      } finally {
        await save(inventoryPath, inventory);
      }
      state.state = 'verifying';
      await persist();
      await parallel(pending, 2, async (entry) => {
        if (!(await inspect(entry, signal)))
          throw failure('verification_failed');
      });
      state.state = 'complete';
      await persist();
    } finally {
      await rm(lock, { force: true });
    }
  }

  return {
    getStatus() {
      if (!String(token() ?? '').trim()) return { state: 'key-required' };
      return {
        ...state,
        ...(state.dateRange ? { dateRange: [...state.dateRange] } : {}),
      };
    },
    start() {
      if (active) return active;
      const key = String(token() ?? '').trim();
      if (!key) return Promise.resolve();
      controller = new AbortController();
      const signal = controller.signal;
      state = { ...state, state: 'starting' };
      active = run(key, signal)
        .catch(async (error) => {
          const issue = signal.aborted
            ? 'cancelled'
            : String(error.message).startsWith('Black Marble: ')
              ? error.code
              : 'cache_or_network_error';
          state = {
            ...state,
            state: signal.aborted ? 'paused' : 'failed',
            issue,
          };
          try {
            await persist();
          } catch {
            console.warn('[BlackMarble] Could not persist download progress.');
          }
          if (!signal.aborted)
            console.warn(`[BlackMarble] Download stopped: ${issue}`);
        })
        .finally(() => {
          active = null;
        });
      return active;
    },
    async close() {
      controller?.abort();
      await active;
    },
  };
}

export function blackMarbleSetup({ cache = createBlackMarbleCache() } = {}) {
  const install = ({ httpServer }) => {
    void cache.start();
    httpServer?.once('close', () => void cache.close());
  };
  return {
    name: 'black-marble-setup',
    configureServer: install,
    configurePreviewServer: install,
  };
}

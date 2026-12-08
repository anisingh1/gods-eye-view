import sharp from 'sharp';
import { createWindDecoder } from './wind/decoder.js';
import { fetchText, fetchRange } from './wind/gfs.js';
import { parseIfsIndex } from './wind/ifs.js';
import { sameSiteGated } from './common/same-site.js';
import { gridCell, interpolateCell } from '../../src/sources/weatherGrid.js';
import {
  createFieldScale,
  fieldColor,
} from '../../src/sources/weatherPalette.js';
import {
  temperatureTileBounds,
  TEMPERATURE_TILE_SIZE,
  TEMPERATURE_TILE_HEADER,
  TEMPERATURE_TILE_MAGIC,
} from '../../src/sources/temperatureTiles.js';

const BASE = 'https://data.ecmwf.int/forecasts';
const scale = createFieldScale('temperature');
const MAX_TILE_BYTES = 24 * 1024 * 1024;
export function ifsTemperatureUrls(cycle, step) {
  const date = cycle.slice(0, 8),
    hh = cycle.slice(8);
  const stem = `${BASE}/${date}/${hh}z/ifs/0p1/oper/${date}${hh}0000-${step}h-oper-fc-sfc`;
  return { index: `${stem}.index`, grib: `${stem}.grib2` };
}

/** Temperature-only 0.1-degree data stays on the server; clients request view tiles. */
export function temperatureProxy({
  fetchImpl = fetch,
  now = Date.now,
  decodeImpl,
} = {}) {
  const decoder = decodeImpl
    ? null
    : createWindDecoder({
        workerUrl: new URL(
          './wind/temperature-decode-worker.js',
          import.meta.url,
        ),
      });
  decodeImpl ??= decoder.decode;
  const states = new Map(),
    pending = new Map(),
    failures = new Map();
  const send = (res, status, value) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(value));
  };
  async function load(cycle, step) {
    const id = `ifs-${cycle}-f${step}-0p1`;
    if (states.has(id)) return states.get(id);
    if (pending.has(id)) return pending.get(id);
    if (now() < (failures.get(id) ?? 0))
      throw new Error(
        'ECMWF high-resolution temperature is not available yet; using the preview',
      );
    if (pending.size >= 2)
      throw new Error('ECMWF temperature requests are busy');
    const job = (async () => {
      try {
        const signal = AbortSignal.timeout(60_000);
        const urls = ifsTemperatureUrls(cycle, step);
        const text = await fetchText({
          url: urls.index,
          fetchImpl,
          signal,
          allowMissing: true,
        });
        if (text === null)
          throw new Error(
            'ECMWF 0.1-degree data is not published for this forecast yet',
          );
        const entry = parseIfsIndex(text.toString()).find(
          (item) => item.param === '2t',
        );
        if (
          !entry ||
          !Number.isSafeInteger(entry.offset) ||
          !Number.isSafeInteger(entry.length) ||
          entry.length < 1
        )
          throw new Error('Missing ECMWF 2 m temperature');
        const bytes = await fetchRange({
          url: urls.grib,
          start: entry.offset,
          end: entry.offset + entry.length - 1,
          fetchImpl,
          signal,
        });
        const grid = await decodeImpl(bytes, { signal });
        if (
          grid.nx !== 3600 ||
          grid.ny !== 1801 ||
          grid.dx !== 0.1 ||
          grid.dy !== 0.1 ||
          !(grid.values instanceof Float32Array) ||
          grid.values.length !== grid.nx * grid.ny ||
          !Number.isFinite(grid.lo1) ||
          grid.la1 !== 90 ||
          !grid.values.every(
            (value) => Number.isFinite(value) && value >= -150 && value <= 80,
          )
        )
          throw new Error('Invalid high-resolution temperature grid');
        const run = Date.UTC(
          +cycle.slice(0, 4),
          +cycle.slice(4, 6) - 1,
          +cycle.slice(6, 8),
          +cycle.slice(8),
        );
        const state = {
          grid,
          tiles: new Map(),
          tileBytes: 0,
          tileJobs: new Map(),
          manifest: {
            id,
            model: 'ifs',
            source: 'ECMWF IFS',
            resolution: 0.1,
            units: '°C',
            runIso: new Date(run).toISOString(),
            validIso: new Date(run + step * 3600_000).toISOString(),
            tileSize: TEMPERATURE_TILE_SIZE,
            maxLevel: 4,
            tileUrl: `/api/temperature/tiles/${id}/{z}/{x}/{y}.png`,
          },
        };
        states.set(id, state);
        while (states.size > 2) states.delete(states.keys().next().value);
        return state;
      } catch (error) {
        failures.set(id, now() + 60_000);
        while (failures.size > 12)
          failures.delete(failures.keys().next().value);
        throw error;
      } finally {
        pending.delete(id);
      }
    })();
    pending.set(id, job);
    return job;
  }
  async function tile(state, z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (state.tiles.has(key)) {
      const cached = state.tiles.get(key);
      state.tiles.delete(key);
      state.tiles.set(key, cached);
      return cached;
    }
    if (state.tileJobs.has(key)) return state.tileJobs.get(key);
    if (state.tileJobs.size >= 8)
      throw new Error('Temperature tile queue is full');
    const job = (async () => {
      try {
        const size = TEMPERATURE_TILE_SIZE,
          count = size * size;
        const rgba = Buffer.alloc(count * 4),
          samples = Buffer.alloc(count * 4);
        const box = temperatureTileBounds(z, x, y);
        for (let row = 0; row < size; row++) {
          const lat =
            box.north - ((row + 0.5) / size) * (box.north - box.south);
          for (let col = 0; col < size; col++) {
            const lon = box.west + ((col + 0.5) / size) * (box.east - box.west);
            const value = interpolateCell(
              state.grid.values,
              gridCell(state.grid, lon, lat),
            );
            const at = (row * size + col) * 4,
              rgb = fieldColor(value, scale);
            rgba[at] = rgb[0];
            rgba[at + 1] = rgb[1];
            rgba[at + 2] = rgb[2];
            rgba[at + 3] = 255;
            samples.writeFloatLE(value, at);
          }
        }
        const png = await sharp(rgba, {
          raw: { width: size, height: size, channels: 4 },
        })
          .png()
          .toBuffer();
        const header = Buffer.alloc(TEMPERATURE_TILE_HEADER);
        header.writeUInt32LE(TEMPERATURE_TILE_MAGIC, 0);
        header.writeUInt32LE(1, 4);
        header.writeUInt32LE(count, 8);
        header.writeUInt32LE(png.length, 12);
        const packet = Buffer.concat([header, samples, png]);
        const result = { png, packet };
        state.tiles.set(key, result);
        state.tileBytes += png.length + packet.length;
        while (state.tileBytes > MAX_TILE_BYTES) {
          const first = state.tiles.keys().next().value,
            held = state.tiles.get(first);
          state.tileBytes -= held.png.length + held.packet.length;
          state.tiles.delete(first);
        }
        return result;
      } finally {
        state.tileJobs.delete(key);
      }
    })();
    state.tileJobs.set(key, job);
    return job;
  }
  const handler = sameSiteGated(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET')
      return send(res, 405, { error: 'method_not_allowed' });
    if (url.pathname === '/manifest') {
      const cycle = url.searchParams.get('cycle') ?? '',
        stepText = url.searchParams.get('step') ?? '',
        step = Number(stepText);
      const run = /^\d{8}(00|06|12|18)$/.test(cycle)
        ? Date.UTC(
            +cycle.slice(0, 4),
            +cycle.slice(4, 6) - 1,
            +cycle.slice(6, 8),
            +cycle.slice(8),
          )
        : NaN;
      if (
        !Number.isFinite(run) ||
        new Date(run).toISOString().slice(0, 10).replaceAll('-', '') !==
          cycle.slice(0, 8) ||
        run > now() ||
        now() - run > 72 * 3600_000 ||
        !/^\d{1,3}$/.test(stepText) ||
        !Number.isInteger(step) ||
        step < 0 ||
        step > ([6, 18].includes(+cycle.slice(8)) ? 144 : 360) ||
        step % (step > 144 ? 6 : 3)
      )
        return send(res, 400, { error: 'invalid_forecast' });
      try {
        return send(res, 200, (await load(cycle, step)).manifest);
      } catch (error) {
        console.warn('[Temperature detail]', error.message);
        return send(res, 503, {
          error:
            'ECMWF high-resolution temperature unavailable; retaining forecast preview',
        });
      }
    }
    const match =
      /^\/tiles\/(ifs-\d{10}-f\d+-0p1)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(
        url.pathname,
      );
    if (!match) return send(res, 404, { error: 'not_found' });
    const [, id, zs, xs, ys] = match,
      z = +zs,
      x = +xs,
      y = +ys;
    const state = states.get(id);
    if (!state) return send(res, 404, { error: 'unknown_forecast' });
    if (
      ![z, x, y].every(Number.isSafeInteger) ||
      z > 4 ||
      x >= 2 ** (z + 1) ||
      y >= 2 ** z
    )
      return send(res, 400, { error: 'invalid_tile' });
    try {
      const result = await tile(state, z, x, y),
        packed = url.searchParams.get('samples') === '1';
      res.writeHead(200, {
        'Content-Type': packed ? 'application/octet-stream' : 'image/png',
        'Cache-Control': 'public, max-age=3600, immutable',
      });
      res.end(packed ? result.packet : result.png);
    } catch (error) {
      console.warn('[Temperature tile]', error.message);
      send(res, 503, { error: 'Temperature tile unavailable' });
    }
  });
  const install = (server) => {
    server.middlewares.use('/api/temperature', handler);
    server.httpServer?.once('close', () => decoder?.close());
  };
  return {
    name: 'temperature-detail',
    configureServer: install,
    configurePreviewServer: install,
  };
}

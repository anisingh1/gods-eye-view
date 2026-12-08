import test from 'node:test';
import assert from 'node:assert/strict';
import { bindRenderer } from '../../render/rendererOf.js';
import { createTemperatureDetail } from './temperatureDetail.js';
import { TEMPERATURE_TILE_MAGIC } from '../../sources/temperatureTiles.js';

const cycle = {
  date: '20261208',
  hour: 6,
  forecastHour: 9,
  runIso: '2026-12-08T06:00:00.000Z',
  validIso: '2026-12-08T15:00:00.000Z',
};
const snapshot = { model: 'ifs', cycle, scalar: { kind: 'temperature' } };
const id = 'ifs-2026120806-f9-0p1';
const manifest = {
  id,
  model: 'ifs',
  resolution: 0.1,
  units: '°C',
  ...cycle,
  tileSize: 256,
  maxLevel: 4,
  tileUrl: `/api/temperature/tiles/${id}/{z}/{x}/{y}.png`,
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
function packet(value) {
  const buffer = new ArrayBuffer(16 + 256 * 256 * 4 + 8);
  const view = new DataView(buffer);
  view.setUint32(0, TEMPERATURE_TILE_MAGIC, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, 256 * 256, true);
  view.setUint32(12, 8, true);
  for (let i = 0; i < 256 * 256; i++) view.setFloat32(16 + i * 4, value, true);
  view.setUint32(buffer.byteLength - 8, 0x89504e47);
  view.setUint32(buffer.byteLength - 4, 0x0d0a1a0a);
  return buffer;
}
function harness(fetchImpl) {
  const viewer = {},
    layers = [],
    frames = new Set();
  const unbind = bindRenderer(viewer, {
    globe: {
      imagery: {
        add(spec) {
          const layer = {
            spec,
            ready: false,
            on: () => () => {},
            remove() {
              this.removed = true;
            },
          };
          layers.push(layer);
          return layer;
        },
      },
    },
    frame: {
      on(_event, fn) {
        frames.add(fn);
        return () => frames.delete(fn);
      },
      requestRender() {},
    },
  });
  const detail = createTemperatureDetail({
    getViewer: () => viewer,
    fetchImpl,
  });
  return {
    detail,
    layers,
    frames,
    destroy() {
      detail.destroy();
      unbind();
    },
  };
}
test('detail refines only a matching IFS preview, caches numeric samples and releases ownership', async () => {
  let manifests = 0;
  const h = harness(async (url) => {
    if (url.includes('/manifest')) {
      manifests++;
      return Response.json(manifest);
    }
    return new Response(packet(19));
  });
  try {
    h.detail.setSnapshot({ ...snapshot, model: 'gfs' });
    assert.equal(manifests, 0);
    h.detail.setSnapshot(snapshot);
    await settle();
    assert.equal(h.layers.length, 1);
    assert.equal(h.layers[0].spec.tiling, 'geographic');
    assert.equal(h.layers[0].alpha, 1);
    h.detail.setSnapshot({ ...snapshot });
    assert.equal(manifests, 1);
    const fetchTile = h.layers[0].spec.fetchTile;
    await fetchTile({ tile: { level: 4, x: 22, y: 5 }, url: '/tile' });
    assert.equal(h.detail.sample(28.6, 77.2), 19);
    assert.equal(
      h.detail.sample(-70, -120),
      null,
      'unfetched points retain the preview',
    );
    h.layers[0].ready = true;
    for (const fn of h.frames) fn();
    assert.equal(h.detail.getDiagnostics().ready, true);
    for (let i = 0; i < 65; i++)
      await fetchTile({
        tile: { level: 4, x: i % 32, y: Math.floor(i / 32) },
        url: '/tile',
      });
    assert.equal(h.detail.getDiagnostics().cachedTiles, 64);
    h.detail.clear();
    assert.equal(h.layers[0].removed, true);
    assert.equal(h.frames.size, 0);
    assert.equal(h.detail.sample(28.6, 77.2), null);
  } finally {
    h.destroy();
  }
});
test('mismatched and late detail cannot replace the preview or repopulate its cache', async () => {
  let finish;
  const h = harness(async (url) =>
    url.includes('/manifest')
      ? Response.json(manifest)
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  try {
    h.detail.setSnapshot(snapshot);
    await settle();
    const pending = h.layers[0].spec.fetchTile({
      tile: { level: 4, x: 22, y: 5 },
      url: '/tile',
    });
    h.detail.clear();
    finish(new Response(packet(30)));
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(h.detail.getDiagnostics().cachedTiles, 0);
  } finally {
    h.destroy();
  }
  const mismatch = harness(async () =>
    Response.json({ ...manifest, validIso: cycle.runIso }),
  );
  try {
    mismatch.detail.setSnapshot(snapshot);
    await settle();
    assert.equal(mismatch.layers.length, 0);
    assert.match(mismatch.detail.getDiagnostics().error, /does not match/);
  } finally {
    mismatch.destroy();
  }
});

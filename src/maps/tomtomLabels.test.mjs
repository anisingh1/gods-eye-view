import test from 'node:test';
import assert from 'node:assert/strict';
import { createStubRenderer } from '../render/stub/index.js';
import { bindRenderer } from '../render/rendererOf.js';
import { createTomTomLabels } from './tomtomLabels.js';
import { tomtomImagerySpec } from './tomtomImagery.js';
import { memoryStorage } from '../testSupport/memoryStorage.mjs';
import { encodeVectorTile } from '../render/conformance/vectorTileFixture.js';
import { decodeTomTomMap, createTomTomMapSource } from './tomtomVector.js';
import {
  createTomTomLabelPainter,
  tomtomLabelViewport,
} from './tomtomLabelPaint.js';

const mapTile = encodeVectorTile({
  places: [
    {
      type: 'Point',
      geometry: [[[2048, 2048]]],
      properties: {
        id: 'city-1',
        name: 'Delhi',
        category: 'settlement',
        subcategory: 'city',
        priority: 1,
      },
    },
  ],
});

test('satellite labels sit above traffic, follow map switches and release all layers', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let id = 'esri-imagery';
  let row;
  let changed;
  let statusCalls = 0;
  const labels = createTomTomLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: id }),
      subscribe(fn) {
        changed = fn;
        return () => {
          changed = null;
        };
      },
    },
    store: {
      publishMapLayer(_id, value) {
        row = value;
      },
    },
    fetchImpl: async (url) => {
      if (url === '/api/tomtom/status') {
        statusCalls++;
        return Response.json({ hasKey: true });
      }
      return new Response(mapTile);
    },
  });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(row.value, 'hybrid');
  assert.equal(renderer.globe.imagery.list().length, 1);
  id = 'photoreal';
  changed();
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert.match(row.note, /satellite/);
  id = 'esri-imagery';
  changed();
  assert.equal(renderer.globe.imagery.list().length, 1);
  row.onChange('labels');
  assert.equal(
    renderer.globe.imagery.list().length,
    0,
    'labels are screen text, not raster imagery',
  );
  row.onChange('off');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert.equal(statusCalls, 1);
  t.mock.method(renderer.globe.imagery, 'add', () => {
    throw new Error('Map images unavailable');
  });
  t.mock.method(console, 'warn', () => {});
  row.onChange('hybrid');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert.match(row.note, /Map images unavailable/);
  labels.destroy();
  assert.equal(row, null);
  assert.equal(changed, null);
  renderer.destroy();
});

test('TomTom tile fetches retain stale evidence and report failures rather than returning blank success', async () => {
  const tiles = [];
  const failures = [];
  const spec = tomtomImagerySpec('traffic', {
    fetchImpl: async () =>
      new Response(new Uint8Array([1, 2]), {
        headers: {
          'x-tomtom-cache': 'STALE-BUDGET',
          'x-tomtom-fetched-at': '123',
        },
      }),
    onTile: (tile) => tiles.push(tile),
  });
  const request = {
    tile: { level: 8, x: 1, y: 2 },
    url: '/api/tomtom/traffic/8/1/2.png',
    signal: new AbortController().signal,
  };
  assert.equal((await spec.fetchTile(request)).contentType, 'image/png');
  assert.deepEqual(tiles, [{ key: '8/1/2', stale: true, at: 123 }]);
  const failing = tomtomImagerySpec('traffic', {
    fetchImpl: async () => new Response('', { status: 429 }),
    onError: (error) => failures.push(error.status),
  });
  await assert.rejects(failing.fetchTile(request), /429/);
  assert.deepEqual(failures, [429]);
});

test('labels restore the saved choice and ignore failures from removed tiles', async () => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let row;
  const storage = memoryStorage({ 'gev:tomtom-labels:v1': 'labels' });
  const pending = [];
  const owner = createTomTomLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'esri-imagery' }),
      subscribe: () => () => {},
    },
    store: {
      publishMapLayer: (_id, value) => {
        row = value;
      },
    },
    storage,
    fetchImpl: async (url, options) =>
      url === '/api/tomtom/status'
        ? Response.json({ hasKey: true })
        : new Promise((resolve) =>
            pending.push({ resolve, signal: options.signal }),
          ),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.value, 'labels');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert(pending.length > 0);
  row.onChange('off');
  assert.equal(storage.getItem('gev:tomtom-labels:v1'), 'off');
  for (const request of pending)
    request.resolve(new Response('', { status: 503 }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.note, '');
  assert.equal(owner.getStats().candidates, 0);
  owner.destroy();
  renderer.destroy();
});

test('vector labels retain names and stable ids and share cached map tiles through zoom 22', async () => {
  const decoded = decodeTomTomMap(mapTile, 10, 731, 426);
  assert.equal(decoded.labels[0].title, 'Delhi');
  assert.equal(decoded.labels[0].id, 'places:city-1');
  assert(decoded.labels[0].position.x > 0);
  let requests = 0;
  const source = createTomTomMapSource(async () => {
    requests++;
    return new Response(mapTile);
  });
  await source.tile(
    { level: 22, x: 731, y: 426 },
    new AbortController().signal,
  );
  await source.tile(
    { level: 22, x: 731, y: 426 },
    new AbortController().signal,
  );
  assert.equal(requests, 1);
  source.clear();
});

test('map text uses three heavier size tiers with restrained collision-free density', () => {
  const painted = [];
  const ctx = {
    save() {},
    restore() {},
    strokeText() {},
    fillRect() {},
    measureText(text) {
      return { width: text.length * parseFloat(this.font.split(' ')[1]) * 0.5 };
    },
    fillText(title, x, y) {
      painted.push({ title, x, y, font: this.font, color: this.fillStyle });
    },
  };
  const painter = createTomTomLabelPainter({
    projectMany(source, out) {
      for (let i = 0; i < source.length / 3; i++) {
        out[i * 2] = source[i * 3];
        out[i * 2 + 1] = source[i * 3 + 1];
      }
    },
  });
  const labels = Array.from({ length: 375 }, (_, i) => ({
    id: String(i),
    title: `Town${i}`,
    kind: 'town',
    priority: i,
    position: { x: 40 + (i % 25) * 50, y: 40 + Math.floor(i / 25) * 45, z: 0 },
  }));
  labels.push({
    ...labels[0],
    id: 'overlap',
    title: 'Overlapping name',
    priority: 1000,
  });
  labels.push(
    {
      id: 'major-city',
      title: 'New Delhi',
      kind: 'city',
      displayClass: 1,
      priority: -2,
      position: { x: 1400, y: 100, z: 0 },
    },
    {
      id: 'district',
      title: 'Defence Colony',
      kind: 'city',
      displayClass: 5,
      priority: -1,
      position: { x: 1400, y: 200, z: 0 },
    },
    {
      id: 'local',
      title: 'Local village',
      kind: 'village',
      displayClass: 12,
      priority: 0,
      position: { x: 1400, y: 300, z: 0 },
    },
  );
  painter.setLabels(labels);
  painter.paint({ ctx, width: 1510, height: 764 });
  assert(painter.getStats().visible >= 90 && painter.getStats().visible <= 170);
  assert(!painted.some((label) => label.title === 'Overlapping name'));
  assert(
    painted.every(
      (label) =>
        label.font.includes('Arial') &&
        parseFloat(label.font.split(' ')[1]) <= 16 &&
        parseInt(label.font, 10) === 700,
    ),
  );
  assert(painted.every((label) => label.color === '#f1f3f2'));
  assert.deepEqual(
    [
      ...new Set(painted.map((label) => parseFloat(label.font.split(' ')[1]))),
    ].sort((a, b) => a - b),
    [12, 14, 16],
  );
  painter.destroy();
});

test('provider importance survives decoding and wins collisions between small settlements', () => {
  const tile = encodeVectorTile({
    places: [
      {
        type: 'Point',
        geometry: [[[2048, 2048]]],
        properties: {
          id: 'a-less-important',
          name: 'Small block',
          category: 'settlement',
          subcategory: 'village',
          display_class: 12,
          priority: 125,
        },
      },
      {
        type: 'Point',
        geometry: [[[2048, 2048]]],
        properties: {
          id: 'z-more-important',
          name: 'Neighbourhood',
          category: 'settlement',
          subcategory: 'village',
          display_class: 12,
          priority: 120,
        },
      },
    ],
  });
  const { labels } = decodeTomTomMap(tile, 13, 5853, 3416);
  assert.deepEqual(
    labels.map((label) => label.providerPriority),
    [125, 120],
  );
  assert(labels.every((label) => label.displayClass === 12));
  const painted = [];
  const painter = createTomTomLabelPainter({
    projectMany(_positions, out) {
      out.set([100, 100, 100, 100]);
    },
  });
  painter.setLabels(labels);
  painter.paint({
    width: 500,
    height: 500,
    ctx: {
      save() {},
      restore() {},
      strokeText() {},
      measureText: () => ({ width: 80 }),
      fillText: (title) => painted.push(title),
    },
  });
  assert.deepEqual(painted, ['Neighbourhood']);
  painter.destroy();
});

test('label acquisition covers both sides of the dateline within its tile budget', () => {
  const view = tomtomLabelViewport(
    {
      viewRectangle: () => ({ west: 179, east: -179, south: -1, north: 1 }),
      pose: () => ({ height: 10000, lat: 0, fovy: Math.PI / 3 }),
    },
    { clientHeight: 900 },
  );
  assert(view.tiles.length <= 48);
  assert(view.tiles.some((tile) => tile.x === 0));
  assert(view.tiles.some((tile) => tile.x === 2 ** tile.z - 1));
});

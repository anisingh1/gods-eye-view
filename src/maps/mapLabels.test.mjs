import test from 'node:test';
import assert from 'node:assert/strict';
import { createStubRenderer } from '../render/stub/index.js';
import { bindRenderer } from '../render/rendererOf.js';
import { createMapLabels } from './mapLabels.js';
import { tomtomImagerySpec } from './tomtomImagery.js';
import { memoryStorage } from '../testSupport/memoryStorage.mjs';
import { encodeVectorTile } from '../render/conformance/vectorTileFixture.js';
import {
  decodeOpenFreeMapLabels,
  createOpenFreeMapLabelSource,
} from './openFreeMapLabels.js';
import { clearSharedOpenFreeMapTiles } from '../sources/openFreeMap.js';
import { createMapLabelPainter, mapLabelViewport } from './mapLabelPaint.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';

const mapTile = encodeVectorTile({
  place: [
    {
      type: 'Point',
      geometry: [[[2048, 2048]]],
      properties: {
        osm_id: 'city-1',
        name: 'Delhi',
        class: 'city',
        rank: 1,
      },
    },
  ],
});

const metadataUrl = 'https://tiles.openfreemap.org/planet';
const metadata = {
  tiles: ['https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 14,
};
test.beforeEach(() => clearSharedOpenFreeMapTiles());

test('satellite labels sit above traffic, follow map switches and release all layers', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let id = 'esri-imagery';
  let row;
  let changed;
  const requests = [];
  const labels = createMapLabels({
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
      requests.push(url);
      if (url === metadataUrl) return Response.json(metadata);
      assert.match(url, /^https:\/\/tiles\.openfreemap\.org\/fixture\//);
      return new Response(mapTile);
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(row.value, 'hybrid');
  assert.equal(renderer.globe.imagery.list().length, 1);
  id = 'photoreal';
  changed();
  assert.equal(renderer.globe.imagery.list().length, 1);
  assert.equal(renderer.globe.imagery.list()[0].drapeOn, 'all');
  assert.equal(row.note, '');
  for (id of ['osm', 'tomtom-map']) {
    changed();
    assert.equal(renderer.globe.imagery.list().length, 0);
    assert.match(row.note, /already included/);
  }
  id = 'maptiler-streets';
  changed();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.note, '');
  assert.ok(labels.getStats().candidates > 0);
  assert.equal(
    renderer.globe.imagery.list().length,
    0,
    'MapTiler supplies road geometry; only our text overlay is needed',
  );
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
  assert.equal(requests.filter((url) => url === metadataUrl).length, 1);
  assert(requests.every((url) => !url.includes('tomtom')));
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

test('Google 3D activates the label painter and fetches names without enabling Street Traffic', async () => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let active = false;
  let row;
  let tileRequests = 0;
  const owner = createMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'photoreal' }),
      subscribe: () => () => {},
    },
    store: {
      publishMapLayer: (_id, value) => {
        row = value;
      },
    },
    storage: memoryStorage({ 'gev:tomtom-labels:v1': 'labels' }),
    registerPaintLane: () => ({
      setActive: (value) => {
        active = value;
      },
      requestPaint() {},
      unregister() {},
    }),
    fetchImpl: async (url) => {
      if (url === metadataUrl) return Response.json(metadata);
      assert.match(url, /^https:\/\/tiles\.openfreemap\.org\/fixture\//);
      tileRequests++;
      return new Response(mapTile);
    },
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(active, true);
    assert.ok(tileRequests > 0);
    assert.ok(owner.getStats().candidates > 0);
    assert.equal(renderer.globe.imagery.list().length, 0);
    assert.equal(row.note, '');
    row.onChange('off');
    assert.equal(active, false);
    assert.equal(owner.getStats().candidates, 0);
  } finally {
    owner.destroy();
    renderer.destroy();
  }
});

test('3D labels follow shared ground heights without raw mesh probes or below-sea-level horizon loss', () => {
  let surface = false;
  const heights = new Map();
  const warmed = [];
  const ground = {
    GROUND_FLOOR_LIFT_M: 1.5,
    cachedGroundFloor: (_lat, lon) => heights.get(Math.round(lon)) ?? null,
    warmGroundFloor(points) {
      warmed.push(points);
      for (const point of points) {
        const key = Math.round(point.lon);
        if (key === 67 && warmed.length === 1) continue;
        heights.set(key, key === 67 ? -100 : 250);
      }
    },
  };
  const projectedHeights = [];
  const project = (position) => {
    const point = toLonLatH(position);
    return { x: 100 + (point.lon - 67) * 100, y: 200 - point.height / 10 };
  };
  const painter = createMapLabelPainter(
    {
      projectMany(positions, out) {
        for (let i = 0; i < positions.length / 3; i++) {
          const screen = project({
            x: positions[i * 3],
            y: positions[i * 3 + 1],
            z: positions[i * 3 + 2],
          });
          out[i * 2] = screen.x;
          out[i * 2 + 1] = screen.y;
        }
      },
      project(position) {
        projectedHeights.push(toLonLatH(position).height);
        return project(position);
      },
      sampleHeightNow() {
        assert.fail('Raw mesh readings may place labels underground');
      },
    },
    { surface: () => surface, ground },
  );
  const labels = Array.from({ length: 3 }, (_, i) => ({
    id: String(i),
    title: `Town ${i}`,
    kind: 'town',
    priority: i,
    position: fromDegrees(67 + i, 24),
  }));
  const frame = {
    ctx: {
      save() {},
      restore() {},
      strokeText() {},
      fillText() {},
      measureText: () => ({ width: 30 }),
    },
    width: 800,
    height: 500,
    cameraHeight: 1000,
    timestamp: 0,
    occluder: {
      isPointVisible: (position) => toLonLatH(position).height >= -1e-6,
    },
  };
  try {
    painter.setLabels(labels);
    painter.paint(frame);
    assert.equal(warmed.length, 0, 'satellite behavior is unchanged');
    surface = true;
    painter.paint({ ...frame, cameraHeight: 50_000 });
    assert.equal(warmed.length, 0, 'distant views do not warm ground cells');
    painter.paint(frame);
    assert.equal(
      warmed[0].length,
      2,
      'at most two missing coordinates per paint',
    );
    painter.setLabels(labels);
    painter.paint({ ...frame, timestamp: 16 });
    assert.ok(Math.abs(projectedHeights[0] - 251.5) < 1e-6);
    assert.equal(warmed.length, 2);
    assert.equal(warmed[1].length, 1);
    heights.set(68, 400);
    painter.paint({ ...frame, timestamp: 32 });
    assert.ok(
      projectedHeights.some((height) => Math.abs(height - 401.5) < 1e-6),
    );
    const projections = projectedHeights.length;
    painter.setLabels(labels);
    painter.paint({ ...frame, timestamp: 48 });
    assert.equal(
      projectedHeights.length,
      projections,
      'unchanged heights survive tile updates',
    );
    painter.paint({ ...frame, timestamp: 1500 });
    assert.equal(warmed.length, 3, 'missing heights are retried');
    painter.paint({ ...frame, timestamp: 1516 });
    assert.ok(
      projectedHeights.some((height) => Math.abs(height + 98.5) < 1e-6),
    );
    assert.equal(painter.getStats().visible, 3);
    assert.ok(
      labels.every(
        (label) => Math.abs(toLonLatH(label.position).height) < 1e-6,
      ),
    );
    painter.setLabels([]);
    assert.equal(painter.getStats().candidates, 0);
  } finally {
    painter.destroy();
  }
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
  const owner = createMapLabels({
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
      url === metadataUrl
        ? Response.json(metadata)
        : new Promise((resolve) =>
            pending.push({ resolve, signal: options.signal }),
          ),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.value, 'labels');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert(pending.length > 0);
  row.onChange('off');
  assert.equal(storage.getItem('gev:map-labels:v1'), 'off');
  for (const request of pending)
    request.resolve(new Response('', { status: 503 }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.note, '');
  assert.equal(owner.getStats().candidates, 0);
  owner.destroy();
  renderer.destroy();
});

test('vector labels retain names and stable ids and reuse native tiles beyond zoom 14', async () => {
  const decoded = decodeOpenFreeMapLabels(mapTile, 10, 731, 426);
  assert.equal(decoded.labels[0].title, 'Delhi');
  assert.equal(decoded.labels[0].id, 'place:city-1');
  assert(decoded.labels[0].position.x > 0);
  let requests = 0;
  const source = createOpenFreeMapLabelSource(async (url) => {
    requests++;
    if (url === metadataUrl) return Response.json(metadata);
    assert.match(url, /\/14\/2\/1\.pbf$/);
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
  assert.equal(requests, 2, 'one metadata request and one shared native tile');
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
  const painter = createMapLabelPainter({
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
    place: [
      {
        type: 'Point',
        geometry: [[[2048, 2048]]],
        properties: {
          osm_id: 'a-less-important',
          name: 'Small block',
          class: 'village',
          rank: 125,
        },
      },
      {
        type: 'Point',
        geometry: [[[2048, 2048]]],
        properties: {
          osm_id: 'z-more-important',
          name: 'Neighbourhood',
          class: 'village',
          rank: 120,
        },
      },
    ],
  });
  const { labels } = decodeOpenFreeMapLabels(tile, 13, 5853, 3416);
  assert.deepEqual(
    labels.map((label) => label.providerPriority),
    [125, 120],
  );
  assert.deepEqual(
    labels.map((label) => label.displayClass),
    [125, 120],
  );
  const painted = [];
  const painter = createMapLabelPainter({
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

test('OpenMapTiles suburbs, quarters and administrative areas retain their names', () => {
  const bytes = encodeVectorTile({
    place: [
      'suburb',
      'quarter',
      'province',
      'isolated_dwelling',
      'borough',
      'aboriginal_lands',
    ].map((kind, i) => ({
      type: 'Point',
      geometry: [[[1000 + i * 100, 2000]]],
      id: i + 1,
      properties: { name: kind, class: kind, rank: i + 1 },
    })),
  });
  assert.deepEqual(
    decodeOpenFreeMapLabels(bytes, 14, 11240, 7023).labels.map(
      (label) => label.kind,
    ),
    [
      'neighbourhood',
      'neighbourhood',
      'state',
      'hamlet',
      'borough',
      'aboriginal_lands',
    ],
  );
});

test('nearby bilingual neighbourhoods are readable without overlapping text or hard UI', () => {
  const painted = [];
  const painter = createMapLabelPainter({
    projectMany(source, out) {
      for (let i = 0; i < source.length / 3; i++) {
        out[i * 2] = source[i * 3];
        out[i * 2 + 1] = source[i * 3 + 1];
      }
    },
  });
  const labels = Array.from({ length: 8 }, (_, i) => ({
    id: `area-${i}`,
    title: `Area ${i}`,
    native: `مقامی ${i}`,
    kind: 'neighbourhood',
    displayClass: 100 + i,
    priority: 6,
    position: { x: 120, y: 80 + i * 44, z: 0 },
  }));
  labels.push(
    {
      ...labels[0],
      id: 'overlapping-area',
      title: 'Overlap',
      providerPriority: 999,
    },
    {
      ...labels[0],
      id: 'ui-covered-area',
      title: 'Under UI',
      position: { x: 320, y: 80, z: 0 },
    },
  );
  painter.setLabels(labels);
  painter.paint({
    width: 400,
    height: 420,
    overlapsHardUi: (rect) => rect.x > 250,
    ctx: {
      save() {},
      restore() {},
      strokeText() {},
      measureText: (text) => ({ width: text.length * 7 }),
      fillText(title, x, y) {
        painted.push({ title, x, y, font: this.font });
      },
    },
  });
  assert.equal(painter.getStats().visible, 8);
  assert.equal(painted.length, 16, 'both language lines remain visible');
  assert(painted.every((label) => label.font.startsWith('700 14px')));
  const lines = [...painted].sort((a, b) => a.y - b.y);
  for (let i = 1; i < lines.length; i++) {
    assert(lines[i].y - lines[i - 1].y >= 14, 'text lines do not overlap');
  }
  painter.destroy();
});

test('road names use a minority of the label budget and repeat only once per view', () => {
  const painted = [];
  const painter = createMapLabelPainter({
    projectMany(source, out) {
      for (let i = 0; i < source.length / 3; i++) {
        out[i * 2] = source[i * 3];
        out[i * 2 + 1] = source[i * 3 + 1];
      }
    },
  });
  const labels = Array.from({ length: 120 }, (_, i) => ({
    id: `road-${i}`,
    title: i < 10 ? 'Main Road' : `Road ${i}`,
    kind: i % 3 === 0 ? 'shield' : 'road',
    priority: 7,
    position: {
      x: 80 + (i % 12) * 160,
      y: 80 + Math.floor(i / 12) * 100,
      z: 0,
    },
  }));
  labels.push({
    ...labels[0],
    id: 'area',
    title: 'Local area',
    kind: 'borough',
    priority: 6,
  });
  painter.setLabels(labels);
  painter.paint({
    width: 2000,
    height: 1200,
    ctx: {
      save() {},
      restore() {},
      strokeText() {},
      fillRect() {},
      measureText: (text) => ({ width: text.length * 6 }),
      fillText: (title) => painted.push(title),
    },
  });
  assert(
    painted.includes('Local area'),
    'area names win over colocated road labels',
  );
  const roads = painted.filter((title) => title !== 'Local area');
  assert(
    roads.length > 0 && roads.length <= 60,
    'roads and shields use at most 20% of the 300-label budget',
  );
  assert.equal(roads.filter((title) => title === 'Main Road').length, 1);
  assert.equal(new Set(roads).size, roads.length);
  painter.destroy();
});

test('label acquisition covers both sides of the dateline within its tile budget', () => {
  const view = mapLabelViewport(
    {
      viewRectangle: () => ({ west: 179, east: -179, south: -1, north: 1 }),
      pose: () => ({ height: 10000, lat: 0, fovy: Math.PI / 3 }),
    },
    { clientHeight: 900 },
    14,
  );
  assert(view.tiles.length <= 48);
  assert(view.zoom <= 14);
  assert(view.tiles.some((tile) => tile.x === 0));
  assert(view.tiles.some((tile) => tile.x === 2 ** tile.z - 1));
});

test('OpenMapTiles names include bilingual places, POIs and street line anchors', () => {
  const bytes = encodeVectorTile({
    place: [
      {
        type: 'Point',
        geometry: [[[2048, 2048]]],
        id: 1,
        properties: {
          name: 'کراچی',
          'name:en': 'Karachi',
          class: 'city',
          rank: 1,
        },
      },
    ],
    poi: [
      {
        type: 'Point',
        geometry: [[[2000, 2000]]],
        id: 2,
        properties: { name: 'Hospital', class: 'hospital', rank: 3 },
      },
    ],
    transportation_name: [
      {
        type: 'LineString',
        geometry: [
          [
            [1024, 2048],
            [3072, 2048],
          ],
        ],
        id: 3,
        properties: { name: 'Station Road', class: 'primary', ref: 'N-5' },
      },
    ],
    transportation: [
      {
        type: 'LineString',
        geometry: [
          [
            [0, 2048],
            [4096, 2048],
          ],
        ],
        properties: { class: 'primary' },
      },
    ],
  });
  const decoded = decodeOpenFreeMapLabels(bytes, 14, 11240, 7023);
  assert.equal(
    decoded.labels.find((label) => label.title === 'Karachi').native,
    'کراچی',
  );
  assert(decoded.labels.some((label) => label.title === 'Hospital'));
  const street = decoded.labels.find((label) => label.title === 'Station Road');
  assert(street);
  assert(Number.isFinite(toLonLatH(street.position).lon));
  assert.equal(decoded.roads.length, 1);
  assert.equal(
    decodeOpenFreeMapLabels(bytes, 10, 731, 426).labels.some(
      (label) => label.title === 'Hospital',
    ),
    false,
  );
});

test('labels-only attribution is inline and removed with the overlay', async () => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let row;
  const owner = createMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'photoreal' }),
      subscribe: () => () => {},
    },
    store: {
      publishMapLayer: (_id, value) => {
        row = value;
      },
    },
    storage: memoryStorage({ 'gev:map-labels:v1': 'labels' }),
    registerPaintLane: () => ({
      setActive() {},
      requestPaint() {},
      unregister() {},
    }),
    fetchImpl: async (url) =>
      url === metadataUrl ? Response.json(metadata) : new Response(mapTile),
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const credits = renderer.credits.list();
    assert(
      credits.some(
        (credit) => credit.text.includes('OpenMapTiles') && credit.inline,
      ),
    );
    assert(
      credits.some(
        (credit) => credit.href === 'https://www.openstreetmap.org/copyright',
      ),
    );
    assert(
      row.options
        .filter((option) => option.value !== 'off')
        .every((option) => option.label.startsWith('OpenFreeMap')),
    );
    row.onChange('off');
    assert.equal(renderer.credits.list().length, 0);
  } finally {
    owner.destroy();
    renderer.destroy();
  }
});

test('OpenFreeMap failures are explicit and never fall back to TomTom', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let row;
  const requests = [];
  const owner = createMapLabels({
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
    storage: memoryStorage(),
    fetchImpl: async (url) => {
      requests.push(url);
      return new Response('', { status: 503 });
    },
  });

  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match(row.note, /503/);
    assert.equal(owner.getStats().candidates, 0);
    assert.deepEqual(requests, [metadataUrl]);
  } finally {
    owner.destroy();
    renderer.destroy();
  }
});

test('saved Off choices do not acquire tiles and the new preference wins over the legacy key', async () => {
  for (const saved of [
    { 'gev:tomtom-labels:v1': 'off' },
    { 'gev:map-labels:v1': 'off', 'gev:tomtom-labels:v1': 'hybrid' },
  ]) {
    const renderer = createStubRenderer();
    const viewer = {};
    bindRenderer(viewer, renderer);
    let row;
    let requests = 0;
    const owner = createMapLabels({
      viewer,
      maps: {
        getState: () => ({ activeId: 'photoreal' }),
        subscribe: () => () => {},
      },
      store: {
        publishMapLayer: (_id, value) => {
          row = value;
        },
      },
      storage: memoryStorage(saved),
      fetchImpl: async () => {
        requests++;
        return Response.json(metadata);
      },
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(row.value, 'off');
      assert.equal(requests, 0);
      assert.equal(renderer.globe.imagery.list().length, 0);
      assert.equal(renderer.credits.list().length, 0);
    } finally {
      owner.destroy();
      renderer.destroy();
    }
  }
});

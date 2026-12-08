import test from 'node:test';
import assert from 'node:assert/strict';
import { createStubRenderer } from '../render/stub/index.js';
import { bindRenderer } from '../render/rendererOf.js';
import { createMapLabels as makeMapLabels } from './mapLabels.js';
import { createRoadLayer } from './roadLayer.js';
import { tomtomTrafficImagerySpec } from './tomtomImagery.js';
import { memoryStorage } from '../testSupport/memoryStorage.mjs';
import { encodeVectorTile } from '../render/conformance/vectorTileFixture.js';
import {
  decodeOpenFreeMapLabels,
  createOpenFreeMapLabelSource,
} from './openFreeMapLabels.js';
import { clearSharedOpenFreeMapTiles } from '../sources/openFreeMap.js';
import { createMapLabelPainter, mapLabelViewport, weatherCityAlpha } from './mapLabelPaint.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';
import { tileToBBox } from '../data/tomtomTiles.js';
import { loadWeatherCities, mergeWeatherCities, weatherCitiesInTiles } from './weatherPlaces.js';

const mapTile = encodeVectorTile({
  transportation: [
    {
      type: 'LineString',
      geometry: [
        [
          [1000, 2048],
          [3000, 2048],
        ],
      ],
      properties: { class: 'motorway' },
    },
  ],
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

function createMapLabels(options) {
  const owner = makeMapLabels(options);
  owner.setRoadsEnabled(true);
  return owner;
}

test('Road is off by default and toggles on Google and Esri independently of place names without new acquisition', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  const unbind = bindRenderer(viewer, renderer);
  t.after(() => {
    unbind();
    renderer.destroy();
  });
  let map = 'photoreal';
  let changed;
  let requests = 0;
  const owner = makeMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: map }),
      subscribe(fn) {
        changed = fn;
        return () => {};
      },
    },
    store: { publishMapLayer() {} },
    registerPaintLane: () => ({
      setActive() {},
      requestPaint() {},
      unregister() {},
    }),
    fetchImpl: async (url) => {
      requests++;
      return url === metadataUrl
        ? Response.json(metadata)
        : new Response(mapTile);
    },
  });
  t.after(() => owner.destroy());
  const layer = createRoadLayer();
  layer.attachMapLabels(owner);
  t.after(() => layer.destroy());
  await t.waitFor(() => assert.ok(owner.getStats().candidates > 0), {
    timeout: 2000,
  });
  const count = requests;
  const labels = owner.getStats().candidates;
  assert.equal(owner.getRoadStats().count, 0);
  assert.equal(
    renderer.testing
      .sets()
      .filter((key) => renderer.testing.setRecord(key).kind === 'lines').length,
    0,
  );
  for (map of ['photoreal', 'esri-imagery']) {
    changed();
    await layer.enable();
    assert.ok(layer.getStats().count > 0);
    assert.equal(owner.getStats().candidates, labels);
    await layer.disable();
    assert.equal(layer.getStats().count, 0);
    assert.equal(owner.getRoadStats().count, 0);
    assert.equal(owner.getStats().candidates, labels);
  }
  assert.equal(requests, count);
});

test('reduced label detail repaints without new acquisition or changing Road visibility', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  const unbind = bindRenderer(viewer, renderer);
  let requests = 0;
  let paints = 0;
  const owner = makeMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'esri-imagery' }),
      subscribe: () => () => {},
    },
    store: { publishMapLayer() {} },
    registerPaintLane: () => ({
      setActive() {},
      requestPaint() {
        paints++;
      },
      unregister() {},
    }),
    fetchImpl: async (url) => {
      requests++;
      return url === metadataUrl
        ? Response.json(metadata)
        : new Response(mapTile);
    },
  });
  t.after(() => {
    owner.destroy();
    unbind();
    renderer.destroy();
  });
  owner.setRoadsEnabled(true);
  await t.waitFor(() => assert.ok(owner.getRoadStats().count > 0), {
    timeout: 2000,
  });
  const count = requests;
  const roads = owner.getRoadStats().count;
  const before = paints;
  owner.setReducedDetail(true);
  assert.equal(paints, before + 1);
  owner.setReducedDetail(true);
  assert.equal(
    paints,
    before + 1,
    'unrelated Radio state changes do not repaint',
  );
  owner.setReducedDetail(false);
  assert.equal(paints, before + 2);
  assert.equal(requests, count);
  assert.equal(owner.getRoadStats().count, roads);
  owner.destroy();
  owner.setReducedDetail(true);
  assert.equal(paints, before + 2, 'a disposed label owner cannot repaint');
});

test('temperature labels reuse place tiles, keep countries and restore city names when cleared', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  const unbind = bindRenderer(viewer, renderer);
  let paint;
  let requests = 0;
  t.mock.method(renderer.query, 'projectMany', (positions, projected) => {
    for (let i = 0; i < positions.length / 3; i++) {
      projected[i * 2] = 100 + (i % 5) * 140;
      projected[i * 2 + 1] = 100 + Math.floor(i / 5) * 80;
    }
  });
  const tile = encodeVectorTile({
    place: [
      { type: 'Point', geometry: [[[2048, 2048]]],
        properties: { osm_id: 'city', name: 'Delhi', class: 'city', rank: 1 } },
      { type: 'Point', geometry: [[[1024, 1024]]],
        properties: { osm_id: 'country', name: 'India', class: 'country', rank: 1 } },
    ],
  });
  const owner = makeMapLabels({
    viewer,
    maps: { getState: () => ({ activeId: 'esri-imagery' }), subscribe: () => () => {} },
    store: { publishMapLayer() {} },
    registerPaintLane: (_name, callback) => {
      paint = callback;
      return { setActive() {}, requestPaint() {}, unregister() {} };
    },
    fetchImpl: async (url) => {
      requests++;
      return url === metadataUrl ? Response.json(metadata) : new Response(tile);
    },
  });
  t.after(() => { owner.destroy(); unbind(); renderer.destroy(); });
  await t.waitFor(() => assert.ok(owner.getStats().candidates > 0), { timeout: 2000 });
  const count = requests;
  const texts = [];
  const capsules = [];
  const frame = {
    ctx: {
      save() {}, restore() {}, strokeText() {},
      beginPath() {}, roundRect(x, y, w, h, radius) { capsules.push({ x, y, w, h, radius }); }, fill() {}, stroke() {},
      fillText(text) { texts.push(text); },
      measureText: (text) => ({ width: text.length * 7 }),
    },
    width: 800, height: 600, cameraHeight: 2_000_000,
  };
  const sampled = [];
  owner.setTemperatureSampler((lat, lon) => {
    sampled.push([lat, lon]);
    return { text: '23.5 °C', color: '#112233', textColor: '#ffffff' };
  });
  paint(frame);
  assert.ok(texts.includes('INDIA'), 'country names are uppercase above temperature');
  assert.ok(texts.includes('Delhi'), 'city name remains on its own line');
  assert.ok(texts.includes('23.5 °C'), 'temperature is painted separately below the city');
  assert.ok(!texts.includes('Delhi  23.5 °C'), 'do not combine city and temperature into one line');
  assert.ok(capsules.length > 0);
  assert.ok(capsules.every((pill) => pill.radius === pill.h / 2), 'temperature badges have capsule-shaped corners');
  assert.ok(sampled.every(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)));
  texts.length = 0;
  paint({ ...frame, cameraHeight: 20_000_000 });
  assert.ok(texts.includes('INDIA'));
  assert.ok(texts.includes('Delhi'), 'major cities appear even from a full-globe view');
  texts.length = 0;
  paint({ ...frame, cameraHeight: 50_000_000 });
  assert.ok(!texts.some((text) => text.startsWith('Delhi')), 'very distant views still reduce city clutter');
  texts.length = 0;
  owner.setTemperatureSampler(null);
  paint(frame);
  assert.ok(texts.includes('Delhi'));
  assert.ok(!texts.some((text) => text.includes('°C')));
  assert.equal(requests, count, 'temperature changes require no additional place or weather requests');
  const currentRequests = [];
  const statuses = [];
  owner.setTemperatureSampler(() => null, {
    load: async (points) => {
      currentRequests.push(points);
      throw new Error('OpenWeather key required');
    },
    onStatus: (problem) => statuses.push(problem),
  });
  paint({ ...frame, cameraHeight: 50_000_000 });
  paint(frame);
  await t.waitFor(() => assert.equal(currentRequests.length, 1), { timeout: 2000 });
  assert.equal(currentRequests[0].length, 1, 'only the visible city, not countries or off-screen places, is requested');
  await t.waitFor(() => assert.deepEqual(statuses, ['OpenWeather key required']), { timeout: 2000 });
  let requestSignal, finish;
  owner.setTemperatureSampler(() => null, {
    load: (_points, { signal }) => {
      requestSignal = signal;
      return new Promise(resolve => { finish = resolve; });
    },
  });
  paint(frame);
  await t.waitFor(() => assert.ok(requestSignal), { timeout: 2000 });
  owner.setTemperatureSampler(null);
  assert.equal(requestSignal.aborted, true);
  finish();
});

test('weather city visibility fades in at distant zooms while Radio keeps its original detail policy', () => {
  assert.equal(weatherCityAlpha(0, 60_000_000), 0);
  assert.ok(weatherCityAlpha(0, 50_000_000) > 0);
  assert.equal(weatherCityAlpha(0, 23_000_000), 1);
  assert.ok(weatherCityAlpha(4, 11_000_000) > 0);
  assert.ok(weatherCityAlpha(4, 11_000_000) < weatherCityAlpha(4, 9_000_000));
  assert.equal(weatherCityAlpha(99, 1_000), 0);
  assert.equal(weatherCityAlpha(12, 100_000), 0);
  assert.equal(weatherCityAlpha(12, 10_000), 1, 'high-rank settlements are revealed instead of excluded forever');
  assert.equal(weatherCityAlpha(null, 10_000, 'hamlet'), 1, 'unranked settlements are visible at local zoom');
});

test('weather city culling follows acquired tile coverage, including the dateline, without a count cap', () => {
  const cities = [
    { lat: 10, lon: 179 },
    { lat: 10, lon: -179 },
    { lat: -10, lon: 179 },
    ...Array.from({ length: 400 }, () => ({ lat: 10, lon: 10 })),
    { lat: 90, lon: 10 },
    { lat: -90, lon: 10 },
  ];
  assert.deepEqual(weatherCitiesInTiles(cities, [{ z: 2, x: 3, y: 1 }, { z: 2, x: 0, y: 1 }]), cities.slice(0, 2));
  assert.equal(weatherCitiesInTiles(cities, [{ z: 2, x: 2, y: 1 }]).length, 400);
  assert.deepEqual(weatherCitiesInTiles(cities, [{ z: 0, x: 0, y: 0 }]), cities);
  assert.deepEqual(weatherCitiesInTiles(cities, [{ z: 2, x: 2, y: 0 }]), [cities.at(-2)]);
  assert.deepEqual(weatherCitiesInTiles(cities, [{ z: 2, x: 2, y: 3 }]), [cities.at(-1)]);
  assert.deepEqual(weatherCitiesInTiles(cities, []), []);
});

test('weather paint projects only zoom-eligible front-side labels and preserves their indices', () => {
  let weather = true;
  const counts = [];
  const texts = [];
  const painter = createMapLabelPainter({
    projectMany(positions, projected) {
      counts.push(positions.length / 3);
      for (let i = 0; i < positions.length / 3; i++) {
        projected[i * 2] = 100 + i * 160;
        projected[i * 2 + 1] = 100;
      }
    },
  }, { weatherMode: () => weather });
  painter.setLabels([
    { id: 'hidden-country', title: 'BACK', kind: 'country', priority: 0, position: fromDegrees(-100, 28) },
    { id: 'hidden-state', title: 'STATE', kind: 'state', priority: 1, position: fromDegrees(77, 28) },
    { id: 'hidden-minor', title: 'Minor', kind: 'city', displayClass: 12, priority: 2, position: fromDegrees(77, 28) },
    { id: 'capital', title: 'Capital', kind: 'city', displayClass: 0, priority: 3, position: fromDegrees(77, 28) },
  ]);
  const frame = {
    ctx: { save() {}, restore() {}, strokeText() {}, fillText: text => texts.push(text), measureText: text => ({ width: text.length * 7 }) },
    width: 800, height: 600, cameraHeight: 10_000_000,
    occluder: { isPointVisible: p => p.x > 0 },
  };
  painter.paint(frame);
  assert.deepEqual(counts, [1]);
  assert.deepEqual(texts, ['Capital']);
  texts.length = 0;
  painter.paint({ ...frame, cameraHeight: 1_000 });
  assert.deepEqual(counts, [1, 2]);
  assert.deepEqual(texts, ['Minor', 'Capital'], 'compacted projections still index the correct labels');
  weather = false;
  painter.paint(frame);
  assert.equal(counts.at(-1), 4, 'normal map and Radio projection behavior is unchanged');
});

test('weather cities retain detailed tile settlements and the full bundled importance range', async () => {
  const cities = await loadWeatherCities();
  assert.ok(cities.some((city) => city.displayClass > 4));
  const city = (id, title, lon, lat) => ({ id, title, kind: 'city', position: fromDegrees(lon, lat) });
  const bundled = [{ ...city('capital', 'New Delhi', 77.21, 28.61), displayClass: 2 }, city('france', 'Paris', 2.35, 48.86)];
  const local = [city('detailed-capital', 'New Delhi', 77.22, 28.62), city('texas', 'Paris', -95.55, 33.66),
    { ...city('local-town', 'Local town', 77.3, 28.7), kind: 'town', displayClass: 1000 }];
  const merged = mergeWeatherCities(bundled, local);
  assert.deepEqual(merged.map((label) => label.id), ['france', 'detailed-capital', 'texas', 'local-town']);
  assert.equal(merged.find((label) => label.id === 'detailed-capital').displayClass, 2, 'matched capitals keep their global importance');
  assert.equal(merged.find((label) => label.id === 'local-town').displayClass, null, 'tile-local ranks must not act as global zoom cutoffs');
  assert.equal(local.at(-1).displayClass, 1000, 'merging does not mutate cached tile labels');
});

test('weather labels have no fixed count ceiling and country text is two points larger', () => {
  let weather = true;
  const painter = createMapLabelPainter({
    projectMany(positions, projected) {
      for (let i = 0; i < positions.length / 3; i++) {
        projected[i * 2] = 100 + (i % 25) * 110;
        projected[i * 2 + 1] = 100 + Math.floor(i / 25) * 80;
      }
    },
  }, { weatherMode: () => weather });
  const labels = Array.from({ length: 350 }, (_, i) => ({
    id: `city:${i}`, title: `City ${i}`, kind: 'city', displayClass: 12, priority: 2,
    position: fromDegrees(77, 28),
  }));
  labels.push({ id: 'country', title: 'INDIA', kind: 'country', priority: 0, position: fromDegrees(77, 28) });
  painter.setLabels(labels);
  let countryFont;
  const frame = {
    ctx: { save() {}, restore() {}, strokeText() {}, measureText: (s) => ({ width: s.length * 7 }),
      fillText(text) { if (text === 'INDIA') countryFont = this.font; } },
    width: 4000, height: 2000, cameraHeight: 1_000,
  };
  painter.paint(frame);
  assert.equal(painter.getStats().visible, 351, 'all separated weather labels fit, including labels beyond the old 300 cap');
  const px = Number(countryFont.match(/([\d.]+)px/)[1]);
  assert.ok(Math.abs((px - 12) * 72 / 96 - 2) < 1e-8);
  weather = false;
  painter.paint(frame);
  assert.equal(painter.getStats().visible, 300, 'non-weather label policy is unchanged');
  painter.destroy();
});

test('Wind and Pressure label policies compose and restore states only after the final weather layer stops', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  const unbind = bindRenderer(viewer, renderer);
  let paint;
  t.mock.method(renderer.query, 'projectMany', (positions, projected) => {
    for (let i = 0; i < positions.length / 3; i++) {
      projected[i * 2] = 100 + i * 180;
      projected[i * 2 + 1] = 100;
    }
  });
  const tile = encodeVectorTile({
    place: [
      { type: 'Point', geometry: [[[2048, 2048]]], properties: { osm_id: 'country', name: 'India', class: 'country', rank: 1 } },
      { type: 'Point', geometry: [[[1024, 1024]]], properties: { osm_id: 'state', name: 'Uttar Pradesh', class: 'state', rank: 1 } },
      { type: 'Point', geometry: [[[512, 512]]], properties: { osm_id: 'province', name: 'Province name', class: 'province', rank: 1 } },
    ],
  });
  const owner = makeMapLabels({
    viewer, maps: { getState: () => ({ activeId: 'esri-imagery' }), subscribe: () => () => {} },
    store: { publishMapLayer() {} },
    registerPaintLane: (_lane, callback) => {
      paint = callback;
      return { setActive() {}, requestPaint() {}, unregister() {} };
    },
    fetchImpl: async (url) => url === metadataUrl ? Response.json(metadata) : new Response(tile),
  });
  t.after(() => { owner.destroy(); unbind(); renderer.destroy(); });
  await t.waitFor(() => assert.ok(owner.getStats().candidates > 0), { timeout: 2000 });
  const texts = [];
  const frame = {
    ctx: { save() {}, restore() {}, strokeText() {}, fillText: (s) => texts.push(s), measureText: (s) => ({ width: s.length * 7 }) },
    width: 800, height: 600, cameraHeight: 4_000_000,
  };
  owner.setWeatherLayer('wind', true);
  owner.setWeatherLayer('pressure', true);
  await t.waitFor(() => assert.ok(owner.getStats().candidates > 1_000), { timeout: 2000 });
  paint(frame);
  assert.ok(texts.includes('INDIA'));
  assert.ok(!texts.includes('Uttar Pradesh') && !texts.includes('Province name'));
  owner.setWeatherLayer('wind', false);
  texts.length = 0;
  paint(frame);
  assert.ok(!texts.includes('Uttar Pradesh'), 'Pressure still owns weather-only labels');
  owner.setWeatherLayer('pressure', false);
  texts.length = 0;
  paint(frame);
  assert.ok(texts.includes('India') && texts.includes('Uttar Pradesh'));
});

test('basemap switches preserve road geometry and labels and hide duplicate street overlays', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let id = 'esri-imagery';
  let row;
  let changed;
  const requests = [];
  const activeChanges = [];
  let submissions = 0;
  const lines = renderer.draw.lines.bind(renderer.draw);
  const createLines = t.mock.method(renderer.draw, 'lines', (spec) => {
    const set = lines(spec);
    const write = set.set.bind(set);
    t.mock.method(set, 'set', (items) => {
      submissions++;
      return write(items);
    });
    return set;
  });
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
    registerPaintLane: () => ({
      setActive: (active) => activeChanges.push(active),
      requestPaint() {},
      unregister() {},
    }),
    fetchImpl: async (url) => {
      requests.push(url);
      if (url === metadataUrl) return Response.json(metadata);
      assert.match(url, /^https:\/\/tiles\.openfreemap\.org\/fixture\//);
      return new Response(mapTile);
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(row.value, 'hybrid');
  const roadRecord = () =>
    renderer.testing
      .sets()
      .map((key) => renderer.testing.setRecord(key))
      .find((record) => record.kind === 'lines');
  const esri = roadRecord();
  assert(esri.items.size > 0);
  assert.equal(esri.spec.clampTo, 'both');
  assert.equal(esri.spec.pickable, false);
  assert.equal(renderer.globe.imagery.list().length, 0);
  const labelCount = labels.getStats().candidates;
  const fetched = requests.length;
  const submitted = submissions;
  assert(submitted > 0);
  const built = createLines.mock.callCount();
  activeChanges.length = 0;
  for (id of ['photoreal', 'esri-imagery', 'photoreal']) {
    changed();
    assert.equal(roadRecord(), esri, 'the existing GPU draw set survives');
    assert.equal(
      labels.getStats().candidates,
      labelCount,
      'labels never clear',
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(createLines.mock.callCount(), built);
  assert.equal(submissions, submitted, 'road geometry is not resubmitted');
  assert.equal(requests.length, fetched, 'unchanged view needs no acquisition');
  assert(!activeChanges.includes(false), 'the label paint lane never hides');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert.equal(row.note, '');
  id = 'maptiler-streets';
  changed();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row.note, '');
  assert.ok(labels.getStats().candidates > 0);
  assert.equal(
    roadRecord().show,
    false,
    'MapTiler supplies road geometry; only our text overlay is needed',
  );
  id = 'esri-imagery';
  changed();
  assert.equal(roadRecord(), esri);
  assert.equal(esri.show, true);
  assert.equal(submissions, submitted);
  assert.equal(requests.length, fetched);
  assert.equal(row.onChange, undefined);
  assert.equal(row.options, undefined);
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert.equal(requests.filter((url) => url === metadataUrl).length, 1);
  assert(requests.every((url) => !url.includes('tomtom')));
  labels.destroy();
  assert.equal(row, null);
  assert.equal(changed, null);
  assert.equal(roadRecord(), undefined);
  renderer.destroy();
});

test('satellite to 3D switches keep in-flight overlay acquisition alive', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let id = 'esri-imagery';
  let changed;
  const pending = [];
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  const owner = createMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: id }),
      subscribe(fn) {
        changed = fn;
        return () => {};
      },
    },
    store: { publishMapLayer() {} },
    storage: memoryStorage(),
    fetchImpl: async (url, { signal }) => {
      if (url === metadataUrl) return Response.json(metadata);
      pending.push({ url, signal });
      await ready;
      return new Response(mapTile);
    },
  });
  t.after(() => {
    release();
    owner.destroy();
    renderer.destroy();
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(pending.length > 0);
  assert.equal(
    renderer.testing.sets().length,
    0,
    'geometry waits for tile data',
  );
  const requests = pending.length;
  id = 'photoreal';
  changed();
  assert.equal(renderer.testing.sets().length, 0);
  assert(pending.every(({ signal }) => !signal.aborted));
  assert.equal(pending.length, requests);
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(new Set(pending.map(({ url }) => url)).size, pending.length);
  assert(renderer.testing.setRecord(renderer.testing.sets()[0]).items.size > 0);
  assert(owner.getStats().candidates > 0);
});

for (const basemap of ['esri-imagery', 'photoreal']) {
  test(`${basemap} preserves overlapping pan requests and retries only a failed tile`, async (t) => {
    const renderer = createStubRenderer();
    const viewer = {};
    bindRenderer(viewer, renderer);
    let changed;
    let row;
    let x = 100;
    const requests = [];
    t.mock.method(console, 'warn', () => {});
    t.mock.method(renderer.camera, 'on', (event, listener) => {
      if (event === 'changed') changed = listener;
      return () => {};
    });
    t.mock.method(renderer.query, 'pickEllipsoid', () => null);
    t.mock.method(renderer.camera, 'pose', () => ({
      lat: 0,
      fovy: Math.PI / 3,
      height:
        (40_075_017 *
          (renderer.canvas.clientHeight || renderer.canvas.height)) /
        (256 * 2 ** 7.5 * 2 * Math.tan(Math.PI / 6)),
    }));
    t.mock.method(renderer.camera, 'viewRectangle', () => {
      const box = tileToBBox(8, x, 100);
      const width = box.east - box.west;
      const height = box.north - box.south;
      return {
        west: box.west + width * 0.1,
        east: box.east + width * 1.9,
        south: box.south + height * 0.1,
        north: box.north - height * 0.1,
      };
    });
    const owner = createMapLabels({
      viewer,
      maps: {
        getState: () => ({ activeId: basemap }),
        subscribe: () => () => {},
      },
      store: { publishMapLayer: (_id, value) => (row = value) },
      storage: memoryStorage(),
      fetchImpl: async (url, { signal }) => {
        if (url === metadataUrl) return Response.json(metadata);
        return new Promise((resolve, reject) => {
          const abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
          requests.push({
            url,
            signal,
            finish(status = 200) {
              signal.removeEventListener('abort', abort);
              resolve(new Response(status === 200 ? mapTile : '', { status }));
            },
          });
        });
      },
    });
    t.after(() => {
      owner.destroy();
      assert.equal(renderer.testing.sets().length, 0);
      renderer.destroy();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(requests.length, 3);
    const find = (column) =>
      requests.find(({ url }) => url.endsWith(`/8/${column}/100.pbf`));
    const retained = [find(101), find(102)];
    x = 101;
    changed();
    await new Promise(setImmediate);
    assert.equal(find(100).signal.aborted, true);
    assert(retained.every(({ signal }) => !signal.aborted));
    await new Promise((resolve) => setTimeout(resolve, 280));
    assert.equal(
      requests.length,
      4,
      'one new request, not three restarted requests',
    );
    assert.equal(requests.filter(({ signal }) => signal.aborted).length, 1);
    retained[0].finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert(
      renderer.testing.sets().some((key) => key.endsWith(':8/101/100')),
      'a retained request renders in the new viewport before the others finish',
    );
    retained[1].finish();
    find(103).finish(503);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match(row.note, /503/);
    assert.equal(renderer.testing.sets().length, 2);
    changed();
    await new Promise((resolve) => setTimeout(resolve, 280));
    assert.equal(requests.length, 5, 'retry fetches only the failed tile');
    assert.equal(
      requests.filter(({ url }) => url.endsWith('/8/101/100.pbf')).length,
      1,
    );
    assert.equal(
      requests.filter(({ url }) => url.endsWith('/8/102/100.pbf')).length,
      1,
    );
    requests.at(-1).finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(row.note, '');
    assert.equal(renderer.testing.sets().length, 3);
  });

  test(`${basemap} reuses rendered tiles immediately on zoom-back and paints missing pan tiles progressively`, async (t) => {
    const renderer = createStubRenderer();
    const viewer = {};
    bindRenderer(viewer, renderer);
    let changed;
    let zoom = 8;
    let x = 100;
    let y = 100;
    let pan = false;
    let hold = false;
    let validView = true;
    let zoomWait = null;
    let releaseZoom;
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    const requests = [];
    let submissions = 0;
    const lines = renderer.draw.lines.bind(renderer.draw);
    t.mock.method(renderer.draw, 'lines', (spec) => {
      const set = lines(spec);
      const write = set.set.bind(set);
      t.mock.method(set, 'set', (items) => {
        submissions++;
        return write(items);
      });
      return set;
    });
    t.mock.method(renderer.camera, 'on', (event, listener) => {
      if (event === 'changed') changed = listener;
      return () => {};
    });
    t.mock.method(renderer.query, 'pickEllipsoid', () => null);
    t.mock.method(renderer.camera, 'pose', () => ({
      lat: 0,
      fovy: Math.PI / 3,
      height:
        (40_075_017 *
          (renderer.canvas.clientHeight || renderer.canvas.height)) /
        (256 * 2 ** (zoom - 0.5) * 2 * Math.tan(Math.PI / 6)),
    }));
    t.mock.method(renderer.camera, 'viewRectangle', () => {
      if (!validView) return null;
      const box = tileToBBox(zoom, x, y);
      const width = box.east - box.west;
      const height = box.north - box.south;
      return {
        west: box.west + width * 0.1,
        east: box.east + width * (pan ? 1.1 : -0.1),
        south: box.south + height * 0.1,
        north: box.north - height * 0.1,
      };
    });
    const owner = createMapLabels({
      viewer,
      maps: {
        getState: () => ({ activeId: basemap }),
        subscribe: () => () => {},
      },
      store: { publishMapLayer() {} },
      storage: memoryStorage(),
      fetchImpl: async (url) => {
        if (url === metadataUrl) return Response.json(metadata);
        requests.push(url);
        if (zoomWait && !url.includes('/8/')) await zoomWait;
        if (hold && url.endsWith('/8/102/100.pbf')) await ready;
        return new Response(mapTile);
      },
    });
    t.after(() => {
      release();
      releaseZoom?.();
      owner.destroy();
      assert.equal(renderer.testing.sets().length, 0);
      renderer.destroy();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(requests.length, 1);
    const firstId = renderer.testing.sets()[0];
    const first = renderer.testing.setRecord(firstId);
    assert(first.items.size > 0);
    const candidates = owner.getStats().candidates;
    assert(candidates > 0);
    validView = false;
    changed();
    assert.equal(first.show, true, 'a transient missing footprint keeps roads');
    assert.equal(owner.getStats().candidates, candidates);
    validView = true;
    changed();
    for (const nextZoom of [10, 7]) {
      zoomWait = new Promise((resolve) => (releaseZoom = resolve));
      const previousRequests = requests.length;
      const previousSubmissions = submissions;
      zoom = nextZoom;
      x = y = 100 * 2 ** (zoom - 8);
      changed();
      assert.equal(
        first.show,
        true,
        'existing roads follow the zoom immediately',
      );
      assert.equal(owner.getStats().candidates, candidates);
      await new Promise((resolve) => setTimeout(resolve, 280));
      assert.equal(requests.length, previousRequests + 1);
      assert.equal(submissions, previousSubmissions);
      assert.equal(first.show, true, 'old roads survive a delayed replacement');
      assert.equal(owner.getStats().candidates, candidates);
      releaseZoom();
      zoomWait = null;
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(submissions, previousSubmissions + 1);
      assert.equal(first.show, false);
      zoom = 8;
      x = y = 100;
      changed();
      assert.equal(renderer.testing.setRecord(firstId), first);
      assert.equal(
        first.show,
        true,
        'cached geometry shows before any debounce',
      );
      assert.equal(
        submissions,
        previousSubmissions + 1,
        'zoom-back does not rebuild road geometry',
      );
      assert.equal(
        requests.length,
        previousRequests + 1,
        'zoom-back does not reacquire cached tiles',
      );
    }
    const beforePanRequests = requests.length;
    const beforePanSubmissions = submissions;
    pan = true;
    hold = true;
    changed();
    assert.equal(
      first.show,
      true,
      'cached coverage remains visible during pan',
    );
    await new Promise((resolve) => setTimeout(resolve, 280));
    assert.equal(
      requests.length,
      beforePanRequests + 2,
      'only the two newly exposed tiles are fetched',
    );
    assert.equal(
      submissions,
      beforePanSubmissions + 1,
      'the fast tile renders without waiting for the slow tile',
    );
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(submissions, beforePanSubmissions + 2);
    assert.equal(renderer.testing.setRecord(firstId), first);
    assert.equal(first.show, true);
    assert.equal(renderer.testing.sets().length, 5);
  });
}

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
    owner.destroy();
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
  let batchHeights;
  const project = (position) => {
    const point = toLonLatH(position);
    return { x: 100 + (point.lon - 67) * 100, y: 200 - point.height / 10 };
  };
  const painter = createMapLabelPainter(
    {
      projectMany(positions, out) {
        batchHeights = [];
        for (let i = 0; i < positions.length / 3; i++) {
          const position = {
            x: positions[i * 3],
            y: positions[i * 3 + 1],
            z: positions[i * 3 + 2],
          };
          batchHeights.push(toLonLatH(position).height);
          const screen = project(position);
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
    surface = false;
    painter.paint(frame);
    assert(
      batchHeights.every((height) => Math.abs(height) < 1e-6),
      'switching back to imagery restores original label anchors without clearing labels',
    );
    const samples = warmed.length;
    surface = true;
    painter.paint(frame);
    assert(Math.abs(batchHeights[0] + 98.5) < 1e-6);
    assert(Math.abs(batchHeights[1] - 401.5) < 1e-6);
    assert.equal(
      warmed.length,
      samples,
      'returning to 3D reuses ground anchors',
    );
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
  const spec = tomtomTrafficImagerySpec({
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
  const failing = tomtomTrafficImagerySpec({
    fetchImpl: async () => new Response('', { status: 429 }),
    onError: (error) => failures.push(error.status),
  });
  await assert.rejects(failing.fetchTile(request), /429/);
  assert.deepEqual(failures, [429]);
});

test('labels ignore saved choices and ignore failures after teardown', async () => {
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
  assert.equal(row.value, 'hybrid');
  assert.equal(renderer.globe.imagery.list().length, 0);
  assert(pending.length > 0);
  owner.destroy();
  for (const request of pending)
    request.resolve(new Response('', { status: 503 }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(row, null);
  assert.equal(owner.getStats().candidates, 0);
  owner.destroy();
  renderer.destroy();
});

test('vector road rendering failures are visible and recover from cached tiles', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let row;
  let requests = 0;
  let fail = true;
  let changed;
  const lines = renderer.draw.lines.bind(renderer.draw);
  t.mock.method(renderer.draw, 'lines', (spec) => {
    const set = lines(spec);
    const write = set.set.bind(set);
    t.mock.method(set, 'set', (items) => {
      if (fail) throw new Error('Road geometry unavailable');
      return write(items);
    });
    return set;
  });
  t.mock.method(console, 'warn', () => {});
  const owner = createMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'esri-imagery' }),
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
    },
    storage: memoryStorage(),
    store: {
      publishMapLayer: (_id, value) => {
        row = value;
      },
    },
    fetchImpl: async (url) => {
      if (url === metadataUrl) return Response.json(metadata);
      requests++;
      return new Response(mapTile);
    },
  });
  t.after(() => {
    owner.destroy();
    renderer.destroy();
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(row.note, 'Road geometry unavailable');
  const fetched = requests;
  fail = false;
  changed();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    requests,
    fetched,
    'recovery reuses cached vector data without a fetch callback',
  );
  assert.equal(row.note, '', 'the recovered tile clears its warning');
  assert(renderer.testing.setRecord(renderer.testing.sets()[0]).items.size > 0);
});

test('vector labels retain names and stable ids and reuse geometry beyond the native zoom', async () => {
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

test('label sources honor native zooms above 14 without an application cap', async () => {
  const urls = [];
  const source = createOpenFreeMapLabelSource(async (url) => {
    urls.push(url);
    if (url === metadataUrl)
      return Response.json({ ...metadata, minzoom: 15, maxzoom: 18 });
    return new Response(mapTile);
  });
  try {
    assert.equal((await source.getMetadata()).maxzoom, 18);
    assert.equal(source.maxZoom, 18);
    const tile = await source.tile(
      { level: 20, x: 2924, y: 1704 },
      new AbortController().signal,
    );
    assert.match(urls.at(-1), /\/18\/731\/426\.pbf$/);
    assert(tile.roads.length > 0);
    assert.equal(tile.roads[0].widthPx, 1.25);
    assert.equal(tile.roads[0].mode, 'draped');
  } finally {
    source.clear();
  }
});

test('road geometry is clipped to tile cores, retains short segments and uses pixel widths', () => {
  const bytes = encodeVectorTile({
    transportation: [
      {
        type: 'LineString',
        geometry: [
          [
            [-100, 2048],
            [4200, 2048],
          ],
        ],
        properties: { class: 'motorway' },
      },
      {
        type: 'LineString',
        geometry: [
          [
            [2000, 2000],
            [2001, 2001],
          ],
        ],
        properties: { class: 'minor' },
      },
    ],
  });
  const { roads } = decodeOpenFreeMapLabels(bytes, 18, 731, 426);
  assert.equal(roads.length, 2);
  const box = tileToBBox(18, 731, 426);
  const ends = roads[0].positions.map(toLonLatH);
  assert(Math.abs(ends[0].lon - box.west) < 1e-8);
  assert(Math.abs(ends[1].lon - box.east) < 1e-8);
  assert.deepEqual(
    roads.map((road) => road.widthPx),
    [1.25, 0.65],
  );
  assert(roads.every((road) => road.clampTo === 'both'));
  assert.equal(
    decodeOpenFreeMapLabels(bytes, 8, 1, 1).roads.length,
    1,
    'minor roads stay hidden below their display zoom',
  );
});

test('road classes progressively reveal geometry, names and shields at their display zoom', () => {
  const classes = [
    'motorway',
    'trunk',
    'primary',
    'secondary',
    'tertiary',
    'minor',
  ];
  const line = (kind, i) => ({
    type: 'LineString',
    geometry: [
      [
        [1000, 1000 + i * 100],
        [3000, 1000 + i * 100],
      ],
    ],
    properties: { class: kind, name: `${kind} name`, ref: `${kind} ref` },
  });
  const bytes = encodeVectorTile({
    transportation: [...classes, 'service', 'path'].map(line),
    transportation_name: classes.map(line),
  });
  for (const [zoom, visible] of [
    [0, classes.slice(0, 2)],
    [7, classes.slice(0, 2)],
    [9, classes.slice(0, 2)],
    [10, classes.slice(0, 3)],
    [11, classes.slice(0, 4)],
    [12, classes.slice(0, 5)],
    [13, classes.slice(0, 5)],
    [14, classes],
    [18, classes],
  ]) {
    const { roads, labels } = decodeOpenFreeMapLabels(bytes, zoom, 0, 0);
    assert.equal(roads.length, visible.length, `road geometry at zoom ${zoom}`);
    assert.deepEqual(
      labels
        .filter((label) => label.kind === 'shield')
        .map((label) => label.title),
      zoom >= 7 ? visible.map((kind) => `${kind} ref`) : [],
      `road shields at zoom ${zoom}`,
    );
    assert.deepEqual(
      labels
        .filter((label) => label.kind === 'road')
        .map((label) => label.title),
      zoom >= 10 ? visible.map((kind) => `${kind} name`) : [],
      `road names at zoom ${zoom}`,
    );
  }
});

test('reduced map labels reveal cities progressively by importance, with full restoration', () => {
  const point = (name, kind, rank) => ({
    type: 'Point',
    geometry: [[[2048, 2048]]],
    properties: {
      name,
      class: kind,
      ...(rank == null ? {} : { rank }),
    },
  });
  const bytes = encodeVectorTile({
    place: [
      point('India', 'country', 1),
      point('Asia', 'continent', 1),
      point('A state', 'state', 1),
      point('Delhi', 'city', 1),
      point('Capital', 'city', 0),
      point('Large city', 'city', 2),
      point('Mumbai', 'city', 3),
      point('Regional city', 'city', 4),
      point('Additional city', 'city', 5),
      point('Less important city', 'city', 6),
      point('Unranked city', 'city'),
      point('A town', 'town', 1),
      point('A village', 'village', 1),
      point('A hamlet', 'hamlet', 1),
      point('A neighbourhood', 'neighbourhood', 1),
    ],
    poi: [point('A museum', 'museum', 1)],
    water_name: [point('A lake', 'lake', 1)],
    aerodrome_label: [point('An airport', 'international', 1)],
    transportation_name: [
      {
        type: 'LineString',
        geometry: [
          [
            [1000, 2048],
            [3000, 2048],
          ],
        ],
        properties: { class: 'motorway', name: 'Main road', ref: 'X1' },
      },
    ],
  });
  const labels = decodeOpenFreeMapLabels(bytes, 14, 8192, 8192).labels;
  let reduced = true;
  const painted = [];
  const reservations = [];
  const painter = createMapLabelPainter(
    {
      projectMany(source, out) {
        for (let i = 0; i < source.length / 3; i++) {
          out[i * 2] = 100 + (i % 5) * 220;
          out[i * 2 + 1] = 100 + Math.floor(i / 5) * 100;
        }
      },
    },
    { reducedDetail: () => reduced },
  );
  painter.setLabels(labels);
  const paint = (cameraHeight) => {
    painted.length = 0;
    reservations.length = 0;
    painter.paint({
      width: 1200,
      height: 700,
      cameraHeight,
      reserveLabelRect(group, rect) {
        reservations.push({ group, ...rect });
      },
      ctx: {
        save() {},
        restore() {},
        strokeText() {},
        fillRect() {},
        measureText: (title) => ({ width: title.length * 7 }),
        fillText: (title) => painted.push(title),
      },
    });
    return [...painted].sort();
  };
  const stages = [
    [16_000_000, ['India']],
    [12_000_000, ['Capital', 'India']],
    [8_000_000, ['Capital', 'Delhi', 'India']],
    [5_500_000, ['Capital', 'Delhi', 'India', 'Large city']],
    [3_500_000, ['Capital', 'Delhi', 'India', 'Large city', 'Mumbai']],
    [
      2_000_000,
      ['Capital', 'Delhi', 'India', 'Large city', 'Mumbai', 'Regional city'],
    ],
  ];
  for (const [height, expected] of stages) {
    assert.deepEqual(paint(height), expected, `at ${height} m`);
    const next = stages[stages.findIndex(([value]) => value === height) + 1];
    if (next)
      assert.deepEqual(paint(height - 1), next[1], `just below ${height} m`);
  }
  for (const height of [1_999_999, 500]) {
    assert.deepEqual(paint(height), [
      'Additional city',
      'Capital',
      'Delhi',
      'India',
      'Large city',
      'Mumbai',
      'Regional city',
    ]);
    assert.equal(reservations.length, painted.length);
    assert.ok(
      reservations.every(
        ({ group, w, h }) => group === 'map-labels' && w > 0 && h > 0,
      ),
    );
  }
  reduced = false;
  assert.deepEqual(paint(500), labels.map((label) => label.title).sort());
  assert.equal(
    reservations.length,
    0,
    'Radio-off map text does not reserve Radio label space',
  );
  reduced = true;
  assert.deepEqual(paint(18_000_000), ['India']);
  painter.destroy();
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

test('label acquisition excludes rotated off-screen corners and starts at the screen center', () => {
  const corners = [
    [0, 2],
    [2, 0],
    [0, -2],
    [-2, 0],
  ];
  const view = mapLabelViewport(
    {
      viewRectangle: () => ({ west: -2, east: 2, south: -2, north: 2 }),
      pose: () => ({ height: 100000, lat: 0, fovy: Math.PI / 3 }),
    },
    { clientWidth: 800, clientHeight: 800 },
    14,
    {
      pickEllipsoid(x, y) {
        if (x === 400 && y === 400) return fromDegrees(0.5, 0.5);
        const index = y === 0 ? (x === 0 ? 0 : 1) : x === 800 ? 2 : 3;
        return fromDegrees(...corners[index]);
      },
    },
  );
  assert(view.tiles.length > 0 && view.tiles.length <= 48);
  for (const tile of view.tiles) {
    const b = tileToBBox(tile.z, tile.x, tile.y);
    const dx =
      b.west <= 0 && b.east >= 0
        ? 0
        : Math.min(Math.abs(b.west), Math.abs(b.east));
    const dy =
      b.south <= 0 && b.north >= 0
        ? 0
        : Math.min(Math.abs(b.south), Math.abs(b.north));
    assert(
      dx + dy <= 2 + 1e-9,
      'a label tile must intersect the visible diamond',
    );
  }
  const first = view.tiles[0];
  const b = tileToBBox(first.z, first.x, first.y);
  assert(b.west <= 0.5 && b.east >= 0.5 && b.south <= 0.5 && b.north >= 0.5);
});

test('a camera change immediately cancels stale label requests before the debounce', async (t) => {
  const renderer = createStubRenderer();
  const viewer = {};
  bindRenderer(viewer, renderer);
  let changed;
  const requests = [];
  let west = -100;
  t.mock.method(renderer.query, 'pickEllipsoid', () => null);
  t.mock.method(renderer.camera, 'viewRectangle', () => ({
    west,
    east: west + 1,
    south: 10,
    north: 11,
  }));
  t.mock.method(renderer.camera, 'on', (event, listener) => {
    if (event === 'changed') changed = listener;
    return () => {};
  });
  const owner = createMapLabels({
    viewer,
    maps: {
      getState: () => ({ activeId: 'esri-imagery' }),
      subscribe: () => () => {},
    },
    store: { publishMapLayer() {} },
    storage: memoryStorage({ 'gev:map-labels:v1': 'labels' }),
    fetchImpl: async (url, { signal }) => {
      if (url === metadataUrl) return Response.json(metadata);
      requests.push(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });
  t.after(() => {
    owner.destroy();
    renderer.destroy();
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(requests.length > 0);
  changed();
  assert(
    requests.every((signal) => !signal.aborted),
    'movement within the same tile selection must not cancel useful downloads',
  );
  t.mock.timers.enable({ apis: ['setTimeout'] });
  west = 100;
  changed();
  await new Promise(setImmediate);
  assert(
    requests.every((signal) => signal.aborted),
    'old viewport downloads must not continue during the debounce',
  );
  const cancelled = requests.length;
  changed();
  t.mock.timers.tick(200);
  changed();
  t.mock.timers.tick(100);
  await new Promise(setImmediate);
  assert.equal(
    requests.length,
    cancelled,
    'movement within unchanged tile keys still postpones new downloads',
  );
  t.mock.timers.tick(150);
  await new Promise(setImmediate);
  assert(
    requests.length > cancelled,
    'the settled view must resume acquisition',
  );
  assert(requests.slice(cancelled).every((signal) => !signal.aborted));
});

test('a horizon view retains complete rectangular label coverage', () => {
  const camera = {
    viewRectangle: () => ({ west: -2, east: 2, south: -2, north: 2 }),
    pose: () => ({ height: 100000, lat: 0, fovy: Math.PI / 3 }),
  };
  const canvas = { clientWidth: 800, clientHeight: 800 };
  const expected = mapLabelViewport(camera, canvas, 14);
  const view = mapLabelViewport(camera, canvas, 14, {
    pickEllipsoid: (x, y) =>
      y === 0 ? null : fromDegrees((x - 400) / 200, (400 - y) / 200),
  });
  const keys = (value) =>
    value.tiles.map((tile) => `${tile.z}/${tile.x}/${tile.y}`).sort();
  assert.deepEqual(keys(view), keys(expected));
});

test('label acquisition covers both sides of the dateline within its tile budget', () => {
  const view = mapLabelViewport(
    {
      viewRectangle: () => ({ west: 179, east: -179, south: -1, north: 1 }),
      pose: () => ({ height: 10000, lat: 0, fovy: Math.PI / 3 }),
    },
    { clientWidth: 1200, clientHeight: 900 },
    14,
    {
      pickEllipsoid(x, y) {
        const lon = 179 + (2 * x) / 1200;
        return fromDegrees(lon > 180 ? lon - 360 : lon, 1 - (2 * y) / 900);
      },
    },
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

test('always-on attribution is inline and removed on teardown', async () => {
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
    assert.equal(row.options, undefined);
    owner.destroy();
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

test('old Off and labels-only preferences cannot disable road geometry or names', async () => {
  for (const saved of [
    { 'gev:tomtom-labels:v1': 'off' },
    { 'gev:map-labels:v1': 'labels' },
    { 'gev:map-labels:v1': 'off', 'gev:tomtom-labels:v1': 'hybrid' },
  ]) {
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
      storage: memoryStorage(saved),
      fetchImpl: async (url) => {
        return url === metadataUrl
          ? Response.json(metadata)
          : new Response(mapTile);
      },
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(row.value, 'hybrid');
      assert.ok(owner.getStats().candidates > 0);
      assert.ok(
        renderer.testing.sets().some((key) => {
          const record = renderer.testing.setRecord(key);
          return record.kind === 'lines' && record.items.size > 0;
        }),
      );
      assert.equal(renderer.globe.imagery.list().length, 0);
      assert.ok(renderer.credits.list().length > 0);
    } finally {
      owner.destroy();
      renderer.destroy();
    }
  }
});

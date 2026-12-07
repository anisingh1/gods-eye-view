import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIBRARY_AERIAL_Z,
  clearNoData,
  createLibraryTileLayer,
  libraryImagerySpec,
  minimumTerrainLevelFor,
} from './layers.js';
import { LIBRARY_ENTRIES } from './catalog.js';
import { libraryEntry } from '../testSupport/libraryEntries.mjs';
import { libraryTileUrl } from './manifest.js';
import { createLibrarySource } from './source.js';
import { layerOptions } from '../render/cesium/imagery.js';
import { fakeGlobePort } from '../testSupport/fakeGlobePort.mjs';
import { bindFakeDraw } from '../testSupport/fakeDrawPort.mjs';

/** A tiles entry without its border outline, so no network is touched. */
function entryWithoutOutline(id) {
  const entry = libraryEntry(id);
  const { outline: _outline, ...display } = entry.display;
  return { ...entry, display };
}

/** A viewer whose renderer has a globe port (shown) and a draw port. */
function globeViewer(t) {
  const viewer = {};
  const globe = fakeGlobePort();
  const { draw, unbind } = bindFakeDraw(viewer, { globe });
  t.after(unbind);
  return { viewer, globe, draw };
}

const source = { tileTemplate: (entry) => entry.source.url };
const xyz = (url, zOrder) => ({
  kind: 'xyz',
  url,
  ...(zOrder ? { zOrder } : {}),
});

test('Black Marble waits for preparation, labels both dated sources, and never reports attach time as an observation date', async (t) => {
  const { viewer, globe } = globeViewer(t);
  const entry = libraryEntry('nasa-black-marble');
  let status = { state: 'preparing', completedFiles: 10, totalFiles: 540 };
  const layer = createLibraryTileLayer(entry, {
    source: {
      tileTemplate: () => '/api/library/tile/nasa-black-marble/{z}/{x}/{y}',
      tileStatus: async () => status,
    },
  });
  t.after(() => layer.destroy());
  await layer.enable(viewer);
  assert.equal(globe.layers.length, 0);
  assert.equal(layer.getStats().count, 0);
  assert.match(layer.getStats().statusMessage, /10\/540/);
  await layer.disable();
  status = {
    state: 'complete',
    mapReady: true,
    dateRange: ['2026-11-12', '2026-12-06'],
    hdDateRange: ['2021-03-01', '2022-03-31'],
  };
  await layer.enable(viewer);
  assert.equal(globe.layers.length, 1);
  assert.equal(layer.getStats().lastUpdate, null);
  const labels = layer.getRowControls().legend.map((item) => item.label);
  assert.match(labels[0], /2026-11-12.*2026-12-06.*older/);
  assert.match(labels[1], /2021-03.*2022-03.*modelled 30 m/);
  await layer.disable();
  assert.equal(globe.layers.length, 0);
});

test('terrain relief uses proportional colour bands and regular metre ticks, not a layer-panel legend', async (t) => {
  const { viewer, globe } = globeViewer(t);
  const layer = createLibraryTileLayer(
    entryWithoutOutline('mapterhorn-terrain'),
    { source },
  );
  await layer.init(viewer);
  await layer.enable(viewer);
  const controls = layer.getRowControls();
  assert.equal(controls.legend, undefined);
  assert.equal(controls.mapLegend.kind, 'elevation');
  const { stops, ticks } = controls.mapLegend;
  assert.equal(controls.mapLegend.categorical, false);
  assert.equal(controls.mapLegend.units, 'm');
  const colorAt = (metres) =>
    stops.findLast((stop) => stop.at <= metres / 4000).color;
  for (const [metres, color] of [
    [0, '#fee1d6'],
    [249, '#fee1d6'],
    [250, '#ffbca3'],
    [499, '#ffbca3'],
    [500, '#f6936f'],
    [999, '#f6936f'],
    [1000, '#e46d40'],
    [1999, '#e46d40'],
    [2000, '#c24e1d'],
    [2999, '#c24e1d'],
    [3000, '#983709'],
    [4000, '#983709'],
  ])
    assert.equal(colorAt(metres), color, `colour at ${metres} m`);
  assert.deepEqual(ticks, [
    { label: '0', at: 0 },
    { label: '1000', at: 0.25 },
    { label: '2000', at: 0.5 },
    { label: '3000', at: 0.75 },
    { label: '4000+', at: 1 },
  ]);
  assert.equal(typeof globe.layers[0].spec.tileTransform, 'function');
  await layer.destroy();
  const entry = libraryEntry('mapterhorn-terrain');
  const outlined = createLibraryTileLayer(
    {
      ...entry,
      coverage: { ...entry.coverage, bbox: [1, 2, 3, 4] },
      display: { ...entry.display, outline: 'bbox' },
    },
    { source },
  );
  assert.deepEqual(
    outlined.getRowControls().legend.map((stop) => stop.label),
    ['Coverage outline'],
  );
  assert.deepEqual(outlined.getRowControls().mapLegend.stops, stops);
});

test('aerial imagery drapes above every other imagery layer', async (t) => {
  const { viewer, globe } = globeViewer(t);
  const base = globe.imagery.add(
    xyz('https://base.example.org/{z}/{x}/{y}.png'),
  );
  const photos = createLibraryTileLayer(entryWithoutOutline('test-aerial'), {
    source,
  });
  await photos.init(viewer);
  await photos.enable(viewer);
  const top = () => globe.layers.at(-1);
  assert.equal(globe.layers.length, 2);
  assert.notEqual(top(), base);
  const ign = top();
  assert.equal(ign.spec.zOrder, LIBRARY_AERIAL_Z);

  // A drape added later (weather, another library basemap) goes under it.
  const weather = globe.imagery.add(
    xyz('https://weather.example.org/{z}/{x}/{y}.png', 4),
  );
  assert.equal(top(), ign);
  assert.equal(globe.layers.indexOf(weather), 1);

  // IGN's dark blue "no imagery here" fill is cleared tile by tile, and its
  // tiles are requested only inside the France bbox.
  assert.equal(typeof ign.spec.tileTransform, 'function');
  assert.ok(Math.abs(ign.spec.rectangle.west - -5.5) < 1e-9);
  assert.equal(ign.spec.tiling, 'webMercator');

  // Off: the drape and its listener are gone.
  await photos.disable();
  assert.equal(ign.removed, true);
  assert.equal(ign.listenerCount('tileError'), 0);
  assert.equal(globe.layers.includes(ign), false);
});

test('the no-data fill clears as a colour-to-alpha threshold does', () => {
  const fill = [10, 59, 89];
  const pixels = new Uint8ClampedArray([
    ...fill,
    255,
    // Within 0.02 of each channel: JPEG noise along the fill's edge.
    12,
    57,
    91,
    255,
    // A real pixel.
    120,
    130,
    90,
    255,
  ]);
  clearNoData(pixels, [10 / 255, 59 / 255, 89 / 255, 1], 0.02);
  assert.deepEqual([pixels[3], pixels[7], pixels[11]], [0, 0, 255]);
});

test('a non-aerial tile layer keeps its place and its own colours', async (t) => {
  const { viewer, globe } = globeViewer(t);
  const topo = createLibraryTileLayer(entryWithoutOutline('test-topo'), {
    source,
  });
  await topo.init(viewer);
  await topo.enable(viewer);
  const drape = globe.layers[0];
  globe.imagery.add(xyz('https://weather.example.org/{z}/{x}/{y}.png'));
  assert.equal(globe.layers.indexOf(drape), 0);
  assert.equal(drape.spec.zOrder, undefined);
  assert.equal(drape.spec.tileTransform, undefined);
  await topo.destroy();
  assert.equal(drape.removed, true);
});

test('tile errors count toward unavailable, but a provider 4xx does not', async (t) => {
  const { viewer, globe } = globeViewer(t);
  const topo = createLibraryTileLayer(entryWithoutOutline('test-topo'), {
    source,
  });
  await topo.init(viewer);
  await topo.enable(viewer);
  const [drape] = globe.layers;
  assert.equal(topo.getStats().countLabel, 'DRAPED');
  for (let i = 0; i < 30; i++)
    drape.fail({ tile: { x: i, y: 0, level: 3 }, status: 404 });
  assert.equal(topo.getStats().error, null);
  for (let i = 0; i < 24; i++)
    drape.fail({ tile: { x: i, y: 0, level: 3 }, status: 503 });
  assert.equal(topo.getStats().error, 'tiles unavailable');
  await topo.destroy();
});

test('with no globe shown there is nowhere to drape', async (t) => {
  const { viewer, globe } = globeViewer(t);
  globe.setGlobeVisible(false);
  const topo = createLibraryTileLayer(entryWithoutOutline('test-topo'), {
    source,
  });
  await topo.init(viewer);
  await topo.enable(viewer);
  assert.equal(globe.layers.length, 0);
  assert.equal(topo.getStats().status, 'idle');
  await topo.destroy();
});

test('a bbox outline draws on the ground with the drape, and goes with it', async (t) => {
  const { viewer, draw } = globeViewer(t);
  const entry = libraryEntry('test-topo');
  const outlined = {
    ...entry,
    coverage: { ...entry.coverage, bbox: [1, 2, 3, 4] },
    display: { ...entry.display, outline: 'bbox' },
  };
  const layer = createLibraryTileLayer(outlined, { source });
  await layer.init(viewer);
  await layer.enable(viewer);
  await new Promise((resolve) => setImmediate(resolve));
  const set = draw.find('lib-test-topo:outline');
  assert.ok(set, 'an outline set is drawn');
  const [ring] = [...set.items.values()];
  assert.equal(ring.mode, 'draped');
  assert.equal(ring.positions.length, 5);
  assert.equal(layer.getDiagnostics().outlineRings, 1);
  await layer.disable();
  assert.equal(set.disposed, true);
  assert.equal(layer.getDiagnostics().outlineRings, 0);
});

test('every shipped aerial photo entry is clipped to its coverage', () => {
  const aerial = LIBRARY_ENTRIES.filter((entry) => entry.display.aerial);
  assert.equal(aerial.length, 0, 'regional aerial imagery entries are retired');
  for (const entry of aerial) {
    // Kept on top, an unclipped drape would cover the whole globe with the
    // provider's out-of-area fill.
    assert.equal(entry.source.bounded, true, entry.id);
    assert.ok(entry.imagery?.resolution, `${entry.id} names its resolution`);
  }
});

test('bbox and TMS templates become the URLs Cesium and the proxy request', () => {
  const source = createLibrarySource({
    entries: [],
    base: '/api/library',
    storage: null,
  });
  const wms = {
    id: 'example-wms',
    source: {
      fetch: 'browser-direct',
      url: 'https://w.example.org/wms?bbox={bbox-epsg-3857}&width=256',
    },
  };
  assert.equal(
    source.tileTemplate(wms),
    'https://w.example.org/wms?bbox={westProjected},{southProjected},{eastProjected},{northProjected}&width=256',
  );
  assert.equal(
    source.tileTemplate({
      ...wms,
      source: { ...wms.source, fetch: 'proxied' },
    }),
    '/api/library/tile/example-wms/{z}/{x}/{y}',
  );
  // The proxy fills the same tile's bounds in EPSG:3857 metres.
  assert.equal(
    libraryTileUrl(wms.source.url, 1, 1, 0),
    'https://w.example.org/wms?bbox=0.000,0.000,20037508.343,20037508.343&width=256',
  );
  assert.equal(
    libraryTileUrl('https://t.example.org/{z}/{x}/{reverseY}.png', 3, 2, 1),
    'https://t.example.org/3/2/6.png',
  );
});

test('an entry too dense to draw zoomed out is hidden below its scale', async (t) => {
  const cadastre = entryWithoutOutline('test-dense-tiles');
  assert.equal(cadastre.source.minZoom, 14);
  assert.equal(minimumTerrainLevelFor(cadastre), 13);
  // Small coverage, or a low minimum zoom, draws at every scale.
  assert.equal(
    minimumTerrainLevelFor(libraryEntry('test-local-aerial')),
    undefined,
  );
  assert.equal(minimumTerrainLevelFor(libraryEntry('test-aerial')), undefined);

  // It keeps its minimum level and is hidden where the view is coarser, as
  // Cesium's own layer was (minimumTerrainLevel z13 on the geographic globe).
  const { viewer, globe } = globeViewer(t);
  const layer = createLibraryTileLayer(cadastre, { source });
  await layer.init(viewer);
  await layer.enable(viewer);
  const [imagery] = globe.layers;
  assert.equal(imagery.spec.minLevel, 14);
  assert.equal(imagery.spec.hiddenBelowMinLevel, true);
  assert.equal(imagery.spec.admit, undefined);
  assert.deepEqual(layerOptions(imagery.spec), { minimumTerrainLevel: 13 });
  // An entry that is not dense keeps its minimum level.
  const lee = libraryEntry('test-local-aerial');
  const spec = libraryImagerySpec(lee, lee.source.url);
  assert.equal(spec.minLevel, lee.source.minZoom ?? 0);
  assert.equal(spec.hiddenBelowMinLevel, undefined);
  assert.equal(layerOptions(spec), undefined);
  await layer.disable();
  assert.equal(globe.layers.length, 0);
});

import { DisplayBindings } from './ui/displayBindings.js';
import { LocationNavigation } from './ui/locationNavigation.js';
import { VisualSettings } from './ui/visualSettings.js';
import { readFileSync } from 'node:fs';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShareLinkManager, decodeShareCreatedAtMs } from './sharelink.js';
import { createDefaultLayerState } from './data/layerState.js';
import { parseSharePath } from './share/shareLinkPath.js';
import { decodeShareView } from './share/viewCodec.js';
import { WireWriter, crc8, encodeBase64Url } from './share/wire.js';
import { bindFakeCesiumCamera } from './testSupport/fakeCameraPort.mjs';

/** The decoded view of a copied `/share/<code>` link. */
const sharedState = (href) =>
  decodeShareView(parseSharePath(new URL(href).pathname).code).state;

function assertClaimsBefore(block, mutation, label) {
  const claimIndex = block.search(/claimRestoreLane(?:\?\.)?\('visual'\)/);
  const mutationIndex = block.indexOf(mutation);
  assert.ok(claimIndex >= 0, `${label} must claim the visual restore lane`);
  assert.ok(mutationIndex >= 0, `${label} mutation marker is missing`);
  assert.ok(claimIndex < mutationIndex, `${label} must claim before mutation`);
}

function makeManager(hash = '') {
  globalThis.window = { location: { hash, href: `http://localhost/${hash}` } };
  globalThis.history = {
    replaceState(_state, _title, next) {
      window.location.hash = new URL(next, window.location.href).hash;
    },
  };
  const viewer = {
    camera: {
      changed: { addEventListener() {} },
      positionCartographic: { latitude: 0, longitude: 0, height: 1000 },
      heading: 0,
      pitch: -Math.PI / 2,
      roll: 0,
    },
  };
  return new ShareLinkManager(bindFakeCesiumCamera(viewer));
}

function installClipboard(writeText) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText } },
  });
}

test('unknown-only v2 layer tokens are invalid, while historical l fields stay inert', () => {
  const invalid = makeManager(
    '#v=2&lat=10&lon=20&l=unknown',
  ).parseInitialHash();
  assert.equal(invalid.layerState, null);
  assert.equal(invalid.layerStateInvalid, true);
  for (const hash of ['#lat=10&lon=20&l=z', '#v=1&lat=10&lon=20&l=z']) {
    const legacy = makeManager(hash).parseInitialHash();
    assert.equal(legacy.layerState, null);
    assert.equal(legacy.layerStateInvalid, false);
  }
});

test('malformed v2 layer lists mark the whole incoming share payload invalid', () => {
  for (const layers of ['.j', 'j.', 'j..w', 'j.j']) {
    const parsed = makeManager(
      `#v=2&lat=10&lon=20&l=${layers}`,
    ).parseInitialHash();
    assert.equal(parsed.layerState, null, `l=${layers}`);
    assert.equal(parsed.layerStateInvalid, true, `l=${layers}`);
  }
  for (const layers of ['l=j&l=j', 'l=j&l=unknown', 'l=&l=j']) {
    const parsed = makeManager(
      `#v=2&lat=10&lon=20&${layers}`,
    ).parseInitialHash();
    assert.equal(parsed.layerState, null, layers);
    assert.equal(parsed.layerStateInvalid, true, layers);
  }
});

test('Nepal locator token is valid in v2 share links', () => {
  const parsed = makeManager('#v=2&lat=10&lon=20&l=z').parseInitialHash();
  assert.deepEqual(parsed.layerState.enabledLayerIds, ['bhote-koshi-locator']);
  assert.equal(parsed.layerStateInvalid, false);
});

test('generated links are v2 and include deterministic retained layers, options and panels', () => {
  const manager = makeManager();
  const layers = createDefaultLayerState();
  layers.enabledLayerIds = ['local-firms', 'radio', 'transit'];
  layers.options['local-firms'] = { minFrp: 50, confidence: 'all' };
  layers.options.radio = { filter: 'news', volume: 0.45 };
  manager.setLayerStateProvider(() => layers);
  manager.setPanelStateProvider(() => ({
    specs: [
      { id: 'control-panel', collapsed: false, pinned: true },
      { id: 'radio-panel', collapsed: true },
    ],
  }));
  manager._updateHash();
  const params = new URLSearchParams(window.location.hash.slice(1));
  assert.equal(params.get('v'), '2');
  assert.equal(params.get('l'), 'w.r.j');
  assert.equal(params.get('lo'), 'w.f.50_r.f.n_r.v.45_k.o.n');
  assert.equal(params.get('ui'), 'c.c.0_c.p.1_r.c.1');
  manager.destroy();
});

test('explicit empty layers and panel state are v2-only; retired settings stay inert', () => {
  const parsed = makeManager(
    '#v=2&lat=10&lon=20&style=flir&l=&sp=s.82_b.37_p.260&ui=c.c.0_c.p.1_d.c.1_d.p.1',
  ).parseInitialHash();
  assert.deepEqual(parsed.layerState.enabledLayerIds, []);
  assert.equal(Object.hasOwn(parsed, 'styleParams'), false);
  assert.equal(parsed.style, 'normal');
  assert.deepEqual(parsed.panelState, {
    specs: [
      { id: 'control-panel', collapsed: false, pinned: true },
      { id: 'data-panel', collapsed: true, pinned: null },
    ],
  });
  const legacy = makeManager(
    '#v=1&lat=10&lon=20&style=flir&l=&sp=s.82&ui=c.c.0',
  ).parseInitialHash();
  assert.equal(legacy.layerState, null);
  assert.equal(Object.hasOwn(legacy, 'styleParams'), false);
  assert.equal(legacy.panelState, null);
});

test('opening an old entity-follow code refuses it without reserving restoration', () => {
  const writer = new WireWriter();
  writer.bytes.push(1);
  writer.bytesField(13, new WireWriter().uintField(1, 0xa1b2c3).finish());
  const bytes = writer.finish();
  const manager = new ShareLinkManager(
    bindFakeCesiumCamera({
      camera: { changed: { addEventListener: () => () => {} } },
    }),
    { initialShareCode: encodeBase64Url([...bytes, crc8(bytes)]) },
  );
  assert.equal(manager.parseInitialHash(), null);
  assert.equal(manager.rejectedShareCode, 'unsupported-view-kind');
  assert.equal(manager._initialRestorePending, false);
  manager.destroy();
});

// The panel chrome shares every rail panel, so the link registry must know
// each one: a collapsed Recent Imagery panel used to restore expanded because
// the encoder had no token for it.
test('a collapsed Recent Imagery panel survives the share-link round trip beside older panels', () => {
  const manager = makeManager();
  manager.setPanelStateProvider(() => ({
    specs: [
      { id: 'radio-panel', collapsed: false },
      { id: 'recent-imagery-panel', collapsed: true },
      { id: 'global-context-panel', collapsed: true },
    ],
  }));
  manager._updateHash();
  const params = new URLSearchParams(window.location.hash.slice(1));
  assert.equal(params.get('ui'), 'i.c.1_r.c.0_g.c.1');
  const restored = makeManager(
    '#v=2&lat=10&lon=20&ui=' + params.get('ui'),
  ).parseInitialHash();
  assert.deepEqual(restored.panelState, {
    specs: [
      { id: 'recent-imagery-panel', collapsed: true, pinned: null },
      { id: 'radio-panel', collapsed: false, pinned: null },
      { id: 'global-context-panel', collapsed: true, pinned: null },
    ],
  });
  const older = makeManager(
    '#v=2&lat=10&lon=20&ui=r.c.1_g.c.0',
  ).parseInitialHash();
  assert.deepEqual(older.panelState, {
    specs: [
      { id: 'radio-panel', collapsed: true, pinned: null },
      { id: 'global-context-panel', collapsed: false, pinned: null },
    ],
  });
  manager.destroy();
});

test('a collapsed Street Level panel survives the share-link round trip', () => {
  const manager = makeManager();
  manager.setPanelStateProvider(() => ({
    specs: [
      { id: 'radio-panel', collapsed: false },
      { id: 'street-level-panel', collapsed: true },
    ],
  }));
  manager._updateHash();
  const params = new URLSearchParams(window.location.hash.slice(1));
  assert.equal(params.get('ui'), 't.c.1_r.c.0');
  const restored = makeManager(
    '#v=2&lat=10&lon=20&ui=' + params.get('ui'),
  ).parseInitialHash();
  assert.deepEqual(restored.panelState, {
    specs: [
      { id: 'street-level-panel', collapsed: true, pinned: null },
      { id: 'radio-panel', collapsed: false, pinned: null },
    ],
  });
  manager.destroy();
});

test('camera-only, partial, and malformed panel shares remain valid incoming state', () => {
  const cameraOnly = makeManager('#lat=10&lon=20').parseInitialHash();
  assert.ok(cameraOnly);
  assert.equal(cameraOnly.panelState, null);

  const partial = makeManager('#v=2&lat=10&lon=20&ui=d.c.0').parseInitialHash();
  assert.deepEqual(partial.panelState, {
    specs: [{ id: 'data-panel', collapsed: false, pinned: null }],
  });

  for (const hash of [
    '#v=2&lat=10&lon=20&ui=',
    '#v=2&lat=10&lon=20&ui=unknown.c.1',
    '#v=2&lat=10&lon=20&ui=d.c.maybe',
  ]) {
    const malformed = makeManager(hash).parseInitialHash();
    assert.ok(malformed);
    assert.equal(malformed.panelState, null);
  }
});

// Both `bing-road` and the `k` panel token belonged to the retired left Map
// Stack panel. Nothing is owed to a link that carried them — no build with
// either one ever shipped publicly — so the parser no longer knows them, and
// each takes the ordinary unknown path: an unrecognized panel token is skipped,
// and an unrecognized stack id lands on the controller's photoreal fallback.
// The camera half of such a
// link must still restore.
test('a retired-vocabulary link degrades to the unknown paths instead of failing', () => {
  const parsed = makeManager(
    '#v=2&lat=10&lon=20&map=bing-road&ui=k.c.0',
  ).parseInitialHash();
  assert.equal(parsed.lat, 10);
  assert.equal(parsed.lon, 20);
  assert.equal(parsed.panelState, null);
});

test('non-finite camera coordinates fail closed without reserving restoration', () => {
  for (const hash of [
    '#lat=Infinity&lon=20',
    '#lat=10&lon=-Infinity',
    '#lat=1e309&lon=20',
    '#v=2&lat=%2BInfinity&lon=20',
  ]) {
    const manager = makeManager(hash);
    assert.equal(manager.parseInitialHash(), null, hash);
    assert.equal(manager._initialRestorePending, false, hash);
  }

  assert.ok(makeManager('#lat=10&lon=20').parseInitialHash());
  assert.ok(makeManager('#v=2&lat=-10.5&lon=20.25').parseInitialHash());
});

test('incoming state suppresses premature hash replacement until restoration', () => {
  const manager = makeManager('#v=2&lat=10&lon=20&l=e&dm=DENSE');
  manager.parseInitialHash();
  manager._updateHash();
  assert.equal(window.location.hash, '#v=2&lat=10&lon=20&l=e&dm=DENSE');
});

test('copy timestamp parsing is strict and rejects malformed or future values', () => {
  const nowMs = 2_000_000;
  assert.equal(
    decodeShareCreatedAtMs(new URLSearchParams('at=1999'), { nowMs }),
    1_999_000,
  );
  for (const raw of ['', '0', '-1', '1.5', 'abc', '001', '9007199254740992']) {
    assert.equal(
      decodeShareCreatedAtMs(
        new URLSearchParams(`at=${encodeURIComponent(raw)}`),
        { nowMs },
      ),
      null,
      raw,
    );
  }
  assert.equal(
    decodeShareCreatedAtMs(new URLSearchParams('at=2001'), { nowMs }),
    null,
  );
});

test('copy adds a fresh ephemeral timestamp without aging the live URL', async () => {
  const copied = [];
  installClipboard(async (url) => {
    copied.push(url);
  });
  const manager = makeManager();
  manager._updateHash();
  const liveHash = window.location.hash;

  assert.equal(await manager.copyLink({ nowMs: 2_000_000 }), true);
  assert.equal(await manager.copyLink({ nowMs: 2_002_000 }), true);
  assert.equal(sharedState(copied[0]).sharedAtMs, 2_000_000);
  assert.equal(sharedState(copied[1]).sharedAtMs, 2_002_000);
  assert.equal(window.location.hash, liveHash);
  assert.equal(
    new URLSearchParams(window.location.hash.slice(1)).has('at'),
    false,
  );
});

test('copy snapshots current state while incoming hash writes are still suppressed', async () => {
  let copied = null;
  installClipboard(async (url) => {
    copied = url;
  });
  const manager = makeManager('#v=2&lat=10&lon=20&l=e&at=100');
  manager.parseInitialHash();
  assert.equal(manager._initialRestorePending, true);
  assert.equal(await manager.copyLink({ nowMs: 3_000_000 }), true);
  assert.equal(sharedState(copied).sharedAtMs, 3_000_000);
  assert.equal(window.location.hash, '#v=2&lat=10&lon=20&l=e&at=100');
});

test('clipboard rejection leaves both live URL and restore suppression untouched', async () => {
  installClipboard(async () => {
    throw new Error('denied');
  });
  const manager = makeManager('#v=2&lat=10&lon=20&l=j');
  manager.parseInitialHash();
  assert.equal(await manager.copyLink({ nowMs: 4_000_000 }), false);
  assert.equal(window.location.hash, '#v=2&lat=10&lon=20&l=j');
  assert.equal(manager._initialRestorePending, true);
});

test('legacy Panoptic and Sparse hashes migrate to canonical profiles', () => {
  const panoptic = makeManager(
    '#lat=10&lon=20&dm=PANOPTIC&dd=0',
  ).parseInitialHash();
  assert.equal(panoptic.detectionMode, 'DENSE');
  assert.equal(panoptic.detectionDensity, 75);
  const sparse = makeManager(
    '#lat=10&lon=20&dm=SPARSE&dd=100',
  ).parseInitialHash();
  assert.equal(sparse.detectionMode, 'SPARSE');
  assert.equal(sparse.detectionDensity, 25);
});

test('allocation strategy defaults to Elastic and round-trips Weighted', () => {
  assert.equal(
    makeManager('#lat=10&lon=20').parseInitialHash().detectionAllocation,
    'ELASTIC',
  );
  assert.equal(
    makeManager('#lat=10&lon=20&da=weighted').parseInitialHash()
      .detectionAllocation,
    'WEIGHTED',
  );

  const manager = makeManager();
  manager.onDisplayChange({ detectionAllocation: 'WEIGHTED' });
  clearTimeout(manager._debounceTimer);
  manager._updateHash();
  assert.equal(
    new URLSearchParams(window.location.hash.slice(1)).get('da'),
    'weighted',
  );
});

test('keyhole fade controls default and round-trip as normalized percentages', () => {
  const defaults = makeManager('#lat=10&lon=20').parseInitialHash();
  assert.equal(defaults.detectionFadePct, 16);
  assert.equal(defaults.detectionOutsideOpacityPct, 5);

  const restored = makeManager('#lat=10&lon=20&kf=28&ko=35').parseInitialHash();
  assert.equal(restored.detectionFadePct, 28);
  assert.equal(restored.detectionOutsideOpacityPct, 35);

  const manager = makeManager();
  manager.onDisplayChange({
    detectionFadePct: 22,
    detectionOutsideOpacityPct: 30,
  });
  clearTimeout(manager._debounceTimer);
  manager._updateHash();
  const params = new URLSearchParams(window.location.hash.slice(1));
  assert.equal(params.get('kf'), '22');
  assert.equal(params.get('ko'), '30');
});

test('share-link restore forces a final stationary render for Google 3D Tiles', () => {
  const calls = { flyTo: null, setView: null, renders: 0 };
  const viewer = {
    camera: {
      changed: { addEventListener() {} },
      positionCartographic: { latitude: 0, longitude: 0, height: 1000 },
      heading: 0,
      pitch: -Math.PI / 2,
      roll: 0,
      flyTo(options) {
        calls.flyTo = options;
      },
      setView(options) {
        calls.setView = options;
      },
    },
    scene: {
      requestRender() {
        calls.renders += 1;
      },
    },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(viewer));
  manager.applyState({
    lat: 40.7669,
    lon: -73.9909,
    alt: 396,
    heading: 206,
    pitch: -22,
    roll: 0,
  });

  assert.ok(calls.flyTo, 'restore must start a camera flight');
  assert.equal(typeof calls.flyTo.complete, 'function');
  const rendersInFlight = calls.renders;
  calls.flyTo.complete();
  assert.deepEqual(calls.setView, {
    destination: calls.flyTo.destination,
    orientation: calls.flyTo.orientation,
  });
  assert.equal(calls.renders, rendersInFlight + 1, 'one render at rest');
});

test('newer navigation suppresses delayed share camera while non-camera state still restores', async () => {
  let flights = 0;
  let restored = null;
  const viewer = {
    camera: {
      changed: { addEventListener: () => () => {} },
      flyTo() {
        flights += 1;
      },
    },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(viewer), {
    onRestore: (state) => {
      restored = state;
    },
    isNavigationCurrent: () => false,
  });
  const applied = await manager.applyState(
    {
      lat: 40,
      lon: -74,
      alt: 500,
      heading: 0,
      pitch: -30,
      roll: 0,
      detectionMode: 'DENSE',
      panelState: { specs: [] },
    },
    { navigationToken: 4 },
  );
  assert.equal(applied.succeeded, true);
  assert.equal(flights, 0);
  assert.equal(restored.detectionMode, 'DENSE');
});

test('newer visual, map, and individual panel actions suppress only their owned restore lanes', async () => {
  let restored = null;
  const manager = makeManager(
    '#v=2&lat=40&lon=-74&dm=DENSE&dd=75&map=osm&ui=c.c.0_d.c.0',
  );
  manager._onRestore = (state) => {
    restored = state;
  };
  manager._isNavigationCurrent = () => false;
  const state = manager.parseInitialHash();

  manager.claimRestoreLane('visual');
  manager.claimRestoreLane('map');
  manager.claimRestoreLane('panel', 'control-panel');
  const result = await manager.applyState(state, { navigationToken: 1 });

  assert.equal(restored.detectionMode, undefined);
  assert.equal(restored.detectionDensity, undefined);
  assert.equal(restored.mapStack, undefined);
  assert.deepEqual(restored.panelState, {
    specs: [{ id: 'data-panel', collapsed: false, pinned: null }],
  });
  assert.equal(result.visual, 'superseded');
  assert.equal(result.map, 'superseded');
  assert.equal(result.panels, 'applied');
  assert.equal(manager._initialRestorePending, true);
  manager.completeInitialRestore();
  assert.equal(manager._initialRestorePending, false);
});

test('every retained detection UI gesture claims restore authority before mutation', () => {
  const initUi = DisplayBindings.prototype._initUI.toString();
  assert.match(
    initUi,
    /const visual =\s*\(action\) =>\s*\(\.\.\.args\) =>\s*\{\s*this\.readState\(\)\.shareLinkManager\?\.claimRestoreLane\('visual'\);\s*action\(\.\.\.args\);/,
  );
  const cycle = initUi.indexOf('const cycleDetection = visual(');
  assert.ok(cycle >= 0);
  assert.ok(
    initUi
      .slice(cycle, initUi.indexOf('});', cycle))
      .includes('this.services.cycleDetectionMode()'),
  );
  const shortcuts = initUi.slice(
    initUi.indexOf('bindApplicationShortcuts('),
    initUi.indexOf('const token = store.connect('),
  );
  const actions = initUi.slice(initUi.indexOf('const token = store.connect('));
  for (const block of [shortcuts, actions])
    assert.match(block, /\bcycleDetection,/);
  for (const name of [
    'setDensity',
    'setAllocation',
    'setFade',
    'setOutsideOpacity',
    'resetVisual',
  ])
    assert.match(initUi, new RegExp('\\b' + name + ': visual\\('), name);
});

test('the detection facade claims restore authority before mutation', () => {
  assertClaimsBefore(
    VisualSettings.prototype.setDetection.toString(),
    'this._setDetectionAllocation(',
    'setDetection',
  );
});

test('the detection facade rejects complete invalid requests before authority or mutation', () => {
  const block = VisualSettings.prototype.setDetection.toString();
  const claim = block.search(/claimRestoreLane(?:\?\.)?\('visual'\)/);
  assert.ok(claim >= 0);
  for (const validation of [
    'enabled !== undefined',
    'Unknown detection mode',
    'Invalid density',
    'conflicts with density',
    'Unknown allocation strategy',
    'Invalid fade distance',
    'Invalid outside opacity',
  ]) {
    const index = block.indexOf(validation);
    assert.ok(index >= 0, validation);
    assert.ok(index < claim, validation + ' must precede the claim');
  }
});

test('share apply completion waits for both callback work and camera settlement', async () => {
  let flight = null;
  let releaseRestore;
  const restoreGate = new Promise((resolve) => {
    releaseRestore = resolve;
  });
  const viewer = {
    camera: {
      changed: { addEventListener: () => () => {} },
      flyTo(options) {
        flight = options;
      },
      setView() {},
    },
    scene: { requestRender() {} },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(viewer), {
    onRestore: () => restoreGate,
  });
  let settled = false;
  const applying = manager
    .applyState({
      lat: 40,
      lon: -74,
      alt: 500,
      heading: 0,
      pitch: -30,
      roll: 0,
    })
    .then((result) => {
      settled = true;
      return result;
    });

  await Promise.resolve();
  assert.equal(settled, false);
  releaseRestore();
  await Promise.resolve();
  assert.equal(settled, false);
  flight.complete();
  const result = await applying;
  assert.equal(result.camera, 'applied');
  assert.equal(settled, true);
});

test('a later navigation prevents share completion from resetting the final pose', () => {
  let generation = 3;
  let flight = null;
  let setViews = 0;
  const viewer = {
    camera: {
      changed: { addEventListener: () => () => {} },
      flyTo(options) {
        flight = options;
      },
      setView() {
        setViews += 1;
      },
    },
    scene: { requestRender() {} },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(viewer), {
    isNavigationCurrent: (token) => token === generation,
  });
  manager.applyState(
    {
      lat: 40,
      lon: -74,
      alt: 500,
      heading: 0,
      pitch: -30,
      roll: 0,
    },
    { navigationToken: 3 },
  );
  generation = 4;
  flight.complete();
  assert.equal(setViews, 0);
});

test('destroy cancels only a still-owned share flight and ignores delayed completion', () => {
  let generation = 7;
  let flight = null;
  let cancellations = 0;
  let setViews = 0;
  const viewer = {
    camera: {
      changed: { addEventListener: () => () => {} },
      flyTo(options) {
        flight = options;
      },
      setView() {
        setViews += 1;
      },
    },
    scene: { requestRender() {} },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(viewer), {
    isNavigationCurrent: (token) => token === generation,
    cancelOwnedNavigation: () => {
      cancellations += 1;
      flight?.cancel?.();
    },
  });
  manager.applyState(
    {
      lat: 40,
      lon: -74,
      alt: 500,
      heading: 0,
      pitch: -30,
      roll: 0,
    },
    { navigationToken: 7 },
  );
  manager.destroy();
  flight.complete();
  assert.equal(cancellations, 1);
  assert.equal(setViews, 0);

  const newerManager = new ShareLinkManager(bindFakeCesiumCamera(viewer), {
    isNavigationCurrent: (token) => token === generation,
    cancelOwnedNavigation: () => {
      cancellations += 1;
    },
  });
  newerManager.applyState(
    {
      lat: 40,
      lon: -74,
      alt: 500,
      heading: 0,
      pitch: -30,
      roll: 0,
    },
    { navigationToken: 7 },
  );
  generation = 8;
  newerManager.destroy();
  assert.equal(cancellations, 1, 'newer navigation must not be cancelled');
});

test('visual input listeners are revoked before asynchronous UI teardown', () => {
  const source = readFileSync(
    new URL('./ui/applicationShell.js', import.meta.url),
    'utf8',
  );
  const disposal = source.slice(source.indexOf('  async dispose() {'));
  const firstAwait = disposal.indexOf('await ');
  const synchronous = firstAwait < 0 ? disposal : disposal.slice(0, firstAwait);
  for (const marker of [
    'this._displayBindings.destroy()',
    'this._visualSettings.stop()',
    'this._mapSourceControls?.destroy()',
    'this._releaseGlobeActions()',
    'this._locationNavigation.destroy()',
  ])
    assert.ok(synchronous.includes(marker), marker);
  assert.match(
    LocationNavigation.prototype.destroy.toString(),
    /this\._locationControls\?\.destroy\(\)/,
  );
  assert.match(
    LocationNavigation.prototype.destroy.toString(),
    /this\._locationLookup\?\.destroy\(\)/,
  );
  assert.match(
    DisplayBindings.prototype.destroy.toString(),
    /this\._detachDisplayControls\?\.\(\)/,
  );
  assert.match(
    DisplayBindings.prototype.destroy.toString(),
    /this\._applicationShortcuts\?\.destroy\(\)/,
  );
  assert.match(
    VisualSettings.prototype.stop.toString(),
    /this\._lifetime\.destroy\(\)/,
  );
});

test('share restore ignores inherited and retired styles while retaining detection', () => {
  for (const style of [
    'constructor',
    '__proto__',
    'toString',
    'hasOwnProperty',
    'unknown',
    'thermal',
  ]) {
    const restored = makeManager(
      '#lat=10&lon=20&style=' + style + '&dm=DENSE&dd=75',
    ).parseInitialHash();
    assert.equal(restored.style, 'normal');
    assert.equal(restored.detectionMode, 'DENSE');
    assert.equal(restored.detectionDensity, 75);
  }
});

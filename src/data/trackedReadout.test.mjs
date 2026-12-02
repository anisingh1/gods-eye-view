import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  _setTrackedOverlayHostForTest,
  cachedTrackedDisplayPosition,
  cachedTrackedVisualPosition,
  createTrackedOverlayEntry,
  destroyTrackedReadout,
  getActiveTrackedReadoutId,
  initTrackedReadout,
  refreshTrackedReadout,
  trackedLabelModelFromText,
} from './trackedReadout.js';
import { entityRecord, readEntityRecord, withEntityRecord } from './entityRecords.js';
import { entityFollowTarget } from './followed.js';
import { bindRenderer } from '../render/rendererOf.js';
import { _resetSelectionForTest, claimSelection, releaseSelection } from './clickSelect.js';

function makeCesiumEvent() {
  const listeners = new Set();
  return {
    addEventListener(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    raise() { for (const callback of [...listeners]) callback(); },
    get size() { return listeners.size; },
  };
}

/**
 * A viewer whose camera port follows `entity` (null: nothing), with
 * `follow(next)` to change it and announce the change on `changed`.
 */
function followingViewer(entity, changed) {
  const camera = {
    followed: null,
    on: (event, callback) =>
      event === 'followChanged' ? changed.addEventListener(callback) : () => {},
  };
  const viewer = {};
  bindRenderer(viewer, { camera });
  const follow = (next) => {
    camera.followed = next ? entityFollowTarget(next, {}) : null;
  };
  follow(entity);
  return {
    viewer,
    follow(next) {
      follow(next);
      changed.raise();
    },
  };
}

function makeHostRecorder() {
  const calls = [];
  return {
    calls,
    host: {
      setEntries(sourceId, entries, options) { calls.push({ op: 'set', sourceId, entries, options }); },
      setVisible(sourceId, visible) { calls.push({ op: 'visible', sourceId, visible }); },
      clearSource(sourceId) { calls.push({ op: 'clear', sourceId }); },
    },
  };
}

test('tracked label text becomes an explicit title/details/accent model', () => {
  assert.deepEqual(
    trackedLabelModelFromText('BUS 123 · ROUTE 5 · 24 km/h', '#39d0ff'),
    { title: 'BUS 123', details: ['ROUTE 5 · 24 km/h'], accent: '#39d0ff' },
  );
  assert.deepEqual(
    trackedLabelModelFromText('TRAIN 123\nLINE C · LOCAL\nEASTBOUND', '#ffd166'),
    {
      title: 'TRAIN 123',
      details: ['LINE C · LOCAL', 'EASTBOUND'],
      accent: '#ffd166',
    },
  );
});

test('tracked position source reads only the record\'s displayPosition and never entity.position', () => {
  const cached = { x: 1, y: 2, z: 3 };
  let propertyReads = 0;
  const entity = withEntityRecord({ position: {
      getValue() { propertyReads += 1; throw new Error('fresh position read is forbidden'); },
    } }, { displayPosition: () => cached });
  assert.equal(cachedTrackedDisplayPosition(entity), cached);
  assert.equal(propertyReads, 0);
  assert.equal(cachedTrackedDisplayPosition({ position: entity.position }), null);
  assert.equal(propertyReads, 0);
});

test('the tracked card anchors to the visual position without repurposing the display accessor', () => {
  // Terrain clamping must not move the cached position the camera follows.
  const display = { x: 1, y: 2, z: 3 };
  const visual = { x: 1, y: 2, z: 103 };
  let displayReads = 0;
  const entity = withEntityRecord({}, { trackedId: 'transit:bus77', displayPosition: () => { displayReads += 1; return display; }, visualPosition: () => visual, labelModel: { title: 'BUS 77', details: ['MOVING'], accent: '#6be8ff' } });
  assert.equal(cachedTrackedVisualPosition(entity), visual);
  assert.equal(displayReads, 0, 'the visual accessor short-circuits the display read');
  assert.equal(cachedTrackedDisplayPosition(entity), display,
    'the display accessor is untouched and still reports the dead-reckoned position');
  assert.equal(createTrackedOverlayEntry(entity).position(), visual,
    'the published tracked entry anchors to the visual position');

  // Layers with no 3D visual, and any layer before its model is ready, are
  // unchanged: the accessor falls back to the display position.
  const spriteOnly = withEntityRecord({}, { displayPosition: () => display });
  assert.equal(cachedTrackedVisualPosition(spriteOnly), display);
  assert.equal(cachedTrackedVisualPosition(withEntityRecord({}, { displayPosition: () => display, visualPosition: () => null })), display,
    'a null visual position falls back rather than blanking the card');
  assert.equal(
    cachedTrackedVisualPosition(withEntityRecord({}, { displayPosition: () => display, visualPosition: () => { throw new Error('model gone'); } })),
    display,
    'a throwing visual accessor falls back instead of dropping the card',
  );
  assert.equal(cachedTrackedVisualPosition(null), null);
});

test('tracked entry factory pins the production protected-lane policy', () => {
  const display = { x: 4, y: 5, z: 6 };
  const entry = createTrackedOverlayEntry(withEntityRecord({}, { trackedId: 'rail:123', displayPosition: () => display, labelModel: { title: 'TRAIN 123', details: ['LINE C'], accent: '#ffd84d' } }));
  assert.equal(entry.id, 'rail:123');
  assert.equal(entry.position(), display);
  assert.equal(entry.protected, true);
  assert.equal(entry.paintLane, 'tracked');
  assert.equal(entry.collisionGroup, 'ambient-card');
  assert.equal(entry.edgeFade, 'keyhole');
});

test('selected annotation readout carries tactical animation and fixed badge clearance', () => {
  const entry = createTrackedOverlayEntry(withEntityRecord({ id: 'annotation:42' }, { displayPosition: () => ({ x: 1, y: 2, z: 3 }), labelModel: {
      title: 'LANDMARK', details: ['MAP ANNOTATION'], accent: '#ff6474',
      cardStyle: 'tactical', selected: true, leaderStyle: 'elbow',
      leaderAnimationMs: 440, leaderAnimationStartedAt: 100, leaderDrawRatio: 0.68,
      anchorRadiusPx: 30, anchorRadiusScale: null,
    } }));
  assert.equal(entry.cardStyle, 'tactical');
  assert.equal(entry.selected, true);
  assert.equal(entry.leaderStyle, 'elbow');
  assert.equal(entry.leaderAnimationMs, 440);
  assert.equal(entry.leaderAnimationStartedAt, 100);
  assert.equal(entry.leaderDrawRatio, 0.68);
  assert.equal(entry.anchorRadiusPx, 30);
  assert.equal(entry.anchorRadiusScale, null);
});

test('tracked entity publishes a protected host entry backed by the frame cache', () => {
  const originalWindow = globalThis.window;
  const fakeWindow = new EventTarget();
  const changed = makeCesiumEvent();
  const display = { x: 10, y: 20, z: 30 };
  const entity = withEntityRecord({ id: 'generated' }, { trackedId: 'transit:bus123', displayPosition: () => display, labelModel: { title: 'BUS 123', details: ['ROUTE 5 · 24 km/h'], accent: '#39d0ff' } });
  const { viewer, follow } = followingViewer(entity, changed);
  const recorder = makeHostRecorder();
  globalThis.window = fakeWindow;
  _setTrackedOverlayHostForTest(recorder.host);
  try {
    initTrackedReadout(viewer);
    const publication = recorder.calls.find(({ op }) => op === 'set');
    assert.ok(publication);
    assert.equal(publication.sourceId, 'tracked');
    assert.equal(publication.entries.length, 1);
    const entry = publication.entries[0];
    assert.equal(entry.id, 'transit:bus123');
    assert.equal(entry.variant, 'tracked');
    assert.equal(entry.tracked, true);
    assert.equal(entry.protected, true);
    assert.equal(entry.paintLane, 'tracked');
    assert.equal(entry.collisionGroup, 'ambient-card');
    assert.equal(entry.position(), display);
    assert.equal(publication.options.collisionCapacity, 0);
    assert.equal(getActiveTrackedReadoutId(), 'transit:bus123');

    entityRecord(entity).labelModel = { ...readEntityRecord(entity)?.labelModel, details: ['ROUTE 5 · 30 km/h'] };
    refreshTrackedReadout(entity);
    assert.deepEqual(recorder.calls.filter(({ op }) => op === 'set').at(-1).entries[0].details, [
      'ROUTE 5 · 30 km/h',
    ]);

    follow(null);
    assert.equal(getActiveTrackedReadoutId(), null);
    assert.equal(recorder.calls.at(-1).op, 'clear');
  } finally {
    destroyTrackedReadout();
    _setTrackedOverlayHostForTest();
    globalThis.window = originalWindow;
  }
});

test('selection lifecycle leaves installations to their own entry and releases listeners', () => {
  const originalWindow = globalThis.window;
  const fakeWindow = new EventTarget();
  const changed = makeCesiumEvent();
  const { viewer } = followingViewer(null, changed);
  const recorder = makeHostRecorder();
  const installation = withEntityRecord({}, { trackedId: 'installations:fort-test', displayPosition: () => ({ x: 1, y: 2, z: 3 }), labelModel: { title: 'FORT TEST', details: ['AIRFIELD'], accent: '#5aa9ff' } });
  globalThis.window = fakeWindow;
  _setTrackedOverlayHostForTest(recorder.host);
  try {
    initTrackedReadout(viewer);
    const setsBefore = recorder.calls.filter(({ op }) => op === 'set').length;
    fakeWindow.dispatchEvent(new CustomEvent('gev:entity-selected', {
      detail: { layerId: 'transit', entity: installation },
    }));
    assert.equal(recorder.calls.filter(({ op }) => op === 'set').length, setsBefore);

    fakeWindow.dispatchEvent(new CustomEvent('gev:entity-selected', {
      detail: { layerId: 'military-installations', entity: installation },
    }));
    assert.equal(getActiveTrackedReadoutId(), null);
    assert.equal(recorder.calls.filter(({ op }) => op === 'set').length, setsBefore, 'installation selection cannot create a second overlay');

    fakeWindow.dispatchEvent(new CustomEvent('gev:entity-selection-cleared', {
      detail: { layerId: 'military-installations' },
    }));
    assert.equal(getActiveTrackedReadoutId(), null);
    assert.ok(recorder.calls.some(({ op }) => op === 'clear'));

    const clearsBeforeDestroy = recorder.calls.filter(({ op }) => op === 'clear').length;
    destroyTrackedReadout();
    assert.ok(recorder.calls.filter(({ op }) => op === 'clear').length > clearsBeforeDestroy);
    assert.equal(changed.size, 0, 'the followChanged listener was removed');
    assert.ok(recorder.calls.some(({ op, visible }) => op === 'visible' && visible === false));
  } finally {
    destroyTrackedReadout();
    _setTrackedOverlayHostForTest();
    globalThis.window = originalWindow;
  }
});

test('trackedReadout cannot resurrect a dedicated canvas or render listener', async () => {
  const source = await readFile(new URL('./trackedReadout.js', import.meta.url), 'utf8');
  for (const forbidden of [
    'document.createElement',
    "createElement('canvas')",
    'postRender.addEventListener',
    'worldToWindowCoordinates',
    "id = 'tracked-readout'",
    'keyholeLabelAlpha',
  ]) {
    assert.equal(source.includes(forbidden), false, `dedicated renderer token returned: ${forbidden}`);
  }
});

test('a clicked selection shows its card with nothing followed, and takes it away when released', () => {
  const originalWindow = globalThis.window;
  globalThis.window = new EventTarget();
  _resetSelectionForTest();
  const changed = makeCesiumEvent();
  const display = { x: 1, y: 2, z: 3 };
  const entity = withEntityRecord({ id: 'generated' }, { trackedId: 'transit:bus1', displayPosition: () => display, labelModel: { title: 'BUS 1', details: [] } });
  const { viewer } = followingViewer(null, changed);
  const recorder = makeHostRecorder();
  _setTrackedOverlayHostForTest(recorder.host);
  try {
    initTrackedReadout(viewer);
    assert.equal(getActiveTrackedReadoutId(), null);
    claimSelection('transit', 'bus1', { subject: entityFollowTarget(entity, {}) });
    assert.equal(getActiveTrackedReadoutId(), 'transit:bus1', 'the card shows without a follow');
    releaseSelection('transit', 'bus1');
    assert.equal(getActiveTrackedReadoutId(), null);
    assert.equal(recorder.calls.at(-1).op, 'clear');
  } finally {
    destroyTrackedReadout();
    _setTrackedOverlayHostForTest();
    _resetSelectionForTest();
    globalThis.window = originalWindow;
  }
});

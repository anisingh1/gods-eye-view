import assert from 'node:assert/strict';
import test from 'node:test';
import { VisualSettings } from './visualSettings.js';

function fixture() {
  let mode = 'DENSE';
  let tuning = { densityPct: 75, allocationStrategy: 'ELASTIC' };
  let fade = { fadeRatio: 0.07, outsideOpacity: 0.01 };
  const calls = [];
  const settings = new VisualSettings({
    viewer: {},
    store: { publish() {} },
    services: {
      getDetectionMode: () => mode,
      getDetectionTuning: () => tuning,
      setDetectionTuning: (change) => {
        tuning = { ...tuning, ...change };
      },
      setDetectionModeByLabel: (value) => {
        mode = value;
      },
      getKeyholeFadeTuning: () => fade,
      setKeyholeFadeTuning: (change) => {
        fade = { ...fade, ...change };
      },
    },
    mapStackController: {
      getActiveId: () => 'maptiler-streets',
      getSwitchGeneration: () => 0,
    },
    readShareLinks: () => ({ claimRestoreLane: (lane) => calls.push(lane) }),
    operations: {
      _syncShareState() {},
      _layoutRightPanels() {},
      _setMapStack: async () => true,
    },
  });
  return { settings, calls };
}

test('all retained detection controls apply and round-trip without retired visual fields', () => {
  const { settings } = fixture();
  try {
    const result = settings.setDetection({
      mode: 'DENSE',
      densityPct: 100,
      allocationStrategy: 'WEIGHTED',
      fadePct: 20,
      outsideOpacityPct: 35,
    });
    assert.deepEqual(result, {
      ok: true,
      detectionMode: 'DENSE',
      densityPct: 100,
      allocationStrategy: 'WEIGHTED',
      fadePct: 20,
      outsideOpacityPct: 35,
    });
    assert.deepEqual(Object.keys(settings.getVisualState()).sort(), [
      'detection',
      'mapStack',
    ]);
    assert.deepEqual(Object.keys(settings._readShareState()), ['options']);
    assert.equal(
      settings.setDetection({ enabled: false }).detectionMode,
      'OFF',
    );
    assert.equal(
      settings.setDetection({ enabled: true }).detectionMode,
      'DENSE',
    );
  } finally {
    settings.destroy();
  }
});

test('invalid detection controls fail before applying any partial change', () => {
  const { settings, calls } = fixture();
  try {
    const before = settings.getVisualState();
    assert.equal(
      settings.setDetection({ densityPct: 100, allocationStrategy: 'unknown' })
        .ok,
      false,
    );
    assert.equal(
      settings.setDetection({ mode: 'SPARSE', densityPct: 100 }).ok,
      false,
    );
    assert.equal(settings.setDetection({ fadePct: NaN }).ok, false);
    assert.deepEqual(settings.getVisualState(), before);
    assert.deepEqual(calls, []);
  } finally {
    settings.destroy();
  }
});

test('superseded asynchronous map restores cannot alter detection preferences', async () => {
  const { settings } = fixture();
  let complete;
  let current = true;
  settings._setMapStack = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  const before = settings.getDetectionState();
  const pending = settings.applyVisualState(
    { mapStack: 'photoreal', detection: { density: 25, mode: 'SPARSE' } },
    { isCurrent: () => current },
  );
  current = false;
  complete(true);
  assert.equal(await pending, false);
  assert.deepEqual(settings.getDetectionState(), before);
  settings.destroy();
});

function mapRestoreFixture(t) {
  const { settings } = fixture();
  t.after(() => settings.destroy());
  let active = 'maptiler-streets';
  let generation = 0;
  const requests = [];
  settings.mapStackController = {
    getActiveId: () => active,
    getSwitchGeneration: () => generation,
  };
  settings._setMapStack = (id) => {
    const ownGeneration = ++generation;
    return new Promise((resolve) => {
      requests.push({
        id,
        finish() {
          if (ownGeneration === generation) active = id;
          resolve({ activeId: active });
        },
      });
    });
  };
  return { settings, requests, active: () => active };
}

test('a stale map restore rolls back only its own landed switch', async (t) => {
  const { settings, requests, active } = mapRestoreFixture(t);
  let current = true;
  const pending = settings.applyVisualState(
    { mapStack: 'photoreal', detection: { density: 25 } },
    { isCurrent: () => current },
  );
  current = false;
  requests[0].finish();
  await Promise.resolve();
  assert.deepEqual(
    requests.map(({ id }) => id),
    ['photoreal', 'maptiler-streets'],
  );
  requests[1].finish();
  assert.equal(await pending, false);
  assert.equal(active(), 'maptiler-streets');
  assert.equal(settings.getDetectionState().densityPct, 75);
});

test('a stale map restore cannot roll back a newer map selection', async (t) => {
  const { settings, requests, active } = mapRestoreFixture(t);
  let current = true;
  const stale = settings.applyVisualState(
    { mapStack: 'photoreal' },
    { isCurrent: () => current },
  );
  current = false;
  const winning = settings.applyVisualState({ mapStack: 'esri' });
  requests[1].finish();
  assert.equal(await winning, true);
  requests[0].finish();
  assert.equal(await stale, false);
  assert.equal(active(), 'esri');
  assert.equal(requests.length, 2);
});

test('an already stale visual restore never starts a map switch', async (t) => {
  const { settings, requests } = mapRestoreFixture(t);
  assert.equal(
    await settings.applyVisualState(
      { mapStack: 'photoreal' },
      { isCurrent: () => false },
    ),
    false,
  );
  assert.deepEqual(requests, []);
});

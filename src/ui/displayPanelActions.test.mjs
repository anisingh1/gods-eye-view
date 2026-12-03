// src/ui/displayPanelActions.test.mjs — the Display panel's controls, the
// Visual panel's presets call the Display controls'
// owner through the display store, and only while it is connected.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { useDisplayStore } from './stores/display.js';
import { DisplayBindings } from './displayBindings.js';
import CommandDockView from './views/CommandDockView.vue';
import DisplayControlsView from './views/DisplayControlsView.vue';
import DrawControls from './views/panels/DrawControls.vue';

function mount(t) {
  document.body.replaceChildren();
  const pinia = createPinia();
  const store = useDisplayStore(pinia);
  const app = createApp({
    // Draw sits in UTILITIES now; it answers through the same store.
    render: () => [h(DisplayControlsView), h(CommandDockView), h(DrawControls)],
  }).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  t.after(() => app.unmount());
  return store;
}
const $ = (id) => document.getElementById(id);
function recorder(store) {
  const calls = [];
  const actions = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args) =>
          calls.push([name, ...args]),
    },
  );
  return { calls, token: store.connect(actions) };
}
function input(el, value, type = 'input') {
  el.value = String(value);
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

test('remaining buttons and detection sliders call their actions', async (t) => {
  const store = mount(t);
  const { calls } = recorder(store);
  for (const id of ['detection-toggle']) $(id).click();
  input($('detection-density-slider'), 75);
  input($('detection-fade-slider'), 12);
  input($('detection-opacity-slider'), 3);
  assert.deepEqual(calls, [
    ['cycleDetection'],
    // Density passes the slider's own value, as it always has.
    ['setDensity', 75],
    ['setFade', 12],
    ['setOutsideOpacity', 3],
  ]);
});

test('the Draw controls call the draw tool and show what it publishes', async (t) => {
  const store = mount(t);
  const { calls } = recorder(store);
  $('draw-toggle').click();
  document.querySelector('[data-shape="pin"]').click();
  document.querySelector('#draw-colors [data-color="red"]').click();
  $('draw-clear').click();
  assert.deepEqual(calls, [
    ['toggleDraw'],
    ['setDrawShape', 'pin'],
    ['setDrawColor', 'red'],
    ['clearDraw'],
  ]);
  store.publishDraw({
    active: true,
    shape: 'line',
    color: 'green',
    hint: 'Click to add points.',
    marks: [],
  });
  await nextTick();
  const line = document.querySelector('[data-shape="line"]');
  assert.equal(line.getAttribute('aria-checked'), 'true');
  assert.ok(line.classList.contains('active'));
  const green = document.querySelector('#draw-colors [data-color="green"]');
  assert.equal(green.getAttribute('aria-checked'), 'true');
  assert.ok(green.classList.contains('active'));
  assert.equal($('draw-hint').textContent, 'Click to add points.');
  assert.equal($('draw-toggle').getAttribute('aria-pressed'), 'true');
});

test('allocation keeps its ids and data attributes without model controls', async (t) => {
  const store = mount(t);
  const { calls } = recorder(store);
  $('detection-allocation-weighted').click();
  assert.deepEqual(calls, [['setAllocation', 'WEIGHTED']]);
  assert.equal(
    $('detection-allocation-weighted').dataset.allocation,
    'WEIGHTED',
  );
  await nextTick();
  assert.equal($('models3d-mode-all'), null);
  assert.equal($('models3d-mode-proximity'), null);
});

test('a detached or replaced owner hears nothing', (t) => {
  const store = mount(t);
  const first = recorder(store);
  $('detection-toggle').click();
  store.detach(first.token);
  $('detection-toggle').click();
  const second = recorder(store);
  store.detach(first.token);
  $('detection-toggle').click();
  assert.deepEqual(first.calls, [['cycleDetection']]);
  assert.deepEqual(second.calls, [['cycleDetection']]);
});

test('DisplayBindings answers the controls from init until destroy', (t) => {
  const store = mount(t);
  const calls = [];
  const bindings = new DisplayBindings({
    viewer: null,
    services: { cycleDetectionMode: () => calls.push(['detection']) },
    operations: {
      _syncShareState: () => {},
    },
    readState: () => ({}),
    displayStore: store,
  });
  bindings._initUI();
  // Initialising again replaces its own connection rather than stacking one.
  bindings._initUI();
  store.act('cycleDetection');
  assert.deepEqual(calls, [['detection']]);
  // A newer owner takes over; the old one's destroy leaves it connected.
  const next = recorder(store);
  bindings.destroy();
  store.act('cycleDetection');
  assert.deepEqual(calls, [['detection']]);
  assert.deepEqual(next.calls, [['cycleDetection']]);
  store.detach(next.token);
  bindings._initUI();
  bindings.destroy();
  store.act('cycleDetection');
  assert.deepEqual(calls, [['detection']]);
});

test('several owners answer their own actions, the newest first', (t) => {
  const store = mount(t);
  const calls = [];
  const owner = (tag, names) =>
    store.connect(
      Object.fromEntries(
        names.map((name) => [name, () => calls.push([tag, name])]),
      ),
    );
  const display = owner('display', ['cycleDetection', 'setDensity']);
  const draw = owner('draw', ['toggleDraw']);
  const newer = owner('newer', ['cycleDetection']);
  store.act('cycleDetection');
  $('draw-toggle').click();
  store.detach(newer);
  store.act('cycleDetection');
  store.detach(draw);
  $('draw-toggle').click();
  store.detach(display);
  store.act('cycleDetection');
  assert.deepEqual(calls, [
    ['newer', 'cycleDetection'],
    ['draw', 'toggleDraw'],
    ['display', 'cycleDetection'],
  ]);
});

test('the Visual panel omits scope opacity while reset and presets call their actions', async (t) => {
  const store = mount(t);
  const { calls } = recorder(store);
  const selected = [];
  store.connectMapSource({ select: async (id) => selected.push(id) });
  store.publishMapSource({
    status: { text: 'MapTiler', warn: false },
    chips: [
      { id: 'photoreal', label: 'Google 3D', available: false },
      {
        id: 'maptiler-streets',
        label: 'MapTiler',
        available: true,
        active: true,
      },
    ],
  });
  await nextTick();
  assert.equal($('scope-opacity-slider'), null);
  document.querySelector('#pp-toggles .pp-reset-btn').click();
  const presets = document.querySelector('#pp-toggles .visual-presets');
  const chips = presets.querySelectorAll('.visual-presets__chip');
  chips[0].click();
  chips[1].click();
  assert.deepEqual(calls, [['resetVisual']]);
  assert.deepEqual(
    selected,
    ['maptiler-streets'],
    'an unavailable source is not selected',
  );
  // The view choices follow the published map source.
  assert.equal(
    presets.querySelector('[data-map-view="map"]').getAttribute('aria-pressed'),
    'true',
  );
  store.publishMapSource({
    status: { text: 'Esri', warn: false },
    chips: [
      { id: 'maptiler-streets', available: true, active: false },
      { id: 'esri-imagery', available: true, active: true },
    ],
  });
  await nextTick();
  assert.equal(
    presets
      .querySelector('[data-map-view="satellite"]')
      .getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    presets.querySelector('[data-map-view="map"]').getAttribute('aria-pressed'),
    'false',
  );
});

test('DisplayBindings resets the retained detection defaults', (t) => {
  const store = mount(t);
  const calls = [];
  const bindings = new DisplayBindings({
    viewer: null,
    services: { cycleDetectionMode: () => {} },
    operations: {
      _applyGlobalPostDefaults: () => calls.push(['postDefaults']),
      _setDetectionAllocation: (value) => calls.push(['allocation', value]),
      _syncShareState: () => calls.push(['share']),
    },
    readState: () => ({
      shareLinkManager: {
        claimRestoreLane: (lane) => calls.push(['claim', lane]),
      },
    }),
    displayStore: store,
  });
  bindings._initUI();
  t.after(() => bindings.destroy());
  calls.length = 0;
  document.querySelector('#pp-toggles .pp-reset-btn').click();
  assert.deepEqual(calls, [
    ['claim', 'visual'],
    ['postDefaults'],
    ['allocation', 'ELASTIC'],
    ['share'],
  ]);
});

test('HUD controls stay absent even when legacy HUD settings are published', async (t) => {
  const store = mount(t);
  const { calls } = recorder(store);
  const base = {
    bloom: { active: false, intensity: 50 },
    sharpen: { active: false, intensity: 50 },
    detection: { mode: 'OFF', enabled: false },
    sonar: { enabled: false },
    scope: { enabled: true, featherPct: 100, opacityPct: 100 },
    celestial: false,
  };
  store.publish({
    ...base,
    hud: { visible: true, variant: 'tactical', style: 'dual-reg' },
  });
  await nextTick();
  for (const id of [
    'hud-toggle',
    'hud-layout-select',
    'hud-style-select',
    'cyber-sonar-toggle',
  ])
    assert.equal($(id), null, id);

  store.publish({
    ...base,
    hud: { visible: true, variant: 'minimal', style: 'vault' },
  });
  await nextTick();
  for (const id of [
    'hud-toggle',
    'hud-layout-select',
    'hud-style-select',
    'cyber-sonar-toggle',
  ])
    assert.equal($(id), null, id);
  assert.deepEqual(calls, []);
});

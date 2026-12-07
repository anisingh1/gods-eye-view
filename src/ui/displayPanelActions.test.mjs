// Utilities and map controls keep their independent owners.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { useDisplayStore } from './stores/display.js';
import CommandDockView from './views/CommandDockView.vue';
import DrawControls from './views/panels/DrawControls.vue';
import GlobeActions from './views/panels/GlobeActions.vue';

function mount(t) {
  document.body.replaceChildren();
  const pinia = createPinia();
  const store = useDisplayStore(pinia);
  const app = createApp({
    // Draw sits in UTILITIES now; it answers through the same store.
    render: () => [h(CommandDockView), h(DrawControls), h(GlobeActions)],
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

test('a detached or replaced owner hears nothing', (t) => {
  const store = mount(t);
  const first = recorder(store);
  $('draw-toggle').click();
  store.detach(first.token);
  $('draw-toggle').click();
  const second = recorder(store);
  store.detach(first.token);
  $('draw-toggle').click();
  assert.deepEqual(first.calls, [['toggleDraw']]);
  assert.deepEqual(second.calls, [['toggleDraw']]);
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
  const draw = owner('draw', ['toggleDraw']);
  const files = owner('files', ['clearImports']);
  const newer = owner('newer', ['toggleDraw']);
  $('draw-toggle').click();
  store.act('clearImports');
  store.detach(newer);
  $('draw-toggle').click();
  store.detach(draw);
  $('draw-toggle').click();
  store.detach(files);
  store.act('clearImports');
  assert.deepEqual(calls, [
    ['newer', 'toggleDraw'],
    ['files', 'clearImports'],
    ['draw', 'toggleDraw'],
  ]);
});

test('map selection stays beside the compass without the Visual panel', async (t) => {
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
  assert.equal($('pp-toggles'), null);
  assert.equal(document.querySelector('#pp-toggles [data-map-view]'), null);
  assert.equal(
    document.querySelector('#pp-toggles select[data-map-layer]'),
    null,
  );
  assert.equal(document.querySelector('#pp-toggles .visual-presets'), null);
  const presets = document.querySelector(
    '#top-center-actions #map-view-options',
  );
  presets.querySelector('[data-map-view="photoreal"]').click();
  presets.querySelector('[data-map-view="maptiler-streets"]').click();
  await new Promise(setImmediate);
  assert.deepEqual(calls, []);
  assert.deepEqual(
    selected,
    ['maptiler-streets'],
    'an unavailable source is not selected',
  );
  // The view choices follow the published map source.
  assert.equal(
    presets
      .querySelector('[data-map-view="maptiler-streets"]')
      .getAttribute('aria-pressed'),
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
      .querySelector('[data-map-view="esri-imagery"]')
      .getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    presets
      .querySelector('[data-map-view="maptiler-streets"]')
      .getAttribute('aria-pressed'),
    'false',
  );
});

// src/ui/globeActions.test.mjs — the top-right globe actions call their
// owners through the globe actions store.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { useGlobeActionsStore } from './stores/globeActions.js';
import { useDisplayStore } from './stores/display.js';
import GlobeActions from './views/panels/GlobeActions.vue';
import { createChatPlaces } from './chatPlaces.js';
import { bindRenderer } from '../render/rendererOf.js';
import { getContextStore } from '../data/contextStore.js';

function mount(t) {
  document.body.replaceChildren();
  const pinia = createPinia();
  const store = useGlobeActionsStore(pinia);
  const calls = [];
  const token = store.connect({
    clear: () => calls.push('clear'),
    share: () => calls.push('share'),
    tilt: () => calls.push('tilt'),
    northUp: () => calls.push('northUp'),
    locate: () => calls.push('locate'),
    reset: () => calls.push('reset'),
  });
  const app = createApp(GlobeActions).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  t.after(() => app.unmount());
  return { calls, store, token, display: useDisplayStore(pinia) };
}
const $ = (id) => document.getElementById(id);

test('airport search pins enable Clear all drawings and clicking removes their data and Context', async (t) => {
  const { display } = mount(t);
  const viewer = {};
  const pins = new Map();
  bindRenderer(viewer, {
    draw: {
      icons: () => ({
        clear: () => pins.clear(),
        upsert: (items) => items.forEach((item) => pins.set(item.id, item)),
        dispose() {},
      }),
    },
    frame: { requestRender() {} },
    camera: {
      pose: () => ({ pitch: -1.2, heading: 0, fovy: 1 }),
      flyToBounds() {},
    },
  });
  let clearedContext = null;
  const places = createChatPlaces({
    viewer,
    onDrawingChange: (state) => display.publishMapDrawings(state),
    contextCard: {
      clear: (layerId) => {
        clearedContext = layerId;
      },
    },
    input: () => ({ onClick: () => () => {} }),
  });
  const token = display.connect({
    clearMapDrawings: () => places.clearDrawings(),
  });
  t.after(() => {
    places.destroy();
    display.detach(token);
  });
  const button = $('clear-map-drawings');
  assert.equal(button.disabled, true);
  places.show({
    tool: 'search_places',
    data: {
      rows: [
        { id: 'delhi-airport', name: 'Delhi Airport', lat: 28.55, lon: 77.1 },
        { id: 'safdarjung', name: 'Safdarjung Airport', lat: 28.58, lon: 77.2 },
      ],
    },
  });
  await nextTick();
  assert.equal(button.disabled, false);
  assert.equal(pins.size, 2);
  button.click();
  await nextTick();
  assert.equal(pins.size, 0);
  assert.equal(clearedContext, 'chat-places');
  assert.equal(
    getContextStore().entities.has('chat-places:delhi-airport'),
    false,
  );
  assert.equal(button.disabled, true);
  const futureItems = new Map([['future-output', {}]]);
  const future = places.userLayer.register('future-output', {
    clear: () => futureItems.clear(),
  });
  future.publish({ count: futureItems.size });
  await nextTick();
  assert.equal(
    button.disabled,
    false,
    'future user-layer content enables the same button',
  );
  button.click();
  await nextTick();
  assert.equal(futureItems.size, 0);
  assert.equal(button.disabled, true);
});

test('the top bar offers map views beside North Up and My Location', (t) => {
  const { calls } = mount(t);
  assert.deepEqual(
    [...document.querySelectorAll('#top-center-actions button')].map(
      (button) => button.id,
    ),
    [
      'map-view-toggle',
      'clear-map-drawings',
      'north-up-view',
      'my-location-view',
    ],
  );
  for (const id of [
    'clear-selected-layers',
    'share-btn',
    'tilt-map-view',
    'reset-globe-view',
  ])
    assert.equal($(id), null);
  $('north-up-view').click();
  $('my-location-view').click();
  assert.deepEqual(calls, ['northUp', 'locate']);
});

test('clear drawings targets its connected map-data owner and surfaces failures', async (t) => {
  const { calls, display } = mount(t);
  const button = $('clear-map-drawings');
  assert.equal(button.disabled, true);
  display.publishMapDrawings({ count: 2 });
  const token = display.connect({
    clearMapDrawings: () => {
      calls.push('drawings-only');
      display.publishMapDrawings({ count: 0 });
    },
  });
  await nextTick();
  button.click();
  await nextTick();
  assert.deepEqual(calls, ['drawings-only']);
  assert.equal(button.disabled, true);
  display.detach(token);
  display.publishMapDrawings({ count: 1 });
  display.connect({
    clearMapDrawings: () => {
      throw new Error('Renderer unavailable');
    },
  });
  await nextTick();
  button.click();
  await nextTick();
  assert.match($('map-drawing-error').textContent, /Renderer unavailable/);
  assert.equal(display.mapDrawings.count, 1);
});

test('a location request stays focusable, announces progress and ignores repeat clicks', async (t) => {
  const { calls, store, token } = mount(t);
  const button = $('my-location-view');
  assert.equal(button.getAttribute('aria-label'), 'Go to my location');
  store.publishLocateBusy(token, true);
  await nextTick();
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  assert.equal(button.getAttribute('aria-label'), 'Finding your location');
  assert.equal(button.disabled, false);
  button.click();
  assert.deepEqual(calls, []);
  store.publishLocateBusy(token, false);
  await nextTick();
  button.click();
  assert.deepEqual(calls, ['locate']);
  store.publishLocateBusy(token, true);
  store.detach(token);
  await nextTick();
  assert.equal(button.getAttribute('aria-busy'), null);
});

test('the compass shows the published camera', async (t) => {
  const { store } = mount(t);
  const north = $('north-up-view');
  assert.equal(north.getAttribute('aria-label'), 'Reset map to north up');
  assert.equal(north.hasAttribute('data-north-up'), false);
  assert.equal(north.style.getPropertyValue('--camera-heading'), '');

  store.publishCamera({ tilted: true, heading: 0 });
  await nextTick();
  assert.equal(north.getAttribute('data-north-up'), 'true');
  assert.equal(north.style.getPropertyValue('--camera-heading'), '0deg');

  store.publishCamera({ tilted: false, heading: 47 });
  await nextTick();
  assert.equal(north.getAttribute('data-north-up'), 'false');
  assert.equal(north.style.getPropertyValue('--camera-heading'), '47deg');
  assert.equal(
    north.getAttribute('aria-label'),
    'Reset map to north up. Current heading 47 degrees',
  );

  // A disposed shell hands the next one an unmeasured compass.
  store.publishCamera(null);
  await nextTick();
  assert.equal(north.hasAttribute('data-north-up'), false);
  assert.equal(north.style.getPropertyValue('--camera-heading'), '');
});

test('clear state follows its owner without restoring the removed button', async (t) => {
  const { store, token } = mount(t);
  assert.equal(store.clearBusy, null);
  store.publishClearBusy(token, true);
  await nextTick();
  assert.equal(store.clearBusy, true);
  assert.equal($('clear-selected-layers'), null);
  store.publishClearBusy(token, false);
  await nextTick();
  assert.equal(store.clearBusy, false);
  store.publishClearBusy(token, true);
  const newer = store.connect({ clear() {} });
  await nextTick();
  assert.equal(store.clearBusy, null);
  store.publishClearBusy(newer, false);
  await nextTick();
  assert.equal(store.clearBusy, false);
  store.detach(newer);
  await nextTick();
  assert.equal(store.clearBusy, true);
  store.detach(token);
  await nextTick();
  assert.equal(store.clearBusy, null);
  assert.equal($('clear-selected-layers'), null);
});

test('a detached owner no longer answers', (t) => {
  const { calls, store } = mount(t);
  const token = store.connect({ northUp: () => calls.push('newer northUp') });
  $('north-up-view').click();
  store.detach(token);
  $('north-up-view').click();
  assert.deepEqual(calls, ['newer northUp', 'northUp']);
});

test('the same camera state again changes nothing', () => {
  const store = useGlobeActionsStore(createPinia());
  store.publishCamera({ tilted: true, heading: 12 });
  const kept = store.camera;
  store.publishCamera({ tilted: true, heading: 12 });
  assert.equal(store.camera, kept);
  store.publishCamera({ tilted: true, heading: 13 });
  assert.notEqual(store.camera, kept);
  assert.deepEqual(store.camera, { tilted: true, heading: 13 });
});

test('publishing reset and tilt state does not restore removed buttons', async (t) => {
  const { store, token } = mount(t);
  store.publishResetting(token, true);
  store.publishCamera({ tilted: true, heading: 47 });
  await nextTick();
  assert.equal(store.clearBusy, null, 'a reset is not a clear');
  for (const id of ['share-btn', 'tilt-map-view', 'reset-globe-view'])
    assert.equal($(id), null);
  store.detach(token);
});

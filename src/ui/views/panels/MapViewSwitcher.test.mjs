import '../../../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import MapViewSwitcher from './MapViewSwitcher.vue';
import { useDisplayStore } from '../../stores/display.js';
import { createMapSourceControls } from '../../mapSourceControls.js';

test('three map views follow actual selection, fallback, failures and availability', async (t) => {
  const pinia = createPinia();
  const display = useDisplayStore(pinia);
  const stacks = [
    { id: 'photoreal', label: 'Google 3D' },
    { id: 'esri-imagery', label: 'Esri Satellite' },
    { id: 'maptiler-streets', label: 'MapTiler Streets' },
  ];
  let activeId = 'esri-imagery';
  let fail = false;
  const errors = [];
  const state = () => ({
    activeId,
    activeStack: stacks.find((stack) => stack.id === activeId),
    status: 'ready',
  });
  const controls = createMapSourceControls({
    controller: {
      getStacks: () => stacks,
      getActiveId: () => activeId,
      getState: state,
      async setStack(id) {
        if (fail) throw new Error('Map tiles unavailable');
        activeId = id;
        return state();
      },
    },
    publish: display.publishMapSource,
    subscribe: () => () => {},
    onError: (message) => errors.push(message),
  });
  display.connectMapSource(controls);
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(MapViewSwitcher).use(pinia);
  app.mount(host);
  t.after(() => {
    app.unmount();
    controls.destroy();
    host.remove();
  });
  const button = (id) => host.querySelector(`[data-map-view="${id}"]`);
  const settle = async () => {
    await new Promise(setImmediate);
    await nextTick();
  };
  assert.deepEqual(
    [...host.querySelectorAll('[data-map-view]')].map((el) => el.getAttribute('aria-label')),
    ['Map', 'Satellite', 'Google 3D'],
  );
  for (const id of ['maptiler-streets', 'esri-imagery', 'photoreal']) {
    button(id).click();
    await settle();
    assert.equal(activeId, id);
    assert.equal(button(id).getAttribute('aria-pressed'), 'true');
    assert.equal(host.querySelectorAll('[aria-pressed="true"]').length, 1);
  }
  activeId = 'esri-imagery';
  controls.refresh();
  await settle();
  assert.equal(button('photoreal').getAttribute('aria-pressed'), 'false');
  assert.equal(button('esri-imagery').getAttribute('aria-pressed'), 'true');
  fail = true;
  button('maptiler-streets').click();
  await settle();
  assert.equal(activeId, 'esri-imagery');
  assert.equal(button('esri-imagery').getAttribute('aria-pressed'), 'true');
  assert.equal(host.querySelector('[role="alert"]').textContent, 'Map tiles unavailable');
  assert.deepEqual(errors, ['Map tiles unavailable']);
  fail = false;
  stacks.find(({ id }) => id === 'maptiler-streets').available = false;
  controls.refresh();
  await settle();
  assert.equal(button('maptiler-streets').disabled, true);
  button('maptiler-streets').click();
  await settle();
  assert.equal(activeId, 'esri-imagery');
  assert.deepEqual(errors, ['Map tiles unavailable']);
  display.publishMapLayer('map-labels', { label: 'Roads and place names', note: 'Vector tiles unavailable' });
  await settle();
  assert.match(host.querySelector('[role="status"]').textContent, /Vector tiles unavailable/);
  assert.equal(host.querySelector('select'), null);
});

import '../../../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import VisualPresets from './VisualPresets.vue';
import { useDisplayStore } from '../../stores/display.js';
import { createMapSourceControls } from '../../mapSourceControls.js';

test('Map and Satellite switch the actual source and keep the active view on a failed switch', async (t) => {
  const pinia = createPinia();
  const display = useDisplayStore(pinia);
  const stacks = [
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
  const app = createApp(VisualPresets).use(pinia);
  app.mount(host);
  t.after(() => {
    app.unmount();
    controls.destroy();
    host.remove();
  });
  const button = (view) => host.querySelector(`[data-map-view="${view}"]`);
  const settle = async () => {
    await Promise.resolve();
    await nextTick();
  };
  assert.deepEqual(
    [...host.querySelectorAll('.visual-presets__style')].map((el) =>
      el.textContent.trim(),
    ),
    ['Map', 'Satellite'],
  );
  assert.equal(host.querySelector('[data-style]'), null);
  button('map').click();
  await settle();
  assert.equal(activeId, 'maptiler-streets');
  assert.equal(button('map').getAttribute('aria-pressed'), 'true');
  button('satellite').click();
  await settle();
  assert.equal(activeId, 'esri-imagery');
  assert.equal(button('satellite').getAttribute('aria-pressed'), 'true');
  for (const label of ['MapTiler Streets']) {
    const chip = [...host.querySelectorAll('.visual-presets__chip')].find(
      button => button.textContent.trim() === label,
    );
    chip.click();
    await settle();
    assert.equal(button('map').getAttribute('aria-pressed'), 'true');
    assert.equal(button('satellite').getAttribute('aria-pressed'), 'false');
    button('map').click();
    await settle();
    assert.equal(
      activeId,
      'maptiler-streets',
    );
    button('satellite').click();
    await settle();
    assert.equal(activeId, 'esri-imagery');
  }
  fail = true;
  button('map').click();
  await settle();
  assert.equal(activeId, 'esri-imagery');
  assert.equal(button('satellite').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, ['Map tiles unavailable']);
  fail = false;
  for (const stack of stacks)
    if (stack.id === 'maptiler-streets')
      stack.available = false;
  controls.refresh();
  await nextTick();
  button('map').click();
  await settle();
  assert.equal(activeId, 'esri-imagery', 'unavailable street sources leave satellite selected');
  assert.equal(button('map').getAttribute('aria-disabled'), 'true');
  assert.equal(host.textContent.includes('OSM'), false);
  assert.equal(button('satellite').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, ['Map tiles unavailable']);
});

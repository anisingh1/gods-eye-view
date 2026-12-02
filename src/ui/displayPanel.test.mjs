import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { useDisplayStore } from './stores/display.js';
import DisplayPanel from './views/panels/DisplayPanel.vue';

function fixture(t) {
  document.body.replaceChildren();
  const host = document.body.appendChild(document.createElement('div'));
  const pinia = createPinia();
  const app = createApp(DisplayPanel).use(pinia);
  app.mount(host);
  t.after(() => app.unmount());
  return {
    store: useDisplayStore(pinia),
    $: (id) => document.getElementById(id),
  };
}

test('Visual retains detection controls and never renders retired visual controls', async (t) => {
  const { store, $ } = fixture(t);
  assert.ok($('detection-toggle'));
  for (const id of [
    'hud-toggle',
    'hud-layout-select',
    'hud-style-select',
    'cyber-sonar-toggle',
    'scope-toggle',
    'clean-view-toggle',
    'celestial-toggle',
    'bloom-toggle',
    'sharpen-toggle',
    'models-3d-toggle',
  ])
    assert.equal($(id), null, id);
  store.publish({
    detection: {
      button: {
        pressed: true,
        active: true,
        panoptic: true,
        label: 'DENSE',
        ariaLabel: 'Detection overlay: dense',
      },
      rowsVisible: true,
      densityPct: 75,
      fadePct: 7,
      outsideOpacityPct: 1,
      allocation: 'WEIGHTED',
    },
  });
  await nextTick();
  assert.equal($('detection-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal($('detection-density-slider').value, '75');
  assert.equal($('detection-fade-slider').value, '7');
  assert.equal($('detection-opacity-slider').value, '1');
  assert.equal(
    $('detection-allocation-weighted').getAttribute('aria-checked'),
    'true',
  );
});

test('host-supplied display groups continue to render and invoke their owner', async (t) => {
  const { store, $ } = fixture(t);
  const values = [];
  store.publishGroup('custom', {
    rows: [
      {
        id: 'visible',
        kind: 'toggle',
        label: 'Custom overlay',
        checked: false,
        onChange: (value) => values.push(value),
      },
    ],
  });
  await nextTick();
  const input = $('custom-visible-toggle');
  input.checked = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepEqual(values, [true]);
  store.publishGroup('custom', null);
  await nextTick();
  assert.equal($('custom-group'), null);
});

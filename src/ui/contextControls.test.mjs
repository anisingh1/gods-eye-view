import assert from 'node:assert/strict';
import test from 'node:test';
import { ContextControls } from './contextControls.js';

test('clearing layers is deduplicated and preserves panel state until completion', async () => {
  let finish;
  let clears = 0;
  const busy = [];
  const notices = [];
  const controls = new ContextControls({
    elements: {},
    actions: {
      setClearBusy: (value) => busy.push(value),
      showToast: (text) => notices.push(text),
    },
  });
  controls.connect({
    clearSelectedLayers: () => {
      clears++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  const pending = controls.clearSelectedLayers();
  assert.equal(controls.clearSelectedLayers(), pending);
  await Promise.resolve();
  assert.equal(clears, 1);
  assert.equal(controls._preservePanelStateDuringLayerClear, true);
  finish({
    targetIds: ['transit'],
    clearedIds: ['transit'],
    notClearedIds: [],
    items: [],
  });
  await pending;
  assert.deepEqual(busy, [true, false]);
  assert.equal(controls._preservePanelStateDuringLayerClear, false);
  assert.equal(notices.length, 1);
  controls.stop();
});

test('clearing without a manager fails explicitly', async () => {
  const controls = new ContextControls({ elements: {}, actions: {} });
  await assert.rejects(
    controls.clearSelectedLayers(),
    /Data manager unavailable/,
  );
  controls.stop();
});

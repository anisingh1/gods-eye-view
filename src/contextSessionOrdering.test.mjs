import test from 'node:test';
import assert from 'node:assert/strict';
import { ContextControls } from './ui/contextControls.js';

test('user-facing Context action failures notify once instead of escaping the UI', async () => {
  const notices = [];
  const controls = new ContextControls({
    elements: {},
    installations: {},
    actions: { showToast: (message) => notices.push(message) },
  });
  assert.equal(
    await controls._runUserFacingContextAction(async () => {
      throw new Error('unavailable');
    }, 'Try again'),
    false,
  );
  assert.deepEqual(notices, ['Try again']);
  controls.stop();
});

test('Clear All deduplicates requests and holds panel state until the result settles', async () => {
  const pending = Promise.withResolvers();
  const busy = [];
  let calls = 0;
  const controls = new ContextControls({
    elements: {},
    installations: {},
    actions: { setClearBusy: (value) => busy.push(value), showToast() {} },
  });
  controls.connect({
    clearSelectedLayers() {
      calls++;
      return pending.promise;
    },
  });
  const first = controls.clearSelectedLayers();
  assert.equal(controls.clearSelectedLayers(), first);
  assert.equal(controls._preservePanelStateDuringLayerClear, true);
  await Promise.resolve();
  assert.equal(calls, 1);
  pending.resolve({
    targetIds: ['radio'],
    clearedIds: ['radio'],
    notClearedIds: [],
  });
  assert.deepEqual((await first).clearedIds, ['radio']);
  assert.deepEqual(busy, [true, false]);
  assert.equal(controls._preservePanelStateDuringLayerClear, false);
  controls.stop();
});

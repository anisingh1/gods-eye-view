import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';
import { VisualSettings } from './ui/visualSettings.js';
import { useDisplayStore } from './ui/stores/display.js';

test('fresh visual defaults keep Dense detection and all retained fade controls', () => {
  const calls = [];
  const settings = new VisualSettings({
    viewer: {},
    services: {},
    store: useDisplayStore(createPinia()),
    readShareLinks: () => null,
    operations: {},
  });
  settings._setDetectionDensity = (value) => calls.push(['density', value]);
  settings._setDetectionAllocation = (value) =>
    calls.push(['allocation', value]);
  settings._setDetectionFade = (value) => calls.push(['fade', value]);
  settings._setDetectionMode = (value) => calls.push(['mode', value]);
  settings._applyGlobalPostDefaults();
  assert.deepEqual(calls, [
    ['density', 75],
    ['allocation', 'ELASTIC'],
    ['fade', { fadePct: 7, outsideOpacityPct: 1 }],
    ['mode', 'DENSE'],
  ]);
  settings.destroy();
});

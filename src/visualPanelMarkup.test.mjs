import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Visual retains detection controls without retired styles or aircraft controls', () => {
  const view = readFileSync(
    new URL('./ui/views/panels/DisplayPanel.vue', import.meta.url),
    'utf8',
  );
  for (const id of [
    'detection-density-slider',
    'detection-fade-slider',
    'detection-opacity-slider',
  ])
    assert.ok(view.includes(id), id);
  assert.doesNotMatch(
    view,
    /scope-toggle|hud-variant|aircraft-3d|cockpit|style-selector/i,
  );
});

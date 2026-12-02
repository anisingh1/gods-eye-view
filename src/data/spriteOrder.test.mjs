import test from 'node:test';
import assert from 'node:assert/strict';
import * as sprites from './spriteOrder.js';
import {
  SPRITE_LAYER_ORDER,
  TRAIL_DRAW_ORDER,
  spriteDrawOrder,
} from './spriteOrder.js';
import { createRendering as createFirmsRendering } from '../layers/firms/rendering.js';
import { bindFakeDraw } from '../testSupport/fakeDrawPort.mjs';

test('each sprite layer draws at its place in the order', () => {
  assert.deepEqual(
    SPRITE_LAYER_ORDER.map(spriteDrawOrder),
    SPRITE_LAYER_ORDER.map((_, i) => i - SPRITE_LAYER_ORDER.length),
  );
  assert.equal(
    Math.max(...SPRITE_LAYER_ORDER.map(spriteDrawOrder)),
    spriteDrawOrder('directions'),
  );
  assert.ok(spriteDrawOrder('rail') > spriteDrawOrder('transit'));
  assert.ok(spriteDrawOrder('transit') > spriteDrawOrder('firms'));
  // Any other layer stays at the default, over every sprite layer.
  assert.equal(spriteDrawOrder('directions'), -1);
  assert.equal(spriteDrawOrder('street-level:marker'), 0);
  assert.equal(spriteDrawOrder(undefined), 0);
  // Trails sit strictly below every sprite layer so sprites render on top.
  assert.ok(
    TRAIL_DRAW_ORDER < Math.min(...SPRITE_LAYER_ORDER.map(spriteDrawOrder)),
  );
  assert.equal(TRAIL_DRAW_ORDER, -(SPRITE_LAYER_ORDER.length + 1));
});

/** A viewer double with a fake draw port, unbound after the test. */
function drawnViewer(t) {
  const viewer = {};
  const { draw, unbind } = bindFakeDraw(viewer);
  t.after(unbind);
  return { viewer, draw };
}

test('FIRMS makes its sprite set at its draw order', (t) => {
  const { viewer, draw } = drawnViewer(t);
  const layerState = { _viewer: viewer, _enabled: true };
  const firms = createFirmsRendering({
    layerState,
    services: { anchors: {}, sprites },
    components: {},
    config: {
      overlayHost: { setVisible() {}, clearSource() {} },
    },
  });
  firms.ensureDetectionCollections();
  assert.equal(
    draw.set(layerState._icons.id).spec.drawOrder,
    spriteDrawOrder('firms'),
  );
  firms.removeDetectionCollections();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createApplicationTerrain } from './terrain.js';
import { fakeGlobePort } from '../../testSupport/fakeGlobePort.mjs';
import { bindFakeDraw } from '../../testSupport/fakeDrawPort.mjs';
import { libraryEntry, LIBRARY_LEDGER } from '../../library/catalog.js';
import {
  createDefaultLayerState,
  encodeLayerStateParams,
  decodeLayerStateParams,
} from '../../data/layerState.js';

test('Terrain is initially off and round-trips through core share state without library state', () => {
  const state = createDefaultLayerState();
  assert.ok(!state.enabledLayerIds.includes('terrain'));
  state.enabledLayerIds = ['road', 'terrain'];
  const params = new URLSearchParams({ v: '2' });
  encodeLayerStateParams(params, state);
  assert.deepEqual(decodeLayerStateParams(params).enabledLayerIds, [
    'road',
    'terrain',
  ]);
  assert.equal(params.has('lib'), false);
});

test('permanent Terrain drapes, follows map changes, retains its legend and has no library actions', async (t) => {
  const viewer = {};
  const globe = fakeGlobePort();
  const { unbind } = bindFakeDraw(viewer, { globe });
  t.after(unbind);
  let changed;
  let detached = 0;
  const tileset = {};
  const layer = createApplicationTerrain({ requestRender() {} });
  layer.attachMapStackController({
    getImageryHostTileset: () => tileset,
    subscribe(listener) {
      changed = listener;
      return () => {
        changed = null;
        detached++;
      };
    },
  });
  t.after(() => layer.destroy());
  assert.equal(libraryEntry('mapterhorn-terrain'), undefined);
  assert.ok(LIBRARY_LEDGER.some(([id]) => id === 'mapterhorn-terrain'));
  assert.equal(layer.libraryEntryId, undefined);
  assert.deepEqual(layer.getRowControls().chips, []);
  assert.equal(layer.getRowControls().mapLegend.kind, 'elevation');
  await layer.init(viewer);
  assert.equal(globe.layers.length, 0);
  await layer.enable(viewer);
  assert.equal(globe.layers.length, 1);
  assert.equal(layer.getDiagnostics().draped, true);
  const first = globe.layers[0];
  globe.setGlobeVisible(false);
  changed();
  assert.equal(first.removed, true);
  assert.equal(globe.layers.length, 1);
  assert.notEqual(globe.layers[0], first);
  assert.equal(layer.getStats().countLabel, 'DRAPED');
  await layer.disable();
  assert.equal(changed, null);
  assert.equal(detached, 1);
  assert.equal(globe.layers.length, 0);
});

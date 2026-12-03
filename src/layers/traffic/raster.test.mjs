import test from 'node:test';
import assert from 'node:assert/strict';
import { bindRenderer } from '../../render/rendererOf.js';
import { createRaster } from './raster.js';
import { createControls } from './controls.js';

test('traffic Lines are offered before the status probe and remain active above 8 km', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const viewer = {};
  const layers = [];
  let removed = 0;
  let spec;
  let tileError;
  bindRenderer(viewer, {
    globe: {
      isGlobeVisible: () => true,
      imagery: {
        add(value) {
          spec = value;
          const layer = {
            on(_name, listener) {
              tileError = listener;
              return () => {};
            },
            remove() {
              removed++;
            },
          };
          layers.push(layer);
          return layer;
        },
      },
    },
    frame: { requestRender() {} },
    camera: { pose: () => ({ height: 250_000 }) },
  });
  const state = {
    _viewer: viewer,
    _enabled: true,
    _showLines: true,
    _showDots: true,
    _roadModes: ['osm', 'tomtom', 'hybrid'],
  };
  const parts = {
    flow: {
      async ensureFlowStatus() {
        state._liveMode = true;
      },
      deriveTrafficFlowError: (error) => error.message,
    },
  };
  const source = { flowImagery: (options) => ({ kind: 'xyz', ...options }) };
  const raster = createRaster({ state, parts, source });
  raster.init();
  const controls = createControls({ state, parts, source }).methods;
  assert.equal(
    controls.getRowControls().chips.find((chip) => chip.id === 'lines')
      .disabled,
    true,
  );
  raster.enable();
  await Promise.resolve();
  assert.equal(
    controls.getRowControls().chips.find((chip) => chip.id === 'lines')
      .disabled,
    false,
  );
  assert.equal(raster.coversSurface(), true);
  assert.equal(layers.length, 1);
  spec.onTile({ key: '5/1/1', stale: false, at: 100 });
  assert.equal(raster.health().loaded, 1);
  assert.match(raster.health().label, /LIVE/);
  t.mock.method(console, 'warn', () => {});
  tileError({ tile: { level: 5, x: 1, y: 1 } });
  assert.match(raster.health().error, /could not be rendered/);
  const oldTileError = tileError;
  t.mock.timers.tick(120_000);
  assert.equal(layers.length, 2);
  assert.equal(removed, 1);
  oldTileError({ tile: { level: 5, x: 1, y: 1 } });
  assert.equal(
    raster.health().error,
    null,
    'removed tiles cannot pollute new imagery health',
  );
  state._showLines = false;
  raster.sync();
  assert.equal(raster.coversSurface(), false);
  assert.equal(removed, 2);
  t.mock.timers.tick(120_000);
  assert.equal(layers.length, 2, 'disabled lines do not refresh');
});

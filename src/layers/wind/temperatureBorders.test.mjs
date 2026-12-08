import test from 'node:test';
import assert from 'node:assert/strict';
import { bindRenderer } from '../../render/rendererOf.js';
import { createTemperatureBorders } from './temperatureBorders.js';

test('temperature borders follow Radio detail, draw over the field and cancel late loads', async () => {
  const viewer = {};
  const sets = [];
  const listeners = new Set();
  const events = [];
  const pending = [];
  let height = 8_000_000;
  const unbind = bindRenderer(viewer, {
    draw: {
      lines(spec) {
        const set = {
          spec,
          show: spec.show,
          items: [],
          set(items) {
            this.items = items;
          },
          dispose() {
            this.disposed = true;
          },
        };
        sets.push(set);
        return set;
      },
    },
    camera: {
      pose: () => ({ height }),
      on(event, fn) {
        events.push(event);
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    frame: { requestRender() {} },
  });
  const borders = createTemperatureBorders({
    getViewer: () => viewer,
    loadBorders: (detail) =>
      new Promise((resolve) => pending.push({ detail, resolve })),
  });
  try {
    borders.start();
    borders.start();
    assert.equal(listeners.size, 1);
    assert.deepEqual(events, ['moveEnd'], 'detail changes wait until camera motion settles');
    assert.equal(pending[0].detail, 'global');
    assert.ok(
      sets.every(({ spec }) => spec.clampTo === 'terrain' && !spec.pickable),
    );
    const items = [{ id: 'country:IND', widthPx: 0.5 }];
    pending[0].resolve(items);
    await Promise.resolve();
    assert.equal(sets[1].items, items);
    assert.equal(sets[0].items[0].widthPx, 2.5);
    height = 2_000_000;
    for (const fn of listeners) fn();
    assert.equal(pending[1].detail, 'regional');
    borders.stop();
    assert.equal(listeners.size, 0);
    assert.ok(sets.every(({ show }) => !show));
    pending[1].resolve([{ id: 'late' }]);
    await Promise.resolve();
    assert.equal(sets[1].items, items);
    borders.start();
    assert.equal(pending[2].detail, 'regional');
    borders.destroy();
    pending[2].resolve([{ id: 'after-destroy' }]);
    await Promise.resolve();
    assert.ok(sets.every(({ disposed }) => disposed));
    assert.equal(listeners.size, 0);
  } finally {
    borders.destroy();
    unbind();
  }
});

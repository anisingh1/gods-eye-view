import '../../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { bindRenderer } from '../../render/rendererOf.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { useWindInspectionStore } from '../../ui/stores/windInspection.js';
import WindInspectionMarker from '../../ui/views/panels/WindInspectionMarker.vue';
import { createTemperatureHover } from '../../ui/temperatureHover.js';

function fixture(t) {
  const container = document.body.appendChild(document.createElement('div'));
  const canvas = container.appendChild(document.createElement('canvas'));
  container.getBoundingClientRect = () => ({
    left: 5,
    top: 10,
    width: 800,
    height: 600,
  });
  canvas.getBoundingClientRect = () => ({ left: 15, top: 30 });
  const pinia = createPinia();
  const mount = document.body.appendChild(document.createElement('div'));
  const app = createApp(WindInspectionMarker).use(pinia);
  app.mount(mount);
  const store = useWindInspectionStore(pinia);
  const listeners = new Map();
  let changed;
  let point = fromDegrees(77.2, 28.6);
  let free = true;
  const picks = [];
  const samples = [];
  const viewer = { container, canvas };
  const unbind = bindRenderer(viewer, {
    canvas,
    input: {
      on(type, fn) {
        listeners.set(type, fn);
        return () => listeners.delete(type);
      },
      isPointerFree: () => free,
    },
    camera: {
      on(_type, fn) {
        changed = fn;
        return () => {
          changed = null;
        };
      },
    },
    query: {
      pickEllipsoid(x, y) {
        picks.push([x, y]);
        return point;
      },
    },
  });
  const frames = new Map();
  let frameId = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', (fn) => {
    frames.set(++frameId, fn);
    return frameId;
  });
  t.mock.method(globalThis, 'cancelAnimationFrame', (id) => frames.delete(id));
  const hover = createTemperatureHover({
    viewer,
    store,
    sample(lat, lon) {
      samples.push([lat, lon]);
      return { text: '23 °C', color: '#123456', textColor: '#ffffff' };
    },
  });
  t.after(() => {
    hover.destroy();
    unbind();
    app.unmount();
    container.remove();
    mount.remove();
  });
  return {
    hover,
    store,
    canvas,
    listeners,
    picks,
    samples,
    frames,
    container,
    move: (x = 100, y = 200, pointerType = 'mouse') =>
      listeners.get('move')?.({ endPosition: { x, y }, pointerType }),
    flush() {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const fn of callbacks) fn();
    },
    sky: (value) => {
      point = value ? null : fromDegrees(77.2, 28.6);
    },
    free: (value) => {
      free = value;
    },
    changed: () => changed?.(),
  };
}

test('hover coalesces pointer moves, samples the displayed coordinates and renders a non-interactive capsule', async (t) => {
  const f = fixture(t);
  f.hover.start();
  f.hover.start();
  f.move(20, 30);
  f.move(100, 200);
  assert.equal(f.frames.size, 1);
  f.flush();
  assert.deepEqual(f.picks, [[100, 200]]);
  assert.ok(Math.abs(f.samples[0][0] - 28.6) < 1e-8);
  assert.ok(Math.abs(f.samples[0][1] - 77.2) < 1e-8);
  await nextTick();
  const node = f.container.querySelector('.gev-temperature-hover');
  assert.equal(node.textContent, '23 °C');
  assert.equal(node.style.left, '126px');
  assert.equal(node.style.top, '236px');
  assert.equal(node.style.background, '#123456');
  f.sky(true);
  f.move();
  f.flush();
  await nextTick();
  assert.equal(f.container.querySelector('.gev-temperature-hover'), null);
});

test('hover hides during gestures and touch, cancels stale frames and fully detaches when disabled', (t) => {
  const f = fixture(t);
  f.hover.start();
  for (const hide of [
    () => f.listeners.get('down')(),
    () => f.canvas.dispatchEvent(new Event('pointerleave')),
    () => f.changed(),
    () => window.dispatchEvent(new Event('blur')),
    () => document.dispatchEvent(new Event('visibilitychange')),
    () => f.hover.clear(),
  ]) {
    f.listeners.get('up')();
    f.move();
    f.flush();
    assert.ok(f.store.temperatureHover);
    f.move();
    hide();
    assert.equal(f.store.temperatureHover, null);
    assert.equal(f.frames.size, 0);
  }
  f.move(100, 200, 'touch');
  assert.equal(f.frames.size, 0);
  f.free(false);
  f.move();
  assert.equal(f.frames.size, 0);
  f.free(true);
  f.move();
  f.hover.stop();
  assert.equal(f.frames.size, 0);
  assert.equal(f.listeners.size, 0);
  f.hover.start();
  assert.equal(f.listeners.size, 3);
  f.hover.destroy();
  assert.equal(f.listeners.size, 0);
});

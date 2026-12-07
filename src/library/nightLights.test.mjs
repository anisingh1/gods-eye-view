import assert from 'node:assert/strict';
import test from 'node:test';
import { observerSolarElevation } from '../hudSun.js';
import { bindFakeDraw } from '../testSupport/fakeDrawPort.mjs';
import { fakeGlobePort } from '../testSupport/fakeGlobePort.mjs';
import { LIBRARY_ENTRIES, LIBRARY_LEDGER } from './catalog.js';
import { BLACK_MARBLE_ENTRY as entry } from './blackMarbleEntry.js';
import {
  createGoogleNightLights,
  createNightTileSource,
  maskNightPixels,
} from './nightLights.js';

const complete = { state: 'complete', mapReady: true };
const source = {
  tileTemplate: () => '/tiles/{z}/{x}/{y}',
  tileStatus: async () => complete,
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
const pixels = (width = 360, height = 180) => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).map((_, i) =>
    i % 4 === 3 ? 200 : 80,
  ),
});
const copyImage = async (value) => ({ ...value, close() {} });
const tile = { x: 0, y: 0, level: 0 };
const noon = Date.parse('2026-03-20T12:00:00Z');

test('night mask darkens imagery, clears daylight and feathers only civil twilight across seasons', () => {
  for (const date of [
    '2026-03-20T12:00:00Z',
    '2026-03-20T00:00:00Z',
    '2026-06-21T12:00:00Z',
    '2026-12-21T12:00:00Z',
  ]) {
    const time = Date.parse(date);
    const image = pixels();
    maskNightPixels(image, tile, time);
    let day = 0;
    let night = 0;
    let twilight = 0;
    for (let y = 2; y < image.height; y += 7) {
      const lat =
        (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / image.height))) *
          180) /
        Math.PI;
      for (let x = 1; x < image.width; x += 3) {
        const lon = ((x + 0.5) / image.width) * 360 - 180;
        const elevation = observerSolarElevation(lat, lon, time);
        const offset = (y * image.width + x) * 4;
        assert.deepEqual(
          [...image.data.slice(offset, offset + 3)],
          [41, 41, 41],
        );
        const alpha = image.data[offset + 3];
        if (elevation >= 0) {
          assert.equal(alpha, 0, `${date}: daylight at ${lat},${lon}`);
          day++;
        } else if (elevation <= -6) {
          assert.equal(alpha, 255, `${date}: night at ${lat},${lon}`);
          night++;
        } else if (elevation < -0.5 && elevation > -5.5) {
          assert.ok(alpha > 0 && alpha < 255);
          twilight++;
        }
      }
    }
    assert.ok(day > 0 && night > 0 && twilight > 0);
  }
});

test('missing night pixels become black rather than exposing daytime photography', () => {
  const image = pixels();
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 0;
  maskNightPixels(image, tile, noon);
  const at = 90 * image.width * 4;
  assert.deepEqual([...image.data.slice(at, at + 4)], [0, 0, 0, 255]);
  assert.equal(image.data[(90 * image.width + 180) * 4 + 3], 0);
});

test('adjacent tiles mask the same geographic pixels without a seam', () => {
  const global = pixels(720, 360);
  maskNightPixels(global, tile, noon);
  for (const at of [
    { x: 0, y: 0, level: 1 },
    { x: 1, y: 0, level: 1 },
  ]) {
    const child = pixels(360, 180);
    maskNightPixels(child, at, noon);
    for (let y = 0; y < 180; y++) {
      const row = global.data.slice(
        (y * 720 + at.x * 360) * 4,
        (y * 720 + at.x * 360 + 360) * 4,
      );
      assert.deepEqual(child.data.slice(y * 360 * 4, (y + 1) * 360 * 4), row);
    }
  }
});

test('clock slots reuse/coalesce original tiles, without accumulating the night mask', async (t) => {
  let fetches = 0;
  const original = pixels();
  const frames = createNightTileSource({
    source,
    fetchImpl: async (url) => {
      assert.equal(url, '/tiles/0/0/0');
      fetches++;
      return new Response(new Uint8Array([1]));
    },
    decode: async () => original,
    encode: copyImage,
  });
  t.after(() => frames.destroy());
  const signal = new AbortController().signal;
  const [a, b] = await Promise.all([
    frames.tile({ tile, slot: noon, signal }),
    frames.tile({ tile, slot: noon + 12 * 3600_000, signal }),
  ]);
  assert.equal(fetches, 1);
  assert.notDeepEqual(a.image.data, b.image.data);
  const again = await frames.tile({ tile, slot: noon, signal });
  assert.deepEqual(again.image.data, a.image.data);
  assert.equal(fetches, 1);
  assert.equal(original.data[3], 200);
  assert.equal(frames.slotAt(noon + 45_000), noon);
  assert.deepEqual(frames.prefetch(noon + 45_000), [noon + 60_000]);
});

test('degraded global fallback is retried rather than permanently cached', async (t) => {
  let fetches = 0;
  const frames = createNightTileSource({
    source,
    fetchImpl: async () => {
      fetches++;
      return new Response(new Uint8Array([1]), {
        headers: { 'X-Black-Marble-Degraded': 'true' },
      });
    },
    decode: async () => pixels(2, 2),
    encode: copyImage,
  });
  t.after(() => frames.destroy());
  const request = { tile, slot: noon, signal: new AbortController().signal };
  await frames.tile(request);
  await frames.tile(request);
  assert.equal(fetches, 2);
});

test('tile bursts defer excess work, and switching off aborts outstanding loads', async () => {
  const waits = [];
  const frames = createNightTileSource({
    source,
    fetchImpl: (_url, { signal }) =>
      new Promise((resolve, reject) => {
        waits.push({ resolve, signal });
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
    decode: async () => pixels(2, 2),
    encode: copyImage,
  });
  const signal = new AbortController().signal;
  const requests = Array.from({ length: 8 }, (_, x) =>
    frames.tile({ tile: { x, y: 0, level: 4 }, slot: noon, signal }),
  );
  const settled = Promise.allSettled(requests);
  assert.deepEqual(
    await frames.tile({ tile: { x: 8, y: 0, level: 4 }, slot: noon, signal }),
    { defer: true },
  );
  assert.equal(waits.length, 8);
  frames.destroy();
  assert.ok(waits.every((wait) => wait.signal.aborted));
  assert.ok((await settled).every(({ status }) => status === 'rejected'));
  await assert.rejects(frames.tile({ tile, slot: noon, signal }), {
    name: 'AbortError',
  });
});

function controllerFixture(t, { status = complete, decoded = true } = {}) {
  const viewer = {};
  const globe = fakeGlobePort();
  const { unbind } = bindFakeDraw(viewer, { globe });
  t.after(unbind);
  const add = globe.imagery.add;
  globe.imagery.add = (...args) => {
    const layer = add(...args);
    if (decoded)
      layer.setFrames = (frames, options) => {
        layer.frames = frames;
        layer.frameOptions = options;
      };
    return layer;
  };
  const mapListeners = new Set();
  let map = 'esri-imagery';
  let published;
  const tiles = [];
  const nativeSource = {
    ...source,
    tileStatus: typeof status === 'function' ? status : async () => status,
  };
  const lights = createGoogleNightLights(viewer, {
    source: nativeSource,
    getTileset: () => ({}),
    mapStackController: {
      getActiveId: () => map,
      subscribe: (listener) => {
        mapListeners.add(listener);
        return () => mapListeners.delete(listener);
      },
    },
    requestRender() {},
    publish: (view) => {
      published = view;
    },
    makeTiles: () => {
      const frames = {
        kind: 'decoded',
        destroyed: false,
        destroy() {
          this.destroyed = true;
        },
      };
      tiles.push(frames);
      return frames;
    },
  });
  t.after(() => lights.destroy());
  return {
    viewer,
    globe,
    lights,
    tiles,
    source: nativeSource,
    get published() {
      return published;
    },
    setMap(id) {
      map = id;
      globe.setGlobeVisible(id !== 'photoreal');
      for (const listener of mapListeners) listener();
    },
    mapListeners,
  };
}

test('automatic night lights follow the switch on Google only, including switching maps and cleanup', async (t) => {
  const f = controllerFixture(t);
  f.lights.setEnabled(true);
  await tick();
  assert.equal(f.globe.layers.length, 0, 'Esri is unchanged');
  f.setMap('photoreal');
  await tick();
  assert.equal(f.globe.layers.length, 1);
  assert.equal(f.globe.layers[0].frames, f.tiles[0]);
  assert.deepEqual(f.globe.layers[0].frameOptions, { prefetch: 0 });
  assert.equal(f.globe.layers[0].loadingShade, 'night');
  assert.equal(f.globe.layers[0].alpha, 0.9);
  assert.equal(f.published.message, '', 'no ready caption under Day & Night');
  f.setMap('esri-imagery');
  assert.equal(f.globe.layers.length, 0);
  assert.equal(f.tiles[0].destroyed, true);
  assert.equal(f.published, null);
  f.setMap('photoreal');
  await tick();
  assert.equal(f.globe.layers.length, 1);
  f.lights.setEnabled(false);
  assert.equal(f.globe.layers.length, 0);
  f.lights.setEnabled(true);
  await tick();
  assert.equal(f.globe.layers.length, 1);
  f.lights.destroy();
  assert.equal(f.globe.layers.length, 0);
  assert.equal(f.mapListeners.size, 0);
});

test('Black Marble is an internal source, not a selectable library layer; old share token stays reserved', () => {
  assert.equal(
    LIBRARY_ENTRIES.some(({ id }) => id === entry.id),
    false,
  );
  assert.deepEqual(
    LIBRARY_LEDGER.find(([id]) => id === entry.id),
    [entry.id, '03'],
  );
});

test('a late readiness response cannot reattach night lights after switching off', async (t) => {
  let resolveStatus;
  const f = controllerFixture(t, {
    status: () =>
      new Promise((resolve) => {
        resolveStatus = resolve;
      }),
  });
  f.setMap('photoreal');
  f.lights.setEnabled(true);
  f.lights.setEnabled(false);
  resolveStatus(complete);
  await tick();
  assert.equal(f.globe.layers.length, 0);
  assert.equal(f.published, null);
  assert.equal(f.tiles[0].destroyed, true);
});

test('missing keys/preparation are visible and unsupported decoding never leaks full-world imagery', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const f = controllerFixture(t, { status: { state: 'key-required' } });
  f.setMap('photoreal');
  f.lights.setEnabled(true);
  await tick();
  assert.match(f.published.message, /NASA Earthdata.*POWER UP/);
  assert.equal(f.globe.layers.length, 0);
  const unsupported = controllerFixture(t, { decoded: false });
  unsupported.setMap('photoreal');
  unsupported.lights.setEnabled(true);
  await tick();
  assert.equal(unsupported.globe.layers.length, 0);
  assert.equal(unsupported.published.error, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMaptilerVectorRenderer,
  withoutMapLabels,
} from './maptilerVector.js';
import { maptilerImagerySpec } from './streetMaps.js';

const style = {
  version: 8,
  sources: {
    streets: { type: 'vector', url: 'https://tiles.invalid/tiles.json' },
  },
  layers: [
    {
      id: 'land',
      type: 'background',
      paint: { 'background-color': '#eeeeee' },
    },
    { id: 'roads', type: 'line', source: 'streets', 'source-layer': 'roads' },
    {
      id: 'names',
      type: 'symbol',
      source: 'streets',
      layout: { 'text-field': '{name}' },
    },
    {
      id: 'shields',
      type: 'symbol',
      source: 'streets',
      layout: { 'icon-image': 'shield' },
    },
  ],
};

function fixture({ stall = false } = {}) {
  const maps = [];
  const containers = [];
  const copies = [];
  class Map {
    constructor(options) {
      this.options = options;
      this.listeners = new globalThis.Map();
      this.moves = [];
      maps.push(this);
    }
    on(name, fn) {
      this.listeners.set(name, fn);
    }
    once(name, fn) {
      this.on(name, fn);
    }
    off(name) {
      this.listeners.delete(name);
    }
    jumpTo(view) {
      this.moves.push(view);
    }
    resize() {}
    triggerRepaint() {
      if (!stall) queueMicrotask(() => this.listeners.get('idle')?.());
    }
    getCanvas() {
      return 'vector pixels';
    }
    remove() {
      this.removed = true;
    }
  }
  return {
    options: {
      fetchImpl: async () => Response.json(style),
      loadMap: async () => Map,
      documentRef: {
        createElement(tag) {
          if (tag === 'canvas')
            return { getContext: () => ({ drawImage() {} }) };
          const container = {
            style: {},
            setAttribute() {},
            remove() {
              this.removed = true;
            },
          };
          containers.push(container);
          return container;
        },
        body: { append() {} },
      },
    },
    canvas: {
      width: 256,
      height: 256,
      getContext: () => ({ drawImage: (...args) => copies.push(args) }),
    },
    containers,
    copies,
    maps,
    map: () => maps[0],
  };
}

test('vector style removes every text/icon symbol while retaining road geometry and the original style', () => {
  const result = withoutMapLabels(style);
  assert.deepEqual(
    result.layers.map(({ id }) => id),
    ['land', 'roads'],
  );
  assert.equal(style.layers.length, 4);
  assert.deepEqual(result.sources, style.sources);
});

test('neighbouring tiles share one render and crop distinct quadrants at the correct XYZ scale', async () => {
  const f = fixture({ stall: true });
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  try {
    const first = renderer.draw({ x: 4, y: 4, level: 4 }, f.canvas);
    const second = renderer.draw({ x: 7, y: 4, level: 4 }, f.canvas);
    const third = renderer.draw({ x: 4, y: 7, level: 4 }, f.canvas);
    const fourth = renderer.draw({ x: 7, y: 7, level: 4 }, f.canvas);
    const root = renderer.draw({ x: 0, y: 0, level: 0 }, f.canvas);
    await Promise.resolve();
    assert.equal(f.maps.length, 1);
    assert.equal(f.map().moves.length, 1);
    assert.equal(f.map().moves[0].center[0], -45);
    assert.ok(Math.abs(f.map().moves[0].center[1] - 40.97989806962013) < 1e-9);
    assert.equal(f.map().moves[0].zoom, 3);
    f.map().listeners.get('idle')();
    await Promise.all([first, second, third, fourth]);
    assert.deepEqual(f.copies[0].slice(1), [0, 0, 256, 256, 0, 0, 256, 256]);
    assert.deepEqual(f.copies[1].slice(1), [768, 0, 256, 256, 0, 0, 256, 256]);
    assert.deepEqual(f.copies[2].slice(1), [0, 768, 256, 256, 0, 0, 256, 256]);
    assert.deepEqual(
      f.copies[3].slice(1),
      [768, 768, 256, 256, 0, 0, 256, 256],
    );
    assert.equal(f.map().moves.length, 2);
    assert.deepEqual(f.map().moves[1].center, [0, 0]);
    assert.equal(f.map().moves[1].zoom, -1);
    f.map().listeners.get('idle')();
    await root;
    assert.equal(f.copies.length, 5);
    assert.ok(
      f.map().options.style.layers.every(({ type }) => type !== 'symbol'),
    );
  } finally {
    renderer.destroy();
  }
  assert.ok(f.maps.every((map) => map.removed));
  assert.ok(f.containers.every((container) => container.removed));
});

test('street-map detail is rerendered through XYZ zoom 22 without clamping its view', async () => {
  const f = fixture();
  const spec = maptilerImagerySpec('fixture-key');
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  try {
    for (const level of [20, 22]) {
      assert.ok(spec.maxLevel >= level, 'the globe can request this detail');
      const middle = 2 ** (level - 1);
      await renderer.draw({ x: middle, y: middle, level }, f.canvas);
      const view = f.map().moves.at(-1);
      assert.equal(view.zoom, level - 1);
      assert.ok(
        view.zoom <= f.map().options.maxZoom,
        'MapLibre must not clamp the tile view and paint the wrong bounds',
      );
    }
    assert.equal(
      f.map().moves.length,
      2,
      'fine detail is not a stretched coarse tile',
    );
  } finally {
    renderer.destroy();
    spec.destroy();
  }
});

test('duplicate requests share rendering and revisits copy an owned cached tile without redrawing', async () => {
  const f = fixture();
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  try {
    const tile = { x: 1, y: 1, level: 2 };
    await Promise.all([
      renderer.draw(tile, f.canvas),
      renderer.draw(tile, f.canvas),
    ]);
    await renderer.draw(tile, f.canvas);
    assert.equal(f.maps.length, 1);
    assert.equal(f.map().moves.length, 1);
    assert.equal(f.copies.length, 3);
    assert.equal(f.copies[0][0], f.copies[2][0]);
    assert.notEqual(f.copies[0][0], f.canvas);
  } finally {
    renderer.destroy();
  }
});

test('whole-world overview uses zoom zero and shares its region with coarse detail tiles', async () => {
  const f = fixture();
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  const overview = {
    width: 512,
    height: 512,
    getContext: () => ({ drawImage: (...args) => f.copies.push(args) }),
  };
  try {
    await renderer.drawOverview(overview);
    await renderer.draw({ x: 1, y: 1, level: 1 }, f.canvas);
    assert.equal(f.map().moves.length, 1);
    assert.deepEqual(f.map().moves[0], {
      center: [0, 0],
      zoom: 0,
      bearing: 0,
      pitch: 0,
    });
    assert.deepEqual(f.copies[0].slice(1), [0, 0, 512, 512, 0, 0, 512, 512]);
    assert.deepEqual(
      f.copies[1].slice(1),
      [256, 256, 256, 256, 0, 0, 256, 256],
    );
    assert.equal(f.copies[0][0], f.copies[1][0]);
  } finally {
    renderer.destroy();
  }
  await assert.rejects(renderer.drawOverview(overview), { name: 'AbortError' });
});

test('rendered-tile cache evicts least-recently-used tiles at its memory bound', async () => {
  const f = fixture();
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  const tile = (x) => ({ x: x * 4, y: 0, level: 8 });
  const paints = () => f.maps.reduce((n, map) => n + map.moves.length, 0);
  try {
    for (let x = 0; x < 8; x++) await renderer.draw(tile(x), f.canvas);
    await renderer.draw(tile(0), f.canvas);
    assert.equal(paints(), 8);
    await renderer.draw(tile(8), f.canvas);
    await renderer.draw(tile(0), f.canvas);
    assert.equal(paints(), 9, 'recently used tile retained');
    await renderer.draw(tile(1), f.canvas);
    assert.equal(paints(), 10, 'least recently used tile rendered again');
  } finally {
    renderer.destroy();
  }
});

test('HTTP access failures remain explicit and retain their status', async () => {
  const f = fixture();
  await assert.rejects(
    createMaptilerVectorRenderer('https://maps.invalid/style.json', {
      ...f.options,
      fetchImpl: async () => new Response(null, { status: 403 }),
    }),
    { statusCode: 403 },
  );
});

test('style metadata and renderer loading overlap on first use', async () => {
  const f = fixture();
  let releaseStyle;
  let mapStarted = false;
  const pending = createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    {
      ...f.options,
      fetchImpl: () =>
        new Promise((resolve) => {
          releaseStyle = resolve;
        }),
      loadMap: async () => {
        mapStarted = true;
        return f.options.loadMap();
      },
    },
  );
  await Promise.resolve();
  const overlapped = mapStarted;
  releaseStyle(Response.json(style));
  const renderer = await pending;
  try {
    assert.equal(overlapped, true);
  } finally {
    renderer.destroy();
  }
});

test('destroying a renderer aborts active and queued tiles without leaving its container', async () => {
  const f = fixture({ stall: true });
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  const first = renderer.draw({ x: 0, y: 0, level: 0 }, f.canvas);
  const second = renderer.draw({ x: 0, y: 0, level: 1 }, f.canvas);
  const third = renderer.draw({ x: 1, y: 0, level: 1 }, f.canvas);
  const rejected = Promise.all([
    assert.rejects(first, { name: 'AbortError' }),
    assert.rejects(second, { name: 'AbortError' }),
    assert.rejects(third, { name: 'AbortError' }),
  ]);
  await Promise.resolve();
  renderer.destroy();
  renderer.destroy();
  await rejected;
  assert.ok(f.containers.every((container) => container.removed));
  assert.ok(f.maps.every((map) => map.removed));
  await assert.rejects(renderer.draw({ x: 0, y: 0, level: 0 }, f.canvas), {
    name: 'AbortError',
  });
});

test('vector render failures reach the tile caller without leaking API keys in messages', async () => {
  const f = fixture({ stall: true });
  const renderer = await createMaptilerVectorRenderer(
    'https://maps.invalid/style.json',
    f.options,
  );
  try {
    const pending = renderer.draw({ x: 0, y: 0, level: 0 }, f.canvas);
    await Promise.resolve();
    f.map().listeners.get('error')({
      error: {
        status: 403,
        message:
          'Access denied at https://tiles.invalid/tile.pbf?key=private-fixture',
      },
    });
    await assert.rejects(pending, (error) => {
      assert.equal(error.statusCode, 403);
      assert.match(error.message, /Access denied/);
      assert.ok(!error.message.includes('private-fixture'));
      return true;
    });
  } finally {
    renderer.destroy();
  }
});

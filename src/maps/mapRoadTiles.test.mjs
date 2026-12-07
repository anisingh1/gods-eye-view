import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapRoadTiles } from './mapRoadTiles.js';
import { createStubRenderer } from '../render/stub/index.js';
import { fromDegrees } from '../geo/ellipsoid.js';

const tile = (x) => ({ z: 8, x, y: 100 });
const data = {
  roads: [
    {
      id: 'road',
      positions: [fromDegrees(0, 0), fromDegrees(0.01, 0)],
      widthPx: 1.25,
      mode: 'draped',
      style: { kind: 'solid', color: [1, 0.7, 0.4, 0.85] },
    },
  ],
  labels: [{ id: 'place', title: 'Town', position: fromDegrees(0, 0) }],
};

test('tile cache evicts least-recently-used hidden geometry at its entry limit', () => {
  const renderer = createStubRenderer();
  const cache = createMapRoadTiles(renderer.draw, { id: 'roads', maxTiles: 2 });
  try {
    cache.select([tile(1)]);
    cache.put(tile(1), data);
    const first = renderer.testing.setRecord('roads:8/1/100');
    cache.select([tile(2)]);
    cache.put(tile(2), data);
    cache.select([tile(1)]);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), first);
    cache.select([tile(3)]);
    cache.put(tile(3), data);
    assert.equal(cache.stats().tiles, 2);
    assert.equal(renderer.testing.setRecord('roads:8/2/100'), null);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), first);
    assert.equal(first.show, false);
    cache.select([tile(1), tile(3)]);
    assert.equal(first.show, true);
    assert.equal(cache.labels().length, 2);
  } finally {
    cache.clear();
    assert.equal(renderer.testing.sets().length, 0);
    renderer.destroy();
  }
});

test('cache pressure preserves complete active coverage and trims geometry when it leaves the viewport', () => {
  const renderer = createStubRenderer();
  const probe = createMapRoadTiles(renderer.draw, { id: 'probe' });
  probe.select([tile(1)]);
  probe.put(tile(1), data);
  const bytes = probe.stats().cacheBytes;
  probe.clear();
  const cache = createMapRoadTiles(renderer.draw, {
    id: 'roads',
    maxCacheBytes: bytes,
  });
  try {
    cache.select([tile(1)]);
    cache.put(tile(1), data);
    cache.select([tile(2)]);
    cache.put(tile(2), data);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), null);
    assert(cache.stats().cacheBytes <= bytes);
    cache.select([tile(2), tile(3)]);
    cache.put(tile(3), data);
    assert.equal(cache.stats().tiles, 2);
    assert.equal(cache.labels().length, 2);
    const third = renderer.testing.setRecord('roads:8/3/100');
    assert.equal(renderer.testing.setRecord('roads:8/2/100').show, true);
    assert.equal(third.show, true);
    assert(
      cache.stats().cacheBytes > bytes,
      'active coverage can exceed the reuse target',
    );
    cache.select([tile(3)]);
    assert.equal(renderer.testing.setRecord('roads:8/2/100'), null);
    assert.equal(renderer.testing.setRecord('roads:8/3/100'), third);
    assert.equal(cache.stats().tiles, 1);
    assert(cache.stats().cacheBytes <= bytes);
    cache.select([tile(4)]);
    cache.put(tile(4), {
      ...data,
      roads: [...data.roads, { ...data.roads[0], id: 'second-road' }],
    });
    assert.equal(renderer.testing.setRecord('roads:8/3/100'), null);
    assert.equal(renderer.testing.setRecord('roads:8/4/100').items.size, 2);
    assert(
      cache.stats().cacheBytes > bytes,
      'a large active tile still renders completely',
    );
    cache.select([]);
    assert.deepEqual(cache.stats(), {
      tiles: 0,
      cacheBytes: 0,
      visibleRoads: 0,
    });
    assert.equal(renderer.testing.sets().length, 0);
  } finally {
    cache.clear();
    renderer.destroy();
  }
});

test('the entry target never rejects tiles needed by the current view', () => {
  const renderer = createStubRenderer();
  const cache = createMapRoadTiles(renderer.draw, { id: 'roads', maxTiles: 1 });
  try {
    cache.select([tile(1), tile(2)]);
    cache.put(tile(1), data);
    cache.put(tile(2), data);
    assert.equal(renderer.testing.sets().length, 2);
    assert.equal(cache.labels().length, 2);
    cache.select([tile(2)]);
    assert.equal(cache.stats().tiles, 1);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), null);
    assert.equal(renderer.testing.setRecord('roads:8/2/100').show, true);
  } finally {
    cache.clear();
    renderer.destroy();
  }
});

test('street-map suppression retains data and builds road geometry only when needed', () => {
  const renderer = createStubRenderer();
  const cache = createMapRoadTiles(renderer.draw, { id: 'roads' });
  try {
    cache.showRoads(false);
    cache.select([tile(1)]);
    cache.put(tile(1), data);
    assert.equal(renderer.testing.sets().length, 0);
    assert.equal(cache.labels().length, 1);
    cache.showRoads(true);
    const first = renderer.testing.setRecord('roads:8/1/100');
    assert(first.items.size > 0);
    cache.showRoads(false);
    assert.equal(first.show, false);
    cache.showRoads(true);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), first);
    assert.equal(first.show, true);
  } finally {
    cache.clear();
    renderer.destroy();
  }
});

test('zoom-in pins previous roads and labels until all replacement tiles arrive, even under cache pressure', (t) => {
  const renderer = createStubRenderer();
  const cache = createMapRoadTiles(renderer.draw, { id: 'roads', maxTiles: 1 });
  const parent = tile(1);
  const children = [
    { z: 9, x: 2, y: 200 },
    { z: 9, x: 3, y: 200 },
  ];
  const detail = { ...data, labels: [{ ...data.labels[0], id: 'detail' }] };
  try {
    cache.select([parent]);
    cache.put(parent, data);
    const first = renderer.testing.setRecord('roads:8/1/100');
    assert.deepEqual(cache.select(children, { defer: true }), children);
    assert.equal(first.show, true);
    assert.deepEqual(cache.labels(), data.labels);
    cache.put(children[0], detail);
    assert.equal(first.show, true, 'partial detail must not blank the old LOD');
    assert.deepEqual(cache.labels(), data.labels);
    assert.equal(renderer.testing.setRecord('roads:9/2/200'), null);
    assert.equal(cache.stats().tiles, 2, 'fallback geometry remains pinned');
    cache.put(children[1], detail);
    assert.equal(
      first.show,
      true,
      'completed downloads wait for zoom to settle',
    );
    assert.deepEqual(cache.labels(), data.labels);
    const create = renderer.draw.lines.bind(renderer.draw);
    const failure = t.mock.method(renderer.draw, 'lines', (spec) => {
      if (spec.id === 'roads:9/3/200') throw new Error('replacement failed');
      return create(spec);
    });
    assert.throws(() => cache.select(children), /replacement failed/);
    assert.equal(first.show, true, 'a failed replacement keeps old coverage');
    assert.equal(renderer.testing.setRecord('roads:9/2/200').show, false);
    assert.deepEqual(cache.labels(), data.labels);
    failure.mock.restore();
    cache.select(children);
    assert.equal(renderer.testing.setRecord('roads:8/1/100'), null);
    for (const child of children)
      assert.equal(
        renderer.testing.setRecord(`roads:9/${child.x}/200`).show,
        true,
      );
    assert.deepEqual(cache.labels(), [...detail.labels, ...detail.labels]);
    assert.equal(cache.stats().tiles, 2, 'only active detail remains pinned');
  } finally {
    cache.clear();
    assert.equal(renderer.testing.sets().length, 0);
    renderer.destroy();
  }
});

test('zoom-out retains detailed coverage and reversals reuse it without retaining unrelated areas', () => {
  const renderer = createStubRenderer();
  const cache = createMapRoadTiles(renderer.draw, { id: 'roads' });
  const parent = tile(1);
  const neighbour = tile(2);
  const children = [
    { z: 9, x: 2, y: 200 },
    { z: 9, x: 3, y: 200 },
  ];
  try {
    cache.select(children);
    for (const child of children) cache.put(child, data);
    const first = renderer.testing.setRecord('roads:9/2/200');
    cache.select([parent, neighbour]);
    assert.equal(first.show, true);
    cache.put(parent, data);
    assert.equal(first.show, true);
    assert.equal(cache.labels().length, 2);
    cache.select(children);
    assert.equal(renderer.testing.setRecord('roads:9/2/200'), first);
    assert.equal(first.show, true);
    cache.select([parent]);
    assert.equal(first.show, false);
    assert.equal(renderer.testing.setRecord('roads:8/1/100').show, true);
    cache.select([{ z: 7, x: 20, y: 20 }]);
    assert.equal(renderer.testing.setRecord('roads:8/1/100').show, false);
    assert.deepEqual(cache.labels(), []);
  } finally {
    cache.clear();
    renderer.destroy();
  }
});

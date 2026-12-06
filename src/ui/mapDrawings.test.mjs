import test from 'node:test';
import assert from 'node:assert/strict';
import { circleVertices, createMapDrawings } from './mapDrawings.js';
import { surfaceDistance } from '../geo/geodesic.js';
import { bindRenderer } from '../render/rendererOf.js';
import { composeCatalog, coreTools } from '../tools/index.js';
import { createMcpServer } from '../tools/mcp/index.js';

test('circle boundaries are 200 km away on WGS84, including date-line and polar crossings', () => {
  for (const center of [
    { lat: 31.5, lon: 77 },
    { lat: 0, lon: 179.8 },
    { lat: 89, lon: 45 },
    { lat: -89, lon: -20 },
  ]) {
    const ring = circleVertices(center, 200000);
    assert.deepEqual(ring[0], ring.at(-1));
    for (const point of ring) {
      assert.ok(Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180);
      const radians = (point) => ({
        lat: (point.lat * Math.PI) / 180,
        lon: (point.lon * Math.PI) / 180,
      });
      const distance = surfaceDistance(radians(center), radians(point));
      assert.ok(
        Math.abs(distance - 200000) < 0.02,
        `${JSON.stringify(center)}: ${distance}`,
      );
    }
  }
});

test('MCP drawing validates shape-specific input and never pretends a command has rendered', async () => {
  const catalog = composeCatalog({ tools: coreTools });
  const server = createMcpServer({ catalog });
  const result = await server.handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'draw_map',
      arguments: {
        action: 'upsert',
        shapes: [
          {
            id: 'airport',
            type: 'circle',
            center: { lat: 31, lon: 77 },
            radius_m: 200000,
          },
        ],
      },
    },
  });
  assert.equal(result.result.isError, false);
  assert.equal(result.result.structuredContent.requires_browser_render, true);
  for (const shape of [
    { id: 'bad', type: 'circle', center: { lat: 31, lon: 77 } },
    {
      id: 'bad',
      type: 'circle',
      center: { lat: 91, lon: 77 },
      radius_m: 200000,
    },
    {
      id: 'bad',
      type: 'polygon',
      points: [
        { lat: 0, lon: 0 },
        { lat: 1, lon: 1 },
      ],
    },
    { id: 'bad', type: 'pin', center: { place_id: 'unknown' } },
  ])
    await assert.rejects(
      catalog.call('draw_map', { action: 'upsert', shapes: [shape] }),
      (error) => error.code === 'invalid_arguments',
    );
});

test('drawings upsert, remove and clear independently; invalid batches do not erase existing shapes', () => {
  const viewer = {},
    data = {},
    disposed = [],
    setIds = [],
    frames = [];
  const set = (name) => ({
    set: (items) => {
      data[name] = items;
    },
    dispose: () => disposed.push(name),
  });
  bindRenderer(viewer, {
    draw: {
      icons: ({ id }) => {
        setIds.push(id);
        return set('pins');
      },
      lines: ({ id }) => {
        setIds.push(id);
        return set('lines');
      },
      shapes: ({ id }) => {
        setIds.push(id);
        return set('fills');
      },
    },
    frame: { requestRender() {} },
  });
  const drawings = createMapDrawings({
    viewer,
    framePoints: (points) => frames.push(points),
  });
  drawings.show({
    action: 'upsert',
    shapes: [
      {
        id: 'buffer',
        type: 'circle',
        center: { lat: 31, lon: 77 },
        radius_m: 200000,
      },
      { id: 'pin', type: 'pin', center: { lat: 31, lon: 77 } },
      {
        id: 'line',
        type: 'line',
        points: [
          { lat: 30, lon: 76 },
          { lat: 31, lon: 77 },
        ],
      },
      {
        id: 'polygon',
        type: 'polygon',
        points: [
          { lat: 30, lon: 76 },
          { lat: 31, lon: 77 },
          { lat: 30, lon: 78 },
        ],
      },
    ],
  });
  assert.equal(data.fills.length, 2);
  assert.equal(data.lines.length, 3);
  assert.equal(data.pins.length, 1);
  assert.ok(setIds.every((id) => id.startsWith('user-map:drawings:')));
  assert.ok(frames[0].length > 256);
  drawings.show({
    action: 'upsert',
    frame: false,
    shapes: [
      {
        id: 'buffer',
        type: 'circle',
        center: { lat: 31, lon: 77 },
        radius_m: 100000,
      },
    ],
  });
  assert.equal(data.fills.length, 2);
  assert.equal(frames.length, 1);
  assert.throws(
    () => drawings.show({ action: 'remove', ids: ['pin', 'unknown'] }),
    /No map drawing/,
  );
  assert.equal(data.pins.length, 1);
  drawings.show({ action: 'remove', ids: ['buffer'] });
  assert.equal(data.fills.length, 1);
  drawings.show({ action: 'clear' });
  assert.deepEqual(data, { pins: [], lines: [], fills: [] });
  drawings.destroy();
  assert.equal(disposed.length, 3);
});

test('a renderer failure restores the previous drawing batch and allows retry', () => {
  const viewer = {},
    data = {};
  let fail = false;
  const set = (name) => ({
    set(items) {
      if (name === 'lines' && fail) {
        fail = false;
        throw new Error('Renderer unavailable');
      }
      data[name] = items;
    },
    dispose() {},
  });

  test('the 100-shape limit rejects a whole batch without preventing removal', () => {
    const viewer = {};
    let pins = [];
    const set = { set() {}, dispose() {} };
    bindRenderer(viewer, {
      draw: {
        icons: () => ({
          ...set,
          set: (items) => {
            pins = items;
          },
        }),
        lines: () => set,
        shapes: () => set,
      },
    });
    const drawings = createMapDrawings({ viewer, framePoints() {} });
    for (let i = 0; i < 5; i++)
      drawings.show({
        action: 'upsert',
        shapes: Array.from({ length: 20 }, (_, j) => ({
          id: `pin-${i * 20 + j}`,
          type: 'pin',
          center: { lat: 31, lon: 77 },
        })),
      });
    assert.equal(pins.length, 100);
    assert.throws(
      () =>
        drawings.show({
          action: 'upsert',
          shapes: [
            {
              id: 'overflow',
              type: 'pin',
              center: { lat: 31, lon: 77 },
            },
          ],
        }),
      /limit reached/,
    );
    assert.equal(pins.length, 100);
    drawings.show({ action: 'remove', ids: ['pin-0'] });
    assert.equal(pins.length, 99);
    drawings.destroy();
  });
  bindRenderer(viewer, {
    draw: {
      icons: () => set('pins'),
      lines: () => set('lines'),
      shapes: () => set('fills'),
    },
  });
  const drawings = createMapDrawings({ viewer, framePoints() {} });
  const command = {
    action: 'upsert',
    shapes: [{ id: 'pin', type: 'pin', center: { lat: 31, lon: 77 } }],
  };
  drawings.show(command);
  fail = true;
  assert.throws(
    () => drawings.show({ action: 'clear' }),
    /Renderer unavailable/,
  );
  assert.equal(data.pins.length, 1);
  drawings.show({ action: 'remove', ids: ['pin'] });
  assert.equal(data.pins.length, 0);
  drawings.destroy();
});

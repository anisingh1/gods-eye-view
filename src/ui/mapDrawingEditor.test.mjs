import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMapDrawingEditor,
  drawingCenter,
  moveDrawing,
  resizeDrawing,
} from './mapDrawingEditor.js';
import { circleVertices } from './mapDrawings.js';
import { fromDegrees, toLonLatH } from '../geo/index.js';
import { surfaceDistance } from '../geo/geodesic.js';
import {
  isLeaseCurrent,
  pointerOwner,
  claimPointer,
  releasePointer,
} from '../data/inputOwnership.js';

const circle = {
  id: 'circle',
  type: 'circle',
  center: { lat: 0, lon: 0 },
  radius_m: 100000,
};
const polygon = {
  id: 'square',
  type: 'polygon',
  points: [
    { lat: 0, lon: 179 },
    { lat: 1, lon: 179 },
    { lat: 1, lon: -179 },
    { lat: 0, lon: -179 },
  ],
};
const distance = (a, b) =>
  surfaceDistance(
    { lat: (a.lat * Math.PI) / 180, lon: (a.lon * Math.PI) / 180 },
    { lat: (b.lat * Math.PI) / 180, lon: (b.lon * Math.PI) / 180 },
  );

test('moving and resizing preserve circles and polygon proportions across the date line', () => {
  const center = drawingCenter(polygon);
  assert.ok(Math.abs(center.lon) > 179.9);
  const moved = moveDrawing(polygon, center, { lat: 80, lon: -170 });
  assert.ok(
    moved.points.every(
      (point) => Math.abs(point.lon) <= 180 && Math.abs(point.lat) <= 90,
    ),
  );
  const after = drawingCenter(moved);
  assert.ok(
    Math.abs(after.lat - 80) < 1e-8 && Math.abs(after.lon + 170) < 1e-8,
  );
  const resized = resizeDrawing(
    circle,
    { lat: 0, lon: 0.9 },
    { lat: 0, lon: 1.8 },
  );
  assert.ok(
    Math.abs(resized.radius_m - distance(circle.center, { lat: 0, lon: 1.8 })) <
      0.001,
  );
  assert.equal(
    resizeDrawing(circle, { lat: 0, lon: 0.9 }, { lat: 0, lon: 30 }).radius_m,
    2000000,
  );
  const small = {
    ...polygon,
    points: polygon.points.map((point) => ({
      lat: point.lat,
      lon: point.lon === -179 ? 2 : 0,
    })),
  };
  const c = drawingCenter(small),
    anchor = small.points[0];
  const enlarged = resizeDrawing(small, anchor, { lat: -0.5, lon: -1 });
  const ratios = enlarged.points.map(
    (point, i) => distance(c, point) / distance(c, small.points[i]),
  );
  assert.ok(Math.max(...ratios) - Math.min(...ratios) < 1e-7);
});

function fixture(t) {
  const handlers = [],
    keys = new Map(),
    windowEvents = new Map(),
    shapes = new Map([['circle', structuredClone(circle)]]);
  const errors = [],
    selected = [];
  let cameraHolds = 0,
    clickHolds = 0,
    hit = { set: 'user-map:drawings:fills', meta: { drawingId: 'circle' } };
  const input = {
    onPointer(type, fn, options = {}) {
      const entry = { type, fn, ...options };
      handlers.push(entry);
      return () => handlers.splice(handlers.indexOf(entry), 1);
    },
    suspendCamera() {
      cameraHolds++;
      return () => cameraHolds--;
    },
    suppressStockClicks() {
      clickHolds++;
      return () => clickHolds--;
    },
  };
  const project = (point) => ({ x: point.lon * 100, y: -point.lat * 100 });
  const editor = createMapDrawingEditor({
    viewer: {},
    getShape: (id) => shapes.get(id),
    boundary: (shape) =>
      shape.type === 'circle'
        ? circleVertices(shape.center, shape.radius_m)
        : shape.points,
    select: (id) => selected.push(id),
    update: (shape) => shapes.set(shape.id, shape),
    remove: (id) => shapes.delete(id),
    onError: (error) => errors.push(error.message),
    input,
    query: {
      pick: () => hit,
      project: (position) => project(toLonLatH(position)),
    },
    canvas: { style: {}, focus() {} },
    documentRef: {
      addEventListener: (type, fn) => keys.set(type, fn),
      removeEventListener: (type) => keys.delete(type),
      defaultView: {
        addEventListener: (type, fn) => windowEvents.set(type, fn),
        removeEventListener: (type) => windowEvents.delete(type),
      },
    },
    worldAt: ({ x, y }) => ({ lon: x / 100, lat: -y / 100 }),
  });
  t.after(() => editor.destroy());
  return {
    editor,
    shapes,
    errors,
    selected,
    keys,
    windowEvents,
    get cameraHolds() {
      return cameraHolds;
    },
    get clickHolds() {
      return clickHolds;
    },
    setHit(next) {
      hit = next;
    },
    emit(type, position) {
      const free = pointerOwner() === null;
      for (const entry of [...handlers].filter(
        (entry) => entry.type === type,
      )) {
        if (entry.lease ? !isLeaseCurrent(entry.lease()) : !free) continue;
        entry.fn({ position, screenPosition: position, endPosition: position });
      }
    },
    key(key, target = {}, modifiers = {}) {
      let consumed = false;
      keys.get('keydown')({
        key,
        target,
        ...modifiers,
        preventDefault() {
          consumed = true;
        },
        stopImmediatePropagation() {},
      });
      return consumed;
    },
  };
}

test('mouse selects and moves the center, drags edges to resize, and gives the camera back', (t) => {
  const f = fixture(t);
  f.emit('down', { x: 0, y: 0 });
  assert.equal(f.selected.at(-1), 'circle');
  assert.equal(f.cameraHolds, 1);
  f.emit('move', { x: 30, y: 0 });
  f.emit('up', { x: 30, y: 0 });
  assert.ok(Math.abs(f.shapes.get('circle').center.lon - 0.3) < 1e-8);
  assert.equal(f.shapes.get('circle').radius_m, 100000);
  assert.equal(f.cameraHolds, 0);
  const c = f.shapes.get('circle'),
    ring = circleVertices(c.center, c.radius_m),
    east = ring[64];
  f.emit('down', { x: east.lon * 100, y: -east.lat * 100 });
  f.emit('move', {
    x: (c.center.lon + (east.lon - c.center.lon) * 2) * 100,
    y: 0,
  });
  f.emit('up', { x: 200, y: 0 });
  assert.ok(Math.abs(f.shapes.get('circle').radius_m - 200000) < 0.02);
  assert.deepEqual(f.errors, []);
  f.editor.clearSelection();
  assert.equal(f.clickHolds, 0);
  assert.equal(pointerOwner(), null);
});

test('keyboard arrows move selection, Delete removes it, and typing never edits a drawing', (t) => {
  const f = fixture(t);
  f.emit('down', { x: 0, y: 0 });
  f.emit('up', { x: 0, y: 0 });
  assert.equal(f.key('ArrowRight'), true);
  assert.ok(Math.abs(f.shapes.get('circle').center.lon - 0.1) < 1e-8);
  assert.equal(f.key('ArrowUp'), true);
  assert.ok(f.shapes.get('circle').center.lat > 0);
  assert.equal(f.key('Delete', { closest: () => ({}) }), false);
  assert.equal(f.key('ArrowRight', {}, { ctrlKey: true }), false);
  assert.equal(f.shapes.size, 1);
  assert.equal(f.key('Delete'), true);
  assert.equal(f.shapes.size, 0);
  assert.equal(pointerOwner(), null);
});

test('blur, ownership loss, errors and teardown release drag controls', (t) => {
  const f = fixture(t);
  f.emit('down', { x: 0, y: 0 });
  f.windowEvents.get('blur')();
  assert.equal(f.cameraHolds, 0);
  f.emit('down', { x: 0, y: 0 });
  const other = claimPointer('other-editor');
  assert.equal(f.cameraHolds, 0);
  assert.equal(f.clickHolds, 0);
  assert.equal(f.selected.at(-1), null);
  releasePointer(other);
  f.emit('down', { x: 0, y: 0 });
  f.editor.destroy();
  assert.equal(f.cameraHolds, 0);
  assert.equal(f.keys.size, 0);
  assert.equal(pointerOwner(), null);
});

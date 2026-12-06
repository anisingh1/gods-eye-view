import {
  claimPointer,
  releasePointer,
  pickGroundPosition,
  inputFor,
} from '../input/dispatcher.js';
import { canvasOf, findQuery } from '../render/rendererOf.js';
import {
  fromDegrees,
  toLonLatH,
  cross,
  dot,
  magnitude,
  normalize,
  fromAxisAngle,
  toAxes,
} from '../geo/index.js';
import { geodesicDestination, geodesicInverse } from '../geo/geodesic.js';
import { USER_DRAWINGS_ID } from './userMapLayer.js';

const radians = Math.PI / 180;
const wrap = (lon) => ((lon + 540) % 360) - 180;
const normal = ({ lon, lat }) => ({
  x: Math.cos(lat * radians) * Math.cos(lon * radians),
  y: Math.cos(lat * radians) * Math.sin(lon * radians),
  z: Math.sin(lat * radians),
});
const geographic = (v) => ({
  lon: wrap(Math.atan2(v.y, v.x) / radians),
  lat: Math.atan2(v.z, Math.hypot(v.x, v.y)) / radians,
});
const inverse = (a, b) =>
  geodesicInverse(
    a.lon * radians,
    a.lat * radians,
    b.lon * radians,
    b.lat * radians,
  );
const destination = (a, heading, distance) => {
  const point = geodesicDestination(
    a.lon * radians,
    a.lat * radians,
    heading,
    distance,
  );
  return { lon: wrap(point.lon / radians), lat: point.lat / radians };
};

export function drawingCenter(shape) {
  if (shape.center) return shape.center;
  const sum = shape.points
    .map(normal)
    .reduce((a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }), {
      x: 0,
      y: 0,
      z: 0,
    });
  if (magnitude(sum) < 1e-10)
    throw new Error('Cannot edit a shape with an antipodal center');
  return geographic(normalize(sum));
}

/** A globe rotation avoids longitude jumps and clamping vertices at the poles. */
export function moveDrawing(shape, from, to) {
  const a = normal(from),
    b = normal(to),
    axis = cross(a, b);
  if (magnitude(axis) < 1e-12) {
    if (dot(a, b) < 0) throw new Error('Move the drawing in smaller steps');
    return shape;
  }
  const axes = toAxes(
    fromAxisAngle(axis, Math.atan2(magnitude(axis), dot(a, b))),
  );
  const move = (point) => {
    const n = normal(point);
    return geographic({
      x: axes.x.x * n.x + axes.y.x * n.y + axes.z.x * n.z,
      y: axes.x.y * n.x + axes.y.y * n.y + axes.z.y * n.z,
      z: axes.x.z * n.x + axes.y.z * n.y + axes.z.z * n.z,
    });
  };
  return shape.center
    ? { ...shape, center: move(shape.center) }
    : { ...shape, points: shape.points.map(move) };
}

export function resizeDrawing(shape, anchor, point) {
  if (shape.type === 'pin') return shape;
  const center = drawingCenter(shape),
    distance = inverse(center, point).distance;
  if (shape.type === 'circle')
    return { ...shape, radius_m: Math.max(1, Math.min(2000000, distance)) };
  const original = inverse(center, anchor).distance;
  if (original < 0.01)
    throw new Error('Drag near the edge to resize this drawing');
  const radials = shape.points.map((vertex) => inverse(center, vertex));
  const ratio = Math.max(
    0.001,
    Math.min(
      distance / original,
      10000000 / Math.max(...radials.map((radial) => radial.distance)),
    ),
  );
  return {
    ...shape,
    points: radials.map((radial) => {
      return destination(center, radial.startHeading, radial.distance * ratio);
    }),
  };
}

function segmentDistance(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
    ),
  );
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function createMapDrawingEditor({
  viewer,
  getShape,
  boundary,
  select,
  update,
  remove,
  onError,
  input = inputFor(viewer),
  query = findQuery(viewer),
  canvas = canvasOf(viewer),
  documentRef = canvas?.ownerDocument,
  worldAt = (position) => {
    const world = pickGroundPosition(viewer, position);
    return world && toLonLatH(world);
  },
}) {
  let selectedId = null,
    drag = null,
    lease = null,
    releaseCamera = null,
    releaseClicks = null;
  let destroyed = false;
  const windowRef = documentRef?.defaultView;
  const cursor = canvas?.style?.cursor || '';
  const tabIndex = canvas?.getAttribute?.('tabindex');
  if (canvas && tabIndex === null) canvas.setAttribute('tabindex', '0');
  function endDrag() {
    drag = null;
    releaseCamera?.();
    releaseCamera = null;
    if (canvas) canvas.style.cursor = cursor;
  }
  function choose(id) {
    endDrag();
    if (id === selectedId) return;
    if (!id) {
      releaseClicks?.();
      releaseClicks = null;
      releasePointer(lease);
      lease = null;
    } else if (!lease) {
      lease = claimPointer('mcp-drawings', { onLost: () => choose(null) });
      releaseClicks = input.suppressStockClicks();
    }
    selectedId = id;
    select(id);
  }
  function safely(action) {
    try {
      action();
    } catch (error) {
      endDrag();
      onError(error);
    }
  }
  function hitAt(position) {
    const hit = query.pick(position.x, position.y, {
      width: 24,
      height: 24,
      purpose: 'select',
    });
    return hit?.set?.startsWith(`${USER_DRAWINGS_ID}:`) &&
      getShape(hit.meta?.drawingId)
      ? hit
      : null;
  }
  function nearEdge(shape, position) {
    if (shape.type === 'pin') return false;
    const ring = boundary(shape);
    const points = (shape.type === 'polygon' ? [...ring, ring[0]] : ring).map(
      ({ lon, lat }) => query.project(fromDegrees(lon, lat)),
    );
    if (shape.type === 'line')
      return [points[0], points.at(-1)].some(
        (point) =>
          point && Math.hypot(position.x - point.x, position.y - point.y) <= 12,
      );
    return points.some(
      (point, i) =>
        i > 0 &&
        point &&
        points[i - 1] &&
        segmentDistance(position, points[i - 1], point) <= 12,
    );
  }
  function down(event) {
    if (drag) return;
    safely(() => {
      const hit = hitAt(event.position);
      if (!hit) return;
      const point = worldAt(event.position);
      if (!point) throw new Error('Drag on the ground to edit a drawing');
      const id = hit.meta.drawingId;
      choose(id);
      canvas?.focus?.({ preventScroll: true });
      const shape = getShape(id);
      drag = {
        shape,
        anchor: point,
        screen: event.position,
        resize: hit.meta.handle === true || nearEdge(shape, event.position),
        moved: false,
      };
      releaseCamera = input.suspendCamera('mcp-drawings');
      if (canvas)
        canvas.style.cursor = drag.resize ? 'nwse-resize' : 'grabbing';
    });
  }
  function move(event) {
    if (!drag) return;
    safely(() => {
      const point = worldAt(event.endPosition);
      if (!point) return; // Crossing the sky keeps the last valid ground position.
      if (
        !drag.moved &&
        Math.hypot(
          event.endPosition.x - drag.screen.x,
          event.endPosition.y - drag.screen.y,
        ) < 3
      )
        return;
      drag.moved = true;
      update(
        drag.resize
          ? resizeDrawing(drag.shape, drag.anchor, point)
          : moveDrawing(drag.shape, drag.anchor, point),
      );
    });
  }
  function click(event) {
    safely(() => {
      const hit = hitAt(event.screenPosition);
      if (!hit) choose(null);
      else if (hit.meta.drawingId !== selectedId) choose(hit.meta.drawingId);
    });
  }
  function key(event) {
    const target = event.target;
    if (
      !selectedId ||
      event.isComposing ||
      target?.isContentEditable ||
      target?.closest?.(
        'input, textarea, select, button, dialog, [role="textbox"], [role="dialog"]',
      ) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    if (
      ![
        'Delete',
        'Backspace',
        'Escape',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
      ].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    safely(() => {
      if (event.key === 'Escape') return choose(null);
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const id = selectedId;
        choose(null);
        remove(id);
        return;
      }
      endDrag();
      const shape = getShape(selectedId),
        center = drawingCenter(shape);
      const screen = query.project(fromDegrees(center.lon, center.lat));
      if (!screen)
        throw new Error(
          'Bring the selected drawing into view before moving it',
        );
      const offset = {
        ArrowUp: [0, -10],
        ArrowDown: [0, 10],
        ArrowLeft: [-10, 0],
        ArrowRight: [10, 0],
      }[event.key];
      const step = event.shiftKey ? 5 : 1;
      const from = worldAt(screen),
        to = worldAt({
          x: screen.x + offset[0] * step,
          y: screen.y + offset[1] * step,
        });
      if (!from || !to)
        throw new Error(
          'Bring the selected drawing onto the map before moving it',
        );
      update(moveDrawing(shape, from, to));
    });
  }
  const held = { lease: () => lease };
  const offs = [
    input.onPointer('down', down, held),
    input.onPointer('down', down),
    input.onPointer('move', move, held),
    input.onPointer('up', endDrag, held),
    input.onPointer('click', click, held),
  ];
  documentRef?.addEventListener('keydown', key, true);
  windowRef?.addEventListener('blur', endDrag);
  return {
    clearSelection: () => choose(null),
    reconcile() {
      if (selectedId && !getShape(selectedId)) choose(null);
    },
    destroy() {
      if (destroyed) return;
      choose(null);
      destroyed = true;
      offs.forEach((off) => off());
      documentRef?.removeEventListener('keydown', key, true);
      windowRef?.removeEventListener('blur', endDrag);
      if (canvas && tabIndex === null) canvas.removeAttribute('tabindex');
    },
  };
}

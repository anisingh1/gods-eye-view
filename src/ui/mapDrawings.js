import { drawOf, findFrame, canvasOf } from '../render/rendererOf.js';
import { fromDegrees } from '../geo/index.js';
import { geodesicDestination } from '../geo/geodesic.js';
import { hexColor } from '../render/color.js';
import { validateMapDrawing } from '../tools/queries/drawing.js';
import { createMapDrawingEditor } from './mapDrawingEditor.js';
import { USER_DRAWINGS_ID } from './userMapLayer.js';

/** Boundary vertices lie at the requested WGS84 surface distance, not a screen radius. */
export function circleVertices({ lat, lon }, radiusM) {
  const radians = Math.PI / 180;
  const ring = Array.from({ length: 256 }, (_, i) => {
    const point = geodesicDestination(
      lon * radians,
      lat * radians,
      (i * 2 * Math.PI) / 256,
      radiusM,
    );
    return {
      lon: ((point.lon / radians + 540) % 360) - 180,
      lat: point.lat / radians,
    };
  });
  return [...ring, { ...ring[0] }];
}

/** Drawings belong to this page, independently of changing search-result pins. */
export function createMapDrawings({
  viewer,
  framePoints,
  input,
  onChange = () => {},
  onError = (error) => console.error('Map drawing edit failed', error),
}) {
  let shapes = new Map();
  let sets = null;
  let editor = null;
  let selectedId = null;
  let destroyed = false;
  let rendered = { pins: [], lines: [], fills: [] };
  const boundary = (shape) =>
    shape.type === 'circle'
      ? circleVertices(shape.center, shape.radius_m)
      : shape.points;
  function publish(error = '') {
    onChange({
      count: shapes.size,
      selectedId,
      selectedShape: shapes.get(selectedId) ?? null,
      error,
    });
  }
  function show(command) {
    if (destroyed) throw new Error('The map drawing layer has been disposed');
    validateMapDrawing(command);
    const next = new Map(command.action === 'clear' ? [] : shapes);
    if (command.action === 'remove') {
      for (const id of command.ids) {
        if (!next.has(id)) throw new Error(`No map drawing with ID "${id}"`);
        next.delete(id);
      }
    } else if (command.action === 'upsert')
      for (const shape of command.shapes) next.set(shape.id, shape);
    if (next.size > 100)
      throw new Error(
        'Map drawing limit reached (100); remove drawings before adding more',
      );
    const lines = [],
      fills = [],
      pins = [],
      framing = [];
    for (const shape of next.values()) {
      const color = shape.color || '#4285f4';
      const selected = shape.id === selectedId;
      const ring =
        shape.type === 'circle'
          ? circleVertices(shape.center, shape.radius_m)
          : shape.points;
      const meta = {
        id: shape.id,
        drawingId: shape.id,
        label: shape.label || shape.id,
      };
      const renderId = `${USER_DRAWINGS_ID}:${shape.id}`;
      if (shape.type === 'pin') {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="42"><path d="M16 40S2 24 2 16a14 14 0 1 1 28 0c0 8-14 24-14 24Z" fill="${color}" stroke="white" stroke-width="2"/></svg>`;
        pins.push({
          id: renderId,
          pos: fromDegrees(shape.center.lon, shape.center.lat),
          image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          size: selected ? [40, 52] : [32, 42],
          anchor: 'bottom',
          height: 'clampGround',
          disableDepthTest: Infinity,
          meta,
        });
        if (command.shapes?.some((entry) => entry.id === shape.id))
          framing.push(pins.at(-1).pos);
        continue;
      }
      const closed = shape.type !== 'line';
      const vertices =
        closed && shape.type !== 'circle' ? [...ring, ring[0]] : ring;
      const positions = vertices.map(({ lat, lon }) => fromDegrees(lon, lat));
      lines.push({
        id: renderId,
        positions,
        mode: 'draped',
        clampTo: 'both',
        widthPx: selected ? 5 : 3,
        style: { kind: 'solid', color: hexColor(selected ? '#ffffff' : color) },
        meta,
      });
      if (closed)
        fills.push({
          id: renderId,
          geometry: { kind: 'polygon', rings: [ring] },
          fill: hexColor(color, selected ? 0.22 : 0.12),
          height: 'clampGround',
          clampTo: 'both',
          meta,
        });
      if (selected) {
        const handles =
          shape.type === 'circle'
            ? [ring[0], ring[64], ring[128], ring[192]]
            : ring;
        const svg =
          '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><rect x="1" y="1" width="12" height="12" rx="2" fill="white" stroke="#4285f4" stroke-width="2"/></svg>';
        handles.forEach((point, i) =>
          pins.push({
            id: `${renderId}:handle:${i}`,
            pos: fromDegrees(point.lon, point.lat),
            image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
            size: [14, 14],
            anchor: 'center',
            height: 'clampGround',
            disableDepthTest: Infinity,
            meta: { ...meta, handle: true },
          }),
        );
      }
      if (command.shapes?.some((entry) => entry.id === shape.id))
        framing.push(...positions);
    }
    if (!sets) {
      const draw = drawOf(viewer);
      const allocated = {};
      try {
        allocated.pins = draw.icons({
          id: `${USER_DRAWINGS_ID}:pins`,
          clampTo: 'both',
          pickable: true,
        });
        allocated.lines = draw.lines({
          id: `${USER_DRAWINGS_ID}:lines`,
          pickable: true,
        });
        allocated.fills = draw.shapes({
          id: `${USER_DRAWINGS_ID}:fills`,
          pickable: true,
        });
        sets = allocated;
      } catch (error) {
        for (const set of Object.values(allocated)) set.dispose();
        throw error;
      }
    }
    try {
      sets.pins.set(pins);
      sets.lines.set(lines);
      sets.fills.set(fills);
    } catch (error) {
      try {
        for (const [name, items] of Object.entries(rendered))
          sets[name].set(items);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          'Map drawing failed and previous drawings could not be restored',
        );
      }
      throw error;
    }
    rendered = { pins, lines, fills };
    shapes = next;
    if (!editor && canvasOf(viewer)?.addEventListener) {
      editor = createMapDrawingEditor({
        viewer,
        input: input?.(viewer),
        boundary,
        getShape: (id) => shapes.get(id),
        select(id) {
          selectedId = id;
          if (shapes.size)
            show({
              action: 'upsert',
              shapes: [shapes.values().next().value],
              frame: false,
            });
          else publish();
        },
        update: (shape) =>
          show({ action: 'upsert', shapes: [shape], frame: false }),
        remove: (id) => show({ action: 'remove', ids: [id] }),
        onError: (error) => {
          publish(error.message);
          onError(error);
        },
      });
    }
    if (selectedId && !shapes.has(selectedId)) selectedId = null;
    editor?.reconcile();
    publish();
    findFrame(viewer)?.requestRender('mcp-drawings');
    if (command.action === 'upsert' && command.frame !== false)
      framePoints(framing);
  }
  return {
    show,
    clear() {
      editor?.clearSelection();
      show({ action: 'clear' });
    },
    destroy() {
      if (destroyed) return;
      editor?.destroy();
      destroyed = true;
      for (const set of Object.values(sets || {})) set.dispose();
      shapes.clear();
      selectedId = null;
      publish();
    },
  };
}

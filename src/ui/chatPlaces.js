import { drawOf, cameraOf, canvasOf, findFrame } from '../render/rendererOf.js';
import { inputFor } from '../input/dispatcher.js';
import { fromDegrees } from '../geo/index.js';
import { rangeForBoundingSphere } from '../data/cameraFraming.js';
import {
  registerEntityContext,
  removeEntityContextsForLayer,
} from '../data/contextStore.js';
import {
  registerPickOwner,
  unregisterPickOwner,
  clickCard,
} from '../data/pickRegistry.js';
import { isTrackingSelectionGesture } from '../data/trackingClickGesture.js';
import { hexColor } from '../render/color.js';
import { createMapDrawings } from './mapDrawings.js';

const LAYER_ID = 'chat-places';

function markerImage(number) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="42" viewBox="0 0 32 42">' +
    '<path d="M16 40S2 24 2 16a14 14 0 1 1 28 0c0 8-14 24-14 24Z" fill="#e5484d" stroke="white" stroke-width="2"/>' +
    `<text x="16" y="21" text-anchor="middle" fill="white" font-family="sans-serif" font-size="15" font-weight="bold">${number}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Session-owned search pins; source records, not model prose, supply every card. */
export function createChatPlaces({
  viewer,
  contextCard,
  navigate = (fly) => fly(),
  input = inputFor,
  onDrawingChange,
  onDrawingError,
}) {
  let markers = null;
  let route = null;
  const records = new Map();
  const drawings = createMapDrawings({
    viewer,
    framePoints,
    input,
    onChange: onDrawingChange,
    onError: onDrawingError,
  });
  registerPickOwner(LAYER_ID, (id) => records.has(id));
  const offClick = input(viewer).onClick((event) => {
    if (!isTrackingSelectionGesture(event.gesture) || clickCard(event)) return;
    const hit = event.topHit ?? event.hit;
    const record = records.get(hit?.id);
    if (!record) return;
    contextCard.show({
      layerId: LAYER_ID,
      id: record.id,
      label: record.label,
      lat: record.latitude,
      lon: record.longitude,
    });
  });
  function clear() {
    contextCard.clear(LAYER_ID);
    markers?.clear();
    route?.clear();
    records.clear();
    removeEntityContextsForLayer(LAYER_ID);
  }
  function show(result, { signal } = {}) {
    signal?.throwIfAborted();
    if (result?.tool === 'draw_map') {
      const { requires_browser_render, ...command } = result.data;
      drawings.show(command);
      return;
    }
    if (result?.tool === 'plan_route') {
      const path = result.data?.path_lon_lat;
      if (
        !Array.isArray(path) ||
        path.length < 2 ||
        path.length > 100 ||
        path.some(
          (point) =>
            !Array.isArray(point) ||
            point.length !== 2 ||
            !Number.isFinite(point[0]) ||
            Math.abs(point[0]) > 180 ||
            !Number.isFinite(point[1]) ||
            Math.abs(point[1]) > 90,
        )
      )
        throw new Error('Invalid map route results');
      const points = path.map(([lon, lat]) => fromDegrees(lon, lat));
      route ??= drawOf(viewer).lines({ id: 'chat-route', pickable: false });
      route.upsert([
        {
          id: 'chat-route:path',
          positions: points,
          widthPx: 7,
          mode: 'draped',
          clampTo: 'both',
          style: {
            kind: 'solid',
            color: hexColor('#4285f4'),
            outline: { color: hexColor('#ffffff'), widthPx: 1.5 },
          },
        },
      ]);
      findFrame(viewer)?.requestRender('chat-route');
      framePoints(points);
      return;
    }
    const rows = result?.data?.rows;
    if (
      !['search_places', 'places_nearby'].includes(result?.tool) ||
      !Array.isArray(rows) ||
      rows.length > 20 ||
      rows.some(
        (row) =>
          !row ||
          typeof row.name !== 'string' ||
          !Number.isFinite(row.lat) ||
          !Number.isFinite(row.lon) ||
          Math.abs(row.lat) > 90 ||
          Math.abs(row.lon) > 180,
      )
    )
      throw new Error('Invalid map place results');
    clear();
    markers ??= drawOf(viewer).icons({
      id: LAYER_ID,
      horizonCull: true,
      clampTo: 'both',
    });
    const points = [];
    const items = rows.map((row, index) => {
      const id = `${LAYER_ID}:${row.id || index}`;
      const carrier = {};
      const record = registerEntityContext(carrier, {
        id,
        layerId: LAYER_ID,
        layerName: 'Google Places',
        label: row.name,
        latitude: row.lat,
        longitude: row.lon,
        source: 'Google Places',
        properties: {
          name: row.name,
          address: row.address,
          category: row.type?.replaceAll('_', ' '),
          distance_m: row.distance_m,
        },
      });
      records.set(id, record);
      const pos = fromDegrees(row.lon, row.lat);
      points.push(pos);
      return {
        id,
        pos,
        image: markerImage(index + 1),
        size: [32, 42],
        anchor: 'bottom',
        height: 'clampGround',
        disableDepthTest: Infinity,
      };
    });
    markers.upsert(items);
    findFrame(viewer)?.requestRender('chat-places');
    framePoints(points);
  }
  function framePoints(points) {
    if (!points.length) return;
    const center = { x: 0, y: 0, z: 0 };
    for (const point of points)
      for (const axis of ['x', 'y', 'z'])
        center[axis] += point[axis] / points.length;
    const radius = Math.max(
      100,
      ...points.map((point) =>
        Math.hypot(point.x - center.x, point.y - center.y, point.z - center.z),
      ),
    );
    const camera = cameraOf(viewer);
    const pose = camera.pose();
    let range = Math.max(1500, rangeForBoundingSphere(viewer, radius));
    const canvas = canvasOf(viewer);
    const viewport = canvas?.getBoundingClientRect();
    const chat = canvas?.ownerDocument.getElementById('gev-chat-panel');
    if (
      viewport?.height &&
      chat &&
      !chat.hidden &&
      chat.checkVisibility?.() !== false
    ) {
      const chatTop = chat.getBoundingClientRect().top;
      const halfHeight = viewport.height / 2;
      const visibleHalfHeight = chatTop - viewport.top - halfHeight - 56;
      if (visibleHalfHeight > 0) {
        const angle = Math.atan(
          Math.tan(pose.fovy / 2) * Math.min(1, visibleHalfHeight / halfHeight),
        );
        range = Math.max(range, radius / Math.sin(angle));
      }
    }
    navigate(() =>
      camera.flyToBounds(
        { center, radius },
        {
          offset: {
            heading: pose.heading,
            pitch: pose.pitch,
            range,
          },
          durationS: 1.5,
          onComplete: () => {
            const arrived = camera.pose();
            if (Math.abs(arrived.pitch - pose.pitch) > 1e-10)
              camera.setView({
                orientation: {
                  heading: arrived.heading,
                  pitch: pose.pitch,
                  roll: arrived.roll,
                },
              });
          },
        },
      ),
    );
  }
  return {
    show,
    clearDrawings: () => drawings.clear(),
    destroy() {
      offClick();
      clear();
      markers?.dispose();
      route?.dispose();
      drawings.destroy();
      unregisterPickOwner(LAYER_ID);
    },
  };
}

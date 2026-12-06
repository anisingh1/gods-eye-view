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
import { createUserMapLayer, USER_MAP_LAYER_ID } from './userMapLayer.js';

const LAYER_ID = 'chat-places';

const PLACE_SYMBOLS = {
  airport:
    '<path d="M11 3Q12 1 13 3L14 9L21 14V16L14 13L13 19L16 21V22L12 21L8 22V21L11 19L10 13L3 16V14L10 9Z" fill="white" stroke="none"/>',
  rail: '<rect x="4" y="3" width="16" height="14" rx="3"/><rect x="7" y="6" width="10" height="5"/><path d="M8 17L5 21M16 17L19 21"/><circle cx="8" cy="14" r="1" fill="white"/><circle cx="16" cy="14" r="1" fill="white"/>',
  bus: '<rect x="5" y="3" width="14" height="16" rx="2"/><rect x="7" y="6" width="10" height="5"/><path d="M8 19V21M16 19V21M8 15H9M15 15H16"/>',
  ferry:
    '<path d="M3 15L12 20L21 15M5 15V10H19V15M9 10V5H15V10M3 22Q6 19 9 22T15 22T21 22"/>',
  hotel:
    '<path d="M3 20V6M3 16H21V20M3 12H21V16M10 12V8H18Q21 8 21 11V12"/><circle cx="6.5" cy="9" r="2"/>',
  restaurant:
    '<path d="M4 3V8Q4 11 7 11Q10 11 10 8V3M7 3V21M18 3Q14 5 14 12H18M18 3V21"/>',
  cafe: '<rect x="3" y="7" width="14" height="11" rx="2"/><path d="M17 8H19C23 8 23 14 19 14H17M4 21H16M7 3V4M12 3V4"/>',
  medical:
    '<path d="M9 3H15V9H21V15H15V21H9V15H3V9H9Z" fill="white" stroke="none"/>',
  park: '<path d="M12 2L5 11H8L3 17H10V22H14V17H21L16 11H19Z" fill="white" stroke="none"/>',
  shop: '<rect x="4" y="8" width="16" height="13" rx="2"/><path d="M8 8V6A4 4 0 0 1 16 6V8"/>',
  landmark: '<path d="M2 8L12 2L22 8ZM5 11V18M12 11V18M19 11V18M3 21H21"/>',
  parking: '<path d="M8 21V3H14A6 6 0 0 1 14 15H8"/>',
  generic: '<circle cx="12" cy="12" r="4" fill="white" stroke="none"/>',
};
const PLACE_TYPES = [
  { pattern: /\bairport$|^airstrip$/, kind: 'airport' },
  {
    pattern: /^(train|railway|subway|metro|light rail) station$/,
    kind: 'rail',
  },
  { pattern: /^bus (station|terminal|stop)$/, kind: 'bus' },
  { pattern: /^ferry (terminal|station)$/, kind: 'ferry' },
  {
    pattern: /^(hotel|lodging|motel|hostel|guest house|bed and breakfast)$/,
    kind: 'hotel',
  },
  { pattern: /\brestaurant$/, kind: 'restaurant' },
  { pattern: /^(cafe|coffee shop)$/, kind: 'cafe' },
  { pattern: /^(hospital|pharmacy|medical clinic|doctor)$/, kind: 'medical' },
  { pattern: /^(park|national park|garden|botanical garden)$/, kind: 'park' },
  { pattern: /\bstore$|^(shopping mall|supermarket)$/, kind: 'shop' },
  {
    pattern:
      /^(museum|monument|historical landmark|library|school|university|bank)$/,
    kind: 'landmark',
  },
  { pattern: /^parking$/, kind: 'parking' },
];
const markerImages = new Map();

function markerImage(category) {
  const type =
    typeof category === 'string'
      ? category.trim().toLowerCase().replaceAll('_', ' ')
      : '';
  const kind =
    PLACE_TYPES.find(({ pattern }) => pattern.test(type))?.kind || 'generic';
  if (markerImages.has(kind)) return markerImages.get(kind);
  // The atlas rasterizes SVG at its intrinsic size; retain 3x pixels for HiDPI.
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="126" viewBox="0 0 32 42">' +
    '<path d="M16 40S2 24 2 16a14 14 0 1 1 28 0c0 8-14 24-14 24Z" fill="#e5484d" stroke="white" stroke-width="2"/>' +
    `<g transform="translate(6 6) scale(0.8333333333)" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PLACE_SYMBOLS[kind]}</g></svg>`;
  const image = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  markerImages.set(kind, image);
  return image;
}

/** Session-owned search pins; source records, not model prose, supply every card. */
export function createChatPlaces({
  viewer,
  contextCard,
  navigate = (fly) => fly(),
  input = inputFor,
  onDrawingChange,
  onDrawingError,
  loadTransportDetails = null,
}) {
  let markers = null;
  let route = null;
  let drawingState = {
    count: 0,
    selectedId: null,
    selectedShape: null,
    error: '',
  };
  const enrichments = new Map();
  const records = new Map();
  const userLayer = createUserMapLayer({
    onChange: (state) => onDrawingChange?.({ ...drawingState, ...state }),
  });
  const placeContent = userLayer.register('places', { clear: clearPlaces });
  const routeContent = userLayer.register('route', { clear: clearRoute });
  const drawingContent = userLayer.register('drawings', {
    clear() {
      if (drawingState.count) drawings.clear();
      else {
        drawingState = { ...drawingState, error: '' };
        drawingContent.publish(drawingState);
      }
    },
  });
  const drawings = createMapDrawings({
    viewer,
    framePoints,
    input,
    onChange(state) {
      drawingState = state;
      drawingContent.publish(state);
    },
    onError: onDrawingError,
  });
  registerPickOwner(LAYER_ID, (id) => records.has(id));
  const offClick = input(viewer).onClick((event) => {
    if (!isTrackingSelectionGesture(event.gesture) || clickCard(event)) return;
    const hit = event.topHit ?? event.hit;
    if (!records.has(hit?.id)) return;
    const record = records.get(hit.id);
    open(record);
  });
  function open(record, since = null) {
    contextCard.show(
      {
        layerId: LAYER_ID,
        id: record.id,
        label: record.label,
        lat: record.latitude,
        lon: record.longitude,
      },
      { since },
    );
  }
  async function enrich(record) {
    const controller = new AbortController();
    enrichments.set(record.id, controller);
    const loading = registerEntityContext(record.entity, {
      ...record,
      properties: {
        ...record.properties,
        transport_state: 'loading',
        description: 'Loading transport details...',
      },
    });
    records.set(record.id, loading);
    try {
      const details = await loadTransportDetails(
        record.id.slice(`${LAYER_ID}:`.length),
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      if (records.get(record.id) !== loading) return;
      show({ tool: 'get_transport_details', data: details }, { focus: false });
    } catch (error) {
      if (controller.signal.aborted || records.get(record.id) !== loading)
        return;
      const failed = registerEntityContext(record.entity, {
        ...loading,
        properties: {
          ...loading.properties,
          transport_state: 'unavailable',
          description: `Transport details unavailable: ${error.message}`,
        },
      });
      records.set(record.id, failed);
      contextCard.refresh?.();
    } finally {
      if (enrichments.get(record.id) === controller)
        enrichments.delete(record.id);
    }
  }
  function clearPlaces() {
    for (const controller of enrichments.values()) controller.abort();
    enrichments.clear();
    contextCard.clear(LAYER_ID);
    markers?.clear();
    records.clear();
    removeEntityContextsForLayer(LAYER_ID);
    placeContent.publish({ count: 0 });
    findFrame(viewer)?.requestRender('chat-places-clear');
  }
  function clearRoute() {
    route?.clear();
    routeContent.publish({ count: 0 });
    findFrame(viewer)?.requestRender('chat-route-clear');
  }
  function clear() {
    clearPlaces();
    clearRoute();
  }
  function show(
    result,
    { signal, appendSearch = false, focusSince = null, focus = true } = {},
  ) {
    signal?.throwIfAborted();
    if (result?.tool === 'get_transport_details') {
      const details = result.data;
      const place = details?.place;
      if (
        !place ||
        typeof place.id !== 'string' ||
        !details.sources ||
        !Number.isFinite(place.lat) ||
        !Number.isFinite(place.lon)
      )
        throw new Error('Invalid transport context results');
      const id = `${LAYER_ID}:${place.id}`;
      const previous = records.get(id);
      // An older searched facility may no longer have a visible pin.
      if (!previous) return;
      if (focus) enrichments.get(id)?.abort();
      const airport = details.sources.ourairports;
      const activity = details.sources.cirium;
      const scheduled = activity?.status === 'ok';
      const osm = details.sources.osm;
      const gtfs =
        details.sources.gtfs?.feeds?.filter((feed) => feed.status === 'ok') ||
        [];
      const properties = {
        ...previous.properties,
        transport_state: null,
        description: null,
        schedule_date: scheduled
          ? `${activity.date} (${activity.time_zone})`
          : null,
        scheduled_departures: scheduled ? activity.scheduled_departures : null,
        scheduled_arrivals: scheduled ? activity.scheduled_arrivals : null,
        flight_service: scheduled ? activity.service : null,
        operating_carriers: scheduled
          ? activity.carriers.map((row) => row.name).join(', ')
          : null,
        served_destinations: scheduled
          ? activity.destinations.map((row) => row.code).join(', ')
          : null,
        travel_data_status: activity ? activity.status : null,
        icao: null,
        iata: null,
        runways: null,
        approximate_mapped_area: null,
        operator: null,
        published_routes: null,
        platform_ids: null,
        website: null,
        phone: null,
        data_sources: Object.entries(details.sources)
          .map(([name, source]) => `${name}: ${source.status}`)
          .join('; '),
        unknown:
          details.kind === 'airport' || place.type === 'airport'
            ? 'Jet approval, international service, capacity: unverified'
            : 'Capacity and authoritative platform totals: unverified',
        ...(airport?.icao ? { icao: airport.icao } : {}),
        ...(airport?.iata ? { iata: airport.iata } : {}),
        ...(airport?.runways?.length
          ? {
              runways: airport.runways
                .map(
                  (runway) =>
                    `${runway.designators || 'Runway'}: ${runway.length_m ?? '?'} x ${runway.width_m ?? '?'} m, ${runway.surface || 'surface unknown'}${runway.closed ? ', closed' : ''}`,
                )
                .join('; '),
            }
          : {}),
        ...(osm?.mapped_area_m2 != null
          ? {
              approximate_mapped_area: `${osm.mapped_area_m2.toLocaleString()} m2 (OSM site outline)`,
            }
          : {}),
        ...(osm?.tags?.operator ? { operator: osm.tags.operator } : {}),
        ...(gtfs.length
          ? {
              published_routes: gtfs
                .flatMap((feed) => feed.routes || [])
                .map((row) => row.name)
                .join('; '),
              platform_ids: gtfs
                .flatMap((feed) => feed.stations || [])
                .map((row) => row.platform)
                .filter(Boolean)
                .join(', '),
            }
          : {}),
        ...(place.website ? { website: place.website } : {}),
        ...(place.phone ? { phone: place.phone } : {}),
        transport_context: details,
      };
      if (activity && !scheduled)
        properties.description = `Flight schedules unavailable: ${activity.error || activity.reason || activity.status}`;
      else if (scheduled) properties.description = activity.limitation;
      const record = registerEntityContext(previous.entity, {
        ...previous,
        source: 'Google Places + transport enrichment',
        properties,
      });
      records.set(id, record);
      if (focus) open(record, focusSince);
      else contextCard.refresh?.();
      return;
    }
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
      route ??= drawOf(viewer).lines({
        id: `${USER_MAP_LAYER_ID}:route`,
        pickable: false,
      });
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
      routeContent.publish({ count: 1 });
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
    if (!appendSearch) clear();
    markers ??= drawOf(viewer).icons({
      id: `${USER_MAP_LAYER_ID}:places`,
      horizonCull: true,
      clampTo: 'both',
    });
    const items = rows.map((row, index) => {
      const id = `${LAYER_ID}:${row.id || `anonymous:${records.size}:${index}`}`;
      const carrier = {};
      const record =
        records.get(id) ||
        registerEntityContext(carrier, {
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
      return {
        id,
        pos,
        image: markerImage(row.type),
        size: [32, 42],
        anchor: 'bottom',
        height: 'clampGround',
        disableDepthTest: Infinity,
      };
    });
    markers.upsert(items);
    placeContent.publish({ count: records.size });
    findFrame(viewer)?.requestRender('chat-places');
    framePoints(
      [...records.values()].map((record) =>
        fromDegrees(record.longitude, record.latitude),
      ),
    );
    for (const row of rows) {
      if (!row.id) continue;
      const record = records.get(`${LAYER_ID}:${row.id}`);
      if (
        loadTransportDetails &&
        !record.properties.transport_context &&
        !record.properties.transport_state &&
        !enrichments.has(record.id) &&
        [
          'airport',
          'international airport',
          'train station',
          'railway station',
          'bus station',
          'bus terminal',
          'subway station',
          'light rail station',
          'transit station',
        ].includes(record.properties.category)
      )
        void enrich(record);
    }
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
    userLayer,
    clearDrawings: () => userLayer.clear(),
    destroy() {
      offClick();
      drawings.destroy();
      userLayer.destroy();
      markers?.dispose();
      route?.dispose();
      unregisterPickOwner(LAYER_ID);
    },
  };
}

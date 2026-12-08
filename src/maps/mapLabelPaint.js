import { SpatialHash } from '../data/labelArbiter.js';
import { lonLatToTile, tilesForBounds } from '../data/tomtomTiles.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';
import { convexFootprint, footprintTiles } from '../sources/tileFootprint.js';
import { isWeatherCity } from './weatherPlaces.js';

const AREA_KINDS = new Set([
  'city',
  'town',
  'village',
  'hamlet',
  'neighbourhood',
  'borough',
  'aboriginal_lands',
  'island',
]);
const MAJOR_CITY_HEIGHTS = [
  16_000_000, 12_000_000, 8_000_000, 5_500_000, 3_500_000, 2_000_000,
];
const WEATHER_CITY_HEIGHTS = [
  45_000_000, 32_000_000, 24_000_000, 16_000_000, 10_000_000, 6_000_000,
];
const WEATHER_COUNTRY_FONT_PX = 11 * (96 / 72);

export function weatherCityAlpha(displayClass, cameraHeight, kind = 'city') {
  const rank =
    Number.isFinite(displayClass) && displayClass >= 0
      ? displayClass
      : ({ city: 6, town: 8, village: 10, hamlet: 12 }[kind] ?? 6);
  const height =
    WEATHER_CITY_HEIGHTS[rank] ??
    WEATHER_CITY_HEIGHTS.at(-1) / 2 ** (rank - WEATHER_CITY_HEIGHTS.length + 1);
  return Math.max(
    0,
    Math.min(1, (height * 1.25 - cameraHeight) / (height * 0.4)),
  );
}

/** Map zoom uses CSS pixels, not Cesium's coarser terrain-imagery LOD. */
export function mapLabelViewport(camera, canvas, maxZoom = 22, query = null) {
  const bounds = camera.viewRectangle();
  if (!bounds) return null;
  const pose = camera.pose();
  const height = canvas.clientHeight || canvas.height;
  const width = canvas.clientWidth || canvas.width;
  if (!(height > 0) || !(pose.height > 0)) return null;
  const pick = (x, y) => {
    const point = query?.pickEllipsoid(x, y);
    return point ? toLonLatH(point) : null;
  };
  const span =
    bounds.east - bounds.west + (bounds.east < bounds.west ? 360 : 0);
  const center = width > 0 ? pick(width / 2, height / 2) : null;
  const near = center ?? {
    lon: ((bounds.west + span / 2 + 540) % 360) - 180,
    lat: (bounds.south + bounds.north) / 2,
  };
  const edge =
    width > 0 && query
      ? [
          [0, 0],
          [0.5, 0],
          [1, 0],
          [1, 0.5],
          [1, 1],
          [0.5, 1],
          [0, 1],
          [0, 0.5],
        ].map(([x, y]) => pick(x * width, y * height))
      : [];
  // Keep the conservative rectangle at the horizon and across the dateline.
  const footprint =
    edge.length === 8 &&
    edge.every(Boolean) &&
    Math.max(...edge.map((p) => p.lon)) - Math.min(...edge.map((p) => p.lon)) <
      180
      ? convexFootprint(edge.map((p) => [p.lon, p.lat]))
      : null;
  const polygon = footprint?.length >= 3 ? footprint : null;
  const metersPerPixel = (2 * pose.height * Math.tan(pose.fovy / 2)) / height;
  let zoom = Math.max(
    0,
    Math.min(
      maxZoom,
      Math.ceil(
        Math.log2(
          (40_075_017 * Math.max(0.05, Math.cos((pose.lat * Math.PI) / 180))) /
            (256 * metersPerPixel),
        ),
      ),
    ),
  );
  const boxes =
    bounds.east < bounds.west
      ? [
          { ...bounds, east: 180 },
          { ...bounds, west: -180 },
        ]
      : [bounds];
  let tiles;
  do {
    const unique = new Map(
      (polygon
        ? footprintTiles(polygon, zoom, near)
        : boxes.flatMap((box) => tilesForBounds(box, zoom, { maxTiles: 49 }))
      ).map((tile) => [`${tile.z}/${tile.x}/${tile.y}`, tile]),
    );
    tiles = [...unique.values()];
    if (!polygon) {
      const focus = lonLatToTile(near.lon, near.lat, zoom);
      const distance = (tile) => {
        const dx = Math.abs(tile.x - focus.x);
        return Math.min(dx, 2 ** zoom - dx) ** 2 + (tile.y - focus.y) ** 2;
      };
      tiles.sort((a, b) => distance(a) - distance(b) || a.y - b.y || a.x - b.x);
    }
    if (tiles.length <= 48) break;
    zoom--;
  } while (zoom >= 0);
  return {
    bounds,
    zoom,
    tiles,
    signature: tiles
      .map((tile) => `${tile.z}/${tile.x}/${tile.y}`)
      .sort()
      .join(','),
  };
}

export function mapLabelStyle({ kind, displayClass }) {
  const size =
    kind === 'shield'
      ? 8
      : kind === 'country' ||
          kind === 'state' ||
          (kind === 'city' && (displayClass == null || displayClass <= 3))
        ? 16
        : kind === 'city' ||
            kind === 'town' ||
            kind === 'neighbourhood' ||
            kind === 'borough' ||
            kind === 'aboriginal_lands'
          ? 14
          : 12;
  return {
    size,
    font: `${kind === 'shield' ? 600 : 700} ${size}px Arial, "Noto Sans", sans-serif`,
    color: kind === 'shield' ? '#343628' : '#f1f3f2',
    halo: 'rgba(31, 40, 33, 0.92)',
  };
}

/** Screen-space map text stays the same readable size while the globe zooms. */
export function createMapLabelPainter(
  query,
  {
    surface = () => false,
    ground = null,
    reducedDetail = () => false,
    weatherMode = () => false,
    onVisibleCities = () => {},
  } = {},
) {
  const spatial = new SpatialHash();
  let labels = [];
  let anchors = new Map();
  let positions = new Float64Array();
  let projected = new Float32Array();
  let candidates = new Uint32Array();
  let candidatePositions = new Float64Array();
  let visible = 0;
  let grounded = false;
  return {
    setLabels(values) {
      if (!values.length) visible = 0;
      labels = [
        ...new Map(values.map((label) => [label.id, label])).values(),
      ].sort(
        (a, b) =>
          a.priority - b.priority ||
          (a.providerPriority ?? 0) - (b.providerPriority ?? 0) ||
          a.id.localeCompare(b.id),
      );
      const previous = anchors;
      anchors = new Map();
      positions = new Float64Array(
        labels.flatMap((label) => {
          const anchor = previous.get(label.id);
          const retained = anchor?.source === label.position;
          if (retained) anchors.set(label.id, anchor);
          const position =
            grounded && retained ? anchor.position : label.position;
          return [position.x, position.y, position.z];
        }),
      );
      projected = new Float32Array(labels.length * 2);
      candidates = new Uint32Array(labels.length);
      candidatePositions = new Float64Array(positions.length);
    },
    paint({
      ctx,
      width,
      height,
      occluder,
      overlapsHardUi,
      reserveLabelRect,
      cameraHeight,
      timestamp = performance.now(),
    }) {
      visible = 0;
      if (!labels.length) {
        onVisibleCities([]);
        return;
      }
      const cities = [];
      const useGround = Boolean(ground && surface() && cameraHeight < 25_000);
      if (useGround !== grounded) {
        grounded = useGround;
        for (let i = 0; i < labels.length; i++) {
          const position =
            (useGround && anchors.get(labels[i].id)?.position) ||
            labels[i].position;
          positions.set([position.x, position.y, position.z], i * 3);
        }
      }
      const weather = weatherMode();
      let candidateCount = labels.length;
      if (weather) {
        candidateCount = 0;
        for (let i = 0; i < labels.length; i++) {
          const label = labels[i];
          const city = isWeatherCity(label);
          if (
            !(
              city ||
              (label.kind === 'country' && label.sourceClass !== 'continent')
            ) ||
            (city &&
              weatherCityAlpha(label.displayClass, cameraHeight, label.kind) <=
                0) ||
            (occluder?.isPointVisible &&
              !occluder.isPointVisible(label.position))
          )
            continue;
          candidates[candidateCount] = i;
          const from = i * 3;
          const to = candidateCount++ * 3;
          candidatePositions[to] = positions[from];
          candidatePositions[to + 1] = positions[from + 1];
          candidatePositions[to + 2] = positions[from + 2];
        }
      }
      query.projectMany(
        weather
          ? candidatePositions.subarray(0, candidateCount * 3)
          : positions,
        projected,
      );
      spatial.reset();
      const limit = weather
        ? Infinity
        : Math.min(300, Math.ceil((width * height) / 6800));
      const roadLimit = Math.floor(limit / 5);
      const roadNames = new Set();
      let roadsVisible = 0;
      const missing = [];
      const reduced = reducedDetail();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (let j = 0; j < candidateCount && visible < limit; j++) {
        const i = weather ? candidates[j] : j;
        const label = labels[i];
        const alpha =
          weather && isWeatherCity(label)
            ? weatherCityAlpha(label.displayClass, cameraHeight, label.kind)
            : 1;
        if (
          reduced &&
          !weather &&
          !(
            (label.kind === 'country' && label.sourceClass !== 'continent') ||
            (label.kind === 'city' &&
              Number.isInteger(label.displayClass) &&
              label.displayClass >= 0 &&
              cameraHeight < MAJOR_CITY_HEIGHTS[label.displayClass])
          )
        )
          continue;
        const isRoad = label.kind === 'road' || label.kind === 'shield';
        if (isRoad && (roadsVisible >= roadLimit || roadNames.has(label.title)))
          continue;
        let x = projected[j * 2],
          y = projected[j * 2 + 1];
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          x < 0 ||
          y < 0 ||
          x > width ||
          y > height
        )
          continue;
        let anchor = anchors.get(label.id);
        // Below-sea-level anchors still need an ellipsoid-surface horizon test.
        if (
          !weather &&
          occluder?.isPointVisible &&
          !occluder.isPointVisible(label.position)
        )
          continue;
        if (useGround) {
          if (!anchor) {
            anchor = {
              source: label.position,
              point: toLonLatH(label.position),
              position: label.position,
              height: null,
              nextSample: 0,
            };
            anchors.set(label.id, anchor);
          }
          const heightM = ground.cachedGroundFloor(
            anchor.point.lat,
            anchor.point.lon,
          );
          if (Number.isFinite(heightM) && heightM !== anchor.height) {
            anchor.height = heightM;
            const position = (anchor.position = fromDegrees(
              anchor.point.lon,
              anchor.point.lat,
              heightM + ground.GROUND_FLOOR_LIFT_M,
            ));
            positions.set([position.x, position.y, position.z], i * 3);
            const screen = query.project(position);
            if (!screen) continue;
            x = screen.x;
            y = screen.y;
          } else if (
            !Number.isFinite(heightM) &&
            missing.length < 2 &&
            timestamp >= anchor.nextSample
          ) {
            anchor.nextSample = timestamp + 1000;
            missing.push(anchor.point);
          }
        }
        const style = weather
          ? {
              size: label.kind === 'country' ? WEATHER_COUNTRY_FONT_PX : 13,
              font: `700 ${label.kind === 'country' ? WEATHER_COUNTRY_FONT_PX : 13}px Arial, "Noto Sans", sans-serif`,
              color: label.kind === 'country' ? '#e2e8ed' : '#ffffff',
              halo: 'rgba(20,30,40,0.9)',
            }
          : mapLabelStyle(label);
        const badge = label.temperature;
        ctx.font = style.font;
        const w =
          Math.max(
            ctx.measureText(label.title).width,
            label.native ? ctx.measureText(label.native).width : 0,
            badge ? ctx.measureText(badge.text).width + 16 : 0,
          ) + 6;
        const h = badge ? 50 : style.size * (label.native ? 2.5 : 1.4) + 4;
        const rect = { x: x - w / 2, y: y - h / 2, w, h };
        const isArea = AREA_KINDS.has(label.kind);
        const minWidth = isRoad ? 160 : isArea ? 64 : 88;
        const minHeight = isRoad ? 80 : isArea ? 36 : 52;
        const spacing = {
          x: x - Math.max(w, minWidth) / 2,
          y: y - Math.max(h, minHeight) / 2,
          w: Math.max(w, minWidth),
          h: Math.max(h, minHeight),
        };
        if (
          rect.x < 0 ||
          rect.y < 0 ||
          rect.x + w > width ||
          rect.y + h > height ||
          spatial.collides(spacing) ||
          overlapsHardUi?.(rect)
        )
          continue;
        spatial.add(spacing);
        if (reduced || weather) reserveLabelRect?.('map-labels', rect);
        ctx.globalAlpha = alpha;
        const titleY =
          y - (badge ? style.size * 0.8 : label.native ? style.size * 0.55 : 0);
        if (label.kind === 'shield') {
          ctx.fillStyle = '#f6d655';
          ctx.fillRect(x - w / 2 + 1, y - h / 2 + 1, w - 2, h - 2);
        } else {
          ctx.strokeStyle = style.halo;
          ctx.lineWidth = 2.2;
          ctx.strokeText(label.title, x, titleY);
          if (label.native)
            ctx.strokeText(label.native, x, y + style.size * 0.65);
        }
        ctx.fillStyle = style.color;
        ctx.fillText(label.title, x, titleY);
        if (label.native) ctx.fillText(label.native, x, y + style.size * 0.65);
        if (badge) {
          ctx.font = '700 13px Arial, "Noto Sans", sans-serif';
          const badgeWidth = ctx.measureText(badge.text).width + 18;
          const badgeY = y + 1;
          ctx.fillStyle = badge.color ?? '#153440';
          ctx.beginPath();
          ctx.roundRect(x - badgeWidth / 2, badgeY, badgeWidth, 23, 11.5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.65)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = badge.textColor ?? '#ffffff';
          ctx.fillText(badge.text, x, badgeY + 11.5);
        }
        if (isRoad) {
          roadsVisible++;
          roadNames.add(label.title);
        }
        visible++;
        if (weather && isWeatherCity(label)) cities.push(label);
      }
      ctx.restore();
      onVisibleCities(cities);
      if (missing.length) ground.warmGroundFloor(missing);
    },
    getStats: () => ({ candidates: labels.length, visible }),
    destroy() {
      visible = 0;
      labels = [];
      anchors.clear();
      positions = new Float64Array();
      projected = new Float32Array();
      spatial.clear();
    },
  };
}

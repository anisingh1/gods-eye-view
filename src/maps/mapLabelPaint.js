import { SpatialHash } from '../data/labelArbiter.js';
import { lonLatToTile, tilesForBounds } from '../data/tomtomTiles.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';
import { convexFootprint, footprintTiles } from '../sources/tileFootprint.js';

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
const RADIO_CITY_HEIGHTS = [
  16_000_000, 12_000_000, 8_000_000, 5_500_000, 3_500_000, 2_000_000,
];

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
  { surface = () => false, ground = null, reducedDetail = () => false } = {},
) {
  const spatial = new SpatialHash();
  let labels = [];
  let anchors = new Map();
  let positions = new Float64Array();
  let projected = new Float32Array();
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
      if (!labels.length) return;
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
      query.projectMany(positions, projected);
      spatial.reset();
      const limit = Math.min(300, Math.ceil((width * height) / 6800));
      const roadLimit = Math.floor(limit / 5);
      const roadNames = new Set();
      let roadsVisible = 0;
      const missing = [];
      const reduced = reducedDetail();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (let i = 0; i < labels.length && visible < limit; i++) {
        const label = labels[i];
        if (
          reduced &&
          !(
            (label.kind === 'country' && label.sourceClass !== 'continent') ||
            (label.kind === 'city' &&
              Number.isInteger(label.displayClass) &&
              label.displayClass >= 0 &&
              cameraHeight < RADIO_CITY_HEIGHTS[label.displayClass])
          )
        )
          continue;
        const isRoad = label.kind === 'road' || label.kind === 'shield';
        if (isRoad && (roadsVisible >= roadLimit || roadNames.has(label.title)))
          continue;
        let x = projected[i * 2],
          y = projected[i * 2 + 1];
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
        const style = mapLabelStyle(label);
        ctx.font = style.font;
        const w =
          Math.max(
            ctx.measureText(label.title).width,
            label.native ? ctx.measureText(label.native).width : 0,
          ) + 6;
        const h = style.size * (label.native ? 2.5 : 1.4) + 4;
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
        if (reduced) reserveLabelRect?.('map-labels', rect);
        if (label.kind === 'shield') {
          ctx.fillStyle = '#f6d655';
          ctx.fillRect(x - w / 2 + 1, y - h / 2 + 1, w - 2, h - 2);
        } else {
          ctx.strokeStyle = style.halo;
          ctx.lineWidth = 2.2;
          ctx.strokeText(
            label.title,
            x,
            y - (label.native ? style.size * 0.55 : 0),
          );
          if (label.native)
            ctx.strokeText(label.native, x, y + style.size * 0.65);
        }
        ctx.fillStyle = style.color;
        ctx.fillText(
          label.title,
          x,
          y - (label.native ? style.size * 0.55 : 0),
        );
        if (label.native) ctx.fillText(label.native, x, y + style.size * 0.65);
        if (isRoad) {
          roadsVisible++;
          roadNames.add(label.title);
        }
        visible++;
      }
      ctx.restore();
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

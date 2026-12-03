import { SpatialHash } from '../data/labelArbiter.js';
import { tilesForBounds } from '../data/tomtomTiles.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';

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

/** Map zoom uses CSS pixels, not Cesium's coarser terrain-imagery LOD. */
export function mapLabelViewport(camera, canvas, maxZoom = 22) {
  const bounds = camera.viewRectangle();
  if (!bounds) return null;
  const pose = camera.pose();
  const height = canvas.clientHeight || canvas.height;
  if (!(height > 0) || !(pose.height > 0)) return null;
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
      boxes
        .flatMap((box) => tilesForBounds(box, zoom, { maxTiles: 49 }))
        .map((tile) => [`${tile.z}/${tile.x}/${tile.y}`, tile]),
    );
    tiles = [...unique.values()];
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
  { surface = () => false, ground = null } = {},
) {
  const spatial = new SpatialHash();
  let labels = [];
  let anchors = new Map();
  let positions = new Float64Array();
  let projected = new Float32Array();
  let visible = 0;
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
          const position = retained ? anchor.position : label.position;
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
      cameraHeight,
      timestamp = performance.now(),
    }) {
      visible = 0;
      if (!labels.length) return;
      query.projectMany(positions, projected);
      spatial.reset();
      const limit = Math.min(300, Math.ceil((width * height) / 6800));
      const roadLimit = Math.floor(limit / 5);
      const roadNames = new Set();
      let roadsVisible = 0;
      const useGround = ground && surface() && cameraHeight < 25_000;
      const missing = [];
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (let i = 0; i < labels.length && visible < limit; i++) {
        const label = labels[i];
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

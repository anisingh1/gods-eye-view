import { findCamera, findQuery } from './render/rendererOf.js';
import { WGS84 } from './geo/ellipsoid.js';
import { clamp, dot, magnitude } from './geo/vector.js';
import { getKeyholeGeometry } from './data/keyholeFade.js';
export {
  KEYHOLE_OUTER_RADIUS,
  KEYHOLE_LABEL_FEATHER_RATIO,
  KEYHOLE_OUTSIDE_OPACITY_DEFAULT,
  getKeyholeFadeTuning,
  setKeyholeFadeTuning,
  getKeyholeGeometry,
  keyholeLabelAlphaFromGeometry,
} from './data/keyholeFade.js';

const EARTH_MAX_RADIUS_M = Math.max(
  WGS84.radii.x,
  WGS84.radii.y,
  WGS84.radii.z,
);
const EARTH_CENTRE = Object.freeze({ x: 0, y: 0, z: 0 });

/** Earth-disc geometry shared by camera framing and retained radio rendering. */
export function earthDiscScreenRadius(cameraDistance, viewportHeight, fovy) {
  if (
    !Number.isFinite(cameraDistance) ||
    cameraDistance <= EARTH_MAX_RADIUS_M ||
    !(viewportHeight > 0) ||
    !Number.isFinite(fovy) ||
    fovy <= 0 ||
    fovy >= Math.PI
  )
    return null;
  const angularRadius = Math.asin(
    clamp(EARTH_MAX_RADIUS_M / cameraDistance, 0, 1),
  );
  const radius =
    (viewportHeight * 0.5 * Math.tan(angularRadius)) / Math.tan(fovy * 0.5);
  return Number.isFinite(radius) && radius > 0 ? radius : null;
}

export function projectEarthDiscToViewport(
  viewer,
  width,
  height,
  scratchCenter,
  scratchToCenter,
) {
  const camera = findCamera(viewer);
  if (!camera || !(width > 0) || !(height > 0)) return null;
  const pose = camera.pose();
  const eye = pose.position;
  const distance = magnitude(eye);
  if (!Number.isFinite(distance) || distance <= EARTH_MAX_RADIUS_M) return null;
  const toCenter = scratchToCenter || { x: 0, y: 0, z: 0 };
  toCenter.x = -eye.x;
  toCenter.y = -eye.y;
  toCenter.z = -eye.z;
  if (dot(pose.direction, toCenter) <= 0) return null;
  const projected = findQuery(viewer)?.project(EARTH_CENTRE);
  if (
    !projected ||
    !Number.isFinite(projected.x) ||
    !Number.isFinite(projected.y)
  )
    return null;
  const center = scratchCenter || { x: 0, y: 0 };
  center.x = projected.x;
  center.y = projected.y;
  const earthRadius = earthDiscScreenRadius(distance, height, pose.fovy);
  if (!earthRadius) return null;
  const keyhole = getKeyholeGeometry(width, height);
  return {
    earthCenterX: center.x,
    earthCenterY: center.y,
    earthRadius,
    keyholeCenterX: keyhole.centerX,
    keyholeCenterY: keyhole.centerY,
    keyholeRadius: keyhole.radius,
  };
}

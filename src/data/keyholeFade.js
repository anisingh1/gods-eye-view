import { clamp } from '../geo/vector.js';

/** Detection's radial label-fade boundary; independent of map masking. */
export const KEYHOLE_OUTER_RADIUS = 1.05;
export const KEYHOLE_LABEL_FEATHER_RATIO = 0.07;
export const KEYHOLE_OUTSIDE_OPACITY_DEFAULT = 0.01;
let fadeRatio = KEYHOLE_LABEL_FEATHER_RATIO;
let outsideOpacity = KEYHOLE_OUTSIDE_OPACITY_DEFAULT;

export function setKeyholeFadeTuning(change = {}) {
  if (Number.isFinite(change.fadeRatio))
    fadeRatio = clamp(change.fadeRatio, 0, 0.4);
  if (Number.isFinite(change.outsideOpacity))
    outsideOpacity = clamp(change.outsideOpacity, 0, 1);
  return getKeyholeFadeTuning();
}

export function getKeyholeFadeTuning() {
  return { fadeRatio, outsideOpacity };
}

export function getKeyholeGeometry(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0) || !(h > 0))
    return { centerX: 0, centerY: 0, radius: 0, featherPx: 0 };
  const radius = h * 0.5 * KEYHOLE_OUTER_RADIUS;
  return {
    centerX: w * 0.5,
    centerY: h * 0.5,
    radius,
    featherPx: radius * fadeRatio,
  };
}

export function keyholeLabelAlphaFromGeometry(x, y, geometry) {
  if (
    !geometry ||
    !(geometry.radius > 0) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return 0;
  const distance = Math.hypot(x - geometry.centerX, y - geometry.centerY);
  if (distance <= geometry.radius) return 1;
  if (
    !(geometry.featherPx > 0) ||
    distance >= geometry.radius + geometry.featherPx
  )
    return outsideOpacity;
  return (
    1 -
    (1 - outsideOpacity) *
      clamp((distance - geometry.radius) / geometry.featherPx, 0, 1)
  );
}

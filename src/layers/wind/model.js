import { wrapLongitude } from '../../geo/vector.js';
import { gridCell, interpolateCell } from '../../sources/weatherGrid.js';
export { gridCell, interpolateCell } from '../../sources/weatherGrid.js';

/** Sample a north-to-south, seam-wrapped wind grid bilinearly. */
export function sampleWind(field, lon, lat, result = {}) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    result.u = 0;
    result.v = 0;
    return result;
  }
  const at = gridCell(field, lon, lat);
  result.u = interpolateCell(field.u, at);
  result.v = interpolateCell(field.v, at);
  return result;
}

/** Return metres represented by one longitude degree at a latitude. */
export function metersPerDegreeLon(lat) {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

/** Calculate wind magnitude. */
export function windSpeed(u, v) {
  return Math.hypot(u, v);
}

/** Advance a particle by a wind vector, mutating and returning it. */
export function advectParticle(
  particle,
  wind,
  dtSeconds,
  { speedScale = 1 } = {},
) {
  particle.lon = wrapLongitude(
    particle.lon +
      (wind.u * dtSeconds * speedScale) / metersPerDegreeLon(particle.lat),
  );
  particle.lat = Math.max(
    -89,
    Math.min(89, particle.lat + (wind.v * dtSeconds * speedScale) / 111320),
  );
  return particle;
}

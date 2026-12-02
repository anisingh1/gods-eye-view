/** Pure geometry and tile-selection math for moving nadir-camera imagery look-ahead. */
import { destinationPoint as greatCircleDestination } from '../../geoDistance.js';
import { toRadians, wrapLongitude } from '../../geo/vector.js';

/** Mean Earth radius used for footprint and framing geometry, metres. */
export const MEAN_EARTH_RADIUS_M = 6371008.8;

/**
 * The point `distanceM` along `bearingDeg` from a point on the mean sphere,
 * its longitude wrapped to [-180, 180).
 * @returns {{lat: number, lon: number}} Degrees.
 */
export function destinationPoint(latDeg, lonDeg, bearingDeg, distanceM) {
  const point = greatCircleDestination(
    latDeg,
    lonDeg,
    bearingDeg,
    distanceM,
    MEAN_EARTH_RADIUS_M,
  );
  return { lat: point.lat, lon: wrapLongitude(point.lon) };
}

/**
 * Reference vertical field of view for the narrow-camera activation threshold.
 */
export const BASE_VIEW_FOV_RAD = (60 * Math.PI) / 180;

/**
 * Margin around the Earth's disk when the camera is high enough that the
 * reference field of view would otherwise include mostly empty sky.
 */
const EARTH_DISK_MARGIN = 1.15;

/**
 * Angular radius of the Earth's disk seen from an altitude, radians.
 * @param {number} altitudeM Height above the mean sphere, metres.
 * @returns {number} Half-angle from nadir to the limb (π/2 at the surface).
 */
export function earthAngularRadiusRad(altitudeM) {
  const h = Math.max(0, Number.isFinite(altitudeM) ? altitudeM : 0);
  return Math.asin(MEAN_EARTH_RADIUS_M / (MEAN_EARTH_RADIUS_M + h));
}

/**
 * Vertical field of view at 1x for an altitude, radians.
 *
 * Uses a fixed 60° regional frame or the Earth's disk plus EARTH_DISK_MARGIN,
 * whichever is narrower. They meet continuously near 8,100 km.
 * @param {number} altitudeM Camera altitude, metres.
 * @returns {number} Vertical field of view, radians.
 */
export function baseViewFovRad(altitudeM) {
  const diskFov = 2 * earthAngularRadiusRad(altitudeM) * EARTH_DISK_MARGIN;
  return Math.min(BASE_VIEW_FOV_RAD, diskFov);
}

/**
 * Field of view at an optical zoom: magnification divides the tangent of
 * the half-angle, as a lens's focal length does.
 * @param {number} baseFovRad Field of view at 1x, radians.
 * @param {number} zoom Magnification (1 leaves the base unchanged).
 * @returns {number} Field of view, radians.
 */
export function fovForZoom(baseFovRad, zoom) {
  const magnification = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return 2 * Math.atan(Math.tan(baseFovRad / 2) / magnification);
}

/**
 * Ground width covered across the frame, along a great circle through the
 * point directly below the camera, km. A ray past the limb ends at the horizon, so a
 * frame wider than the disk reports the visible cap's width.
 * @param {number} altitudeM Camera altitude, metres.
 * @param {number} fovRad Vertical field of view, radians.
 * @param {number} [aspect=1] Frame width / height; the width is measured
 *   across the wider horizontal extent.
 * @returns {number|null} Width in kilometres, or null without a usable input.
 */
export function footprintWidthKm(altitudeM, fovRad, aspect = 1) {
  if (!Number.isFinite(altitudeM) || altitudeM <= 0) return null;
  if (!Number.isFinite(fovRad) || fovRad <= 0) return null;
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const halfAngle = Math.atan(Math.tan(fovRad / 2) * ratio);
  const R = MEAN_EARTH_RADIUS_M;
  const sinGround = ((R + altitudeM) / R) * Math.sin(halfAngle);
  // Central angle from nadir to where the ray meets the sphere, or the limb.
  const central =
    sinGround >= 1
      ? Math.acos(R / (R + altitudeM))
      : Math.asin(sinGround) - halfAngle;
  return (2 * R * central) / 1000;
}

/** From this zoom the view pre-loads imagery ahead along the ground track. */
export const PREFETCH_MIN_ZOOM = 16;

/** How often the pre-load looks ahead, ms. */
export const PREFETCH_INTERVAL_MS = 2000;

/** How far ahead it looks, seconds of ground-track travel, nearest first. */
export const PREFETCH_LEAD_S = Object.freeze([5, 10, 15, 20]);

/**
 * Where across the track it looks, as fractions of the view's width: the
 * centre line, a third out and the frame's edges each side, so a row of
 * tiles a fifth of the view wide or more spans the frame.
 */
export const PREFETCH_ACROSS = Object.freeze([0, -1 / 3, 1 / 3, -1 / 2, 1 / 2]);

/**
 * The points ahead, regrouped by their place across the track: every lead's
 * centre point first, then each lead's next pair out, so the tile cap trims
 * the frame's edges before it trims the far leads.
 * @param {Array<{lat: number, lon: number}>} points From `groundTrackAhead`,
 *   lead by lead.
 * @param {number} [across] Points per lead.
 * @returns {Array<{lat: number, lon: number}>}
 */
export function centreLinesFirst(points, across = PREFETCH_ACROSS.length) {
  const out = [];
  for (let k = 0; k < across; k += 1)
    for (let i = k; i < points.length; i += across) out.push(points[i]);
  return out;
}

/** At most this many tile requests per look-ahead. */
export const PREFETCH_MAX_TILES = 12;

/**
 * Points the view will pass over: for each lead time, the camera's nadir
 * point that far along the ground track (camera speed scaled down to the
 * ground), and points across the track at `across` fractions of the view's
 * width. Nearest lead first. Empty without a track, speed or width.
 * @param {{latitude: number, longitude: number, groundTrackDeg: number,
 *   velocityMps: number, altitudeM: number}} info Camera position and motion.
 * @param {number} viewKm The view's ground width, km.
 * @returns {Array<{lat: number, lon: number}>}
 */
export function groundTrackAhead(
  info,
  viewKm,
  { leadS = PREFETCH_LEAD_S, across = PREFETCH_ACROSS } = {},
) {
  const { latitude, longitude, groundTrackDeg, velocityMps, altitudeM } =
    info || {};
  if (
    ![latitude, longitude, groundTrackDeg, velocityMps, altitudeM].every(
      Number.isFinite,
    ) ||
    velocityMps <= 0 ||
    altitudeM <= 0 ||
    !(viewKm > 0)
  )
    return [];
  const R = MEAN_EARTH_RADIUS_M;
  const groundMps = (velocityMps * R) / (R + altitudeM);
  const points = [];
  for (const seconds of leadS) {
    const centre = destinationPoint(
      latitude,
      longitude,
      groundTrackDeg,
      groundMps * seconds,
    );
    for (const fraction of across) {
      points.push(
        fraction === 0
          ? centre
          : destinationPoint(
              centre.lat,
              centre.lon,
              groundTrackDeg + (fraction > 0 ? 90 : -90),
              Math.abs(fraction) * viewKm * 1000,
            ),
      );
    }
  }
  return points;
}

/** WGS84's equatorial radius: Cesium sizes terrain and imagery tiles on it. */
const WGS84_MAXIMUM_RADIUS_M = 6378137;

/**
 * Cesium's geometric error for a heightmap terrain tile at `level`, metres:
 * its level-zero estimate (TerrainProvider's
 * getEstimatedLevelZeroGeometricErrorForAHeightmap, heightmap quality 0.25)
 * for the ellipsoid terrain's 64-sample tiles on two root tiles, halved per
 * level.
 * @param {number} level
 * @returns {number}
 */
function ellipsoidTerrainLevelErrorM(level) {
  return (WGS84_MAXIMUM_RADIUS_M * 2 * Math.PI * 0.25) / (64 * 2) / 2 ** level;
}

/** The deepest terrain level considered. */
const MAX_TERRAIN_LEVEL = 30;

/**
 * The imagery level Cesium draws under the view, and so the one to pre-load.
 * Cesium refines the terrain tile under the view while its geometric error
 * spans more than `maximumScreenSpaceError` pixels (QuadtreePrimitive's
 * screenSpaceError: error over the ground a pixel covers), then drapes the
 * imagery level whose texel spacing is nearest that error (ImageryLayer's
 * getLevelWithMaximumTexelSpacing, rounded): about one to two screen pixels
 * per texel, not one. Fog, which below 800 km can only coarsen the choice,
 * is left out. Clamped to the provider's levels; null without a usable input.
 * @param {{getNumberOfXTilesAtLevel?: (level: number) => number,
 *   rectangle?: {width: number}}} tilingScheme The imagery tiling scheme.
 * @param {{metresPerPixel: number, latitudeDeg: number,
 *   geographic?: boolean, tileWidthPx?: number, minimumLevel?: number,
 *   maximumLevel?: number, maximumScreenSpaceError?: number,
 *   terrainLevelErrorM?: (level: number) => number}} view `metresPerPixel`
 *   is the ground one CSS pixel covers at the view's centre; `geographic`
 *   marks a scheme in the geographic projection, whose texels do not narrow
 *   with latitude as Web Mercator's do; `terrainLevelErrorM` is the terrain
 *   provider's getLevelMaximumGeometricError.
 * @returns {number|null}
 */
export function imageryLevelForView(
  tilingScheme,
  {
    metresPerPixel,
    latitudeDeg,
    geographic = false,
    tileWidthPx = 256,
    minimumLevel = 0,
    maximumLevel = 30,
    maximumScreenSpaceError = 2,
    terrainLevelErrorM = ellipsoidTerrainLevelErrorM,
  },
) {
  if (!(metresPerPixel > 0) || !Number.isFinite(latitudeDeg)) return null;
  const sse = maximumScreenSpaceError > 0 ? maximumScreenSpaceError : 2;
  let terrainLevel = 0;
  while (
    terrainLevel < MAX_TERRAIN_LEVEL &&
    !(terrainLevelErrorM(terrainLevel) / metresPerPixel <= sse)
  )
    terrainLevel += 1;
  const errorM = terrainLevelErrorM(terrainLevel);
  if (!(errorM > 0)) return null;
  const rootTiles = tilingScheme?.getNumberOfXTilesAtLevel?.(0) || 1;
  const widthRad = tilingScheme?.rectangle?.width || 2 * Math.PI;
  const latitudeFactor = geographic
    ? 1
    : Math.cos(toRadians(Math.min(89, Math.abs(latitudeDeg))));
  const levelZeroTexelM =
    (WGS84_MAXIMUM_RADIUS_M * widthRad * latitudeFactor) /
    ((tileWidthPx || 256) * rootTiles);
  const level = Math.max(0, Math.round(Math.log2(levelZeroTexelM / errorM)));
  if (!Number.isFinite(level)) return null;
  const top = Number.isFinite(maximumLevel) ? maximumLevel : 30;
  const bottom = Number.isFinite(minimumLevel) ? minimumLevel : 0;
  return Math.min(top, Math.max(bottom, level));
}

/**
 * The tiles at `level` holding `points`, in order, without repeats or tiles
 * `skip` reports as already asked for, at most `maxTiles`.
 * @param {{positionToTileXY: Function}} tilingScheme Cesium tiling scheme.
 * @param {Array<{lat: number, lon: number}>} points Degrees.
 * @param {number} level
 * @param {{maxTiles?: number, skip?: (key: string) => boolean}} [options]
 * @returns {Array<{x: number, y: number, level: number, key: string}>}
 */
export function tilesForPoints(
  tilingScheme,
  points,
  level,
  { maxTiles = PREFETCH_MAX_TILES, skip = () => false } = {},
) {
  const tiles = [];
  if (typeof tilingScheme?.positionToTileXY !== 'function') return tiles;
  if (!Number.isInteger(level) || level < 0) return tiles;
  const seen = new Set();
  for (const point of points) {
    if (tiles.length >= maxTiles) break;
    const xy = tilingScheme.positionToTileXY(
      { longitude: toRadians(point.lon), latitude: toRadians(point.lat) },
      level,
    );
    if (!xy) continue;
    const key = `${level}/${xy.x}/${xy.y}`;
    if (seen.has(key) || skip(key)) continue;
    seen.add(key);
    tiles.push({ x: xy.x, y: xy.y, level, key });
  }
  return tiles;
}

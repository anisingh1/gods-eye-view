import { msg } from '../../i18n/marker.js';
import { gridCell, interpolateCell, sampleWind } from './model.js';
import {
  WIND_FIELDS,
  createFieldScale,
  fieldColor,
} from '../../sources/weatherPalette.js';
export {
  WIND_FIELDS,
  createFieldScale,
  fieldColor,
} from '../../sources/weatherPalette.js';

// Imported by src/tools: the catalog-free marker, not src/i18n/index.js. The
// texts stay English data and the wind layer and layer panel show them
// translated.

/** Status of a scalar overlay the provider could not supply, by overlay. */
export const SCALAR_UNAVAILABLE = Object.freeze({
  temperature: msg('Temperature field unavailable'),
  pressure: msg('Mean sea level pressure field unavailable'),
});

const SCALES = Object.fromEntries(
  Object.entries(WIND_FIELDS).map(([kind, spec]) => [
    kind,
    createFieldScale(kind, spec.stops),
  ]),
);
const WIND_COLORS = SCALES.speed.colors.map((rgb) => `rgb(${rgb.join(',')})`);
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

export function temperatureBadge(value, scale = SCALES.temperature) {
  const rgb = fieldColor(value, scale);
  return {
    color: `rgb(${rgb.join(',')})`,
    textColor:
      rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 145
        ? '#10202b'
        : '#ffffff',
  };
}

/** No parsing, arrays or CSS interpolation in the particle loop. */
export function windTrailColor(speed) {
  return WIND_COLORS[
    Math.round((clamp(Number.isFinite(speed) ? speed : 0, 0, 30) / 30) * 127)
  ];
}

/** Decay is a function of elapsed time, independent of refresh rate. */
export function trailEraseAlpha(seconds, halfLife = 0.65) {
  return 1 - Math.pow(0.5, Math.max(0, seconds) / halfLife);
}

/** Scalar units are already normalized by the source; do not convert twice. */
export function sampleScalar(
  snapshot,
  lon,
  lat,
  kind = snapshot?.scalar?.kind ?? 'speed',
) {
  const grid = snapshot?.grid ?? snapshot;
  if (!grid || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (kind === 'speed') {
    const wind = sampleWind(
      grid === snapshot ? grid : { ...grid, u: snapshot.u, v: snapshot.v },
      lon,
      lat,
    );
    const speed = Math.hypot(wind.u, wind.v);
    return Number.isFinite(speed) ? speed : null;
  }
  const scalar = snapshot.scalar;
  if (
    !WIND_FIELDS[kind] ||
    scalar?.kind !== kind ||
    scalar.units !== WIND_FIELDS[kind].units ||
    !scalar.values
  )
    return null;
  const value = interpolateCell(scalar.values, gridCell(grid, lon, lat));
  return Number.isFinite(value) ? value : null;
}

/** One bounded geographic texture per installed field, never per render frame. */
export function createFieldRaster(
  snapshot,
  kind,
  width = kind === 'temperature'
    ? Math.max(360, Math.min(1440, snapshot?.grid?.nx ?? 360))
    : 360,
  height = kind === 'temperature' ? Math.ceil(width / 2) : 181,
  scale = SCALES[kind],
) {
  const spec = scale;
  if (
    !spec ||
    !snapshot ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    width > 1440 ||
    height > 721
  )
    return null;
  if (
    kind !== 'speed' &&
    (snapshot.scalar?.kind !== kind || snapshot.scalar.units !== spec.units)
  )
    return null;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const flat = snapshot.grid
    ? {
        ...snapshot.grid,
        u: snapshot.u,
        v: snapshot.v,
        scalar: snapshot.scalar,
      }
    : snapshot;
  let finiteCount = 0;
  for (let y = 0; y < height; y++) {
    const lat = 90 - ((y + 0.5) / height) * 180;
    for (let x = 0; x < width; x++) {
      // Pixel centers cover -180..180; the source's 0-degree origin is not an image origin.
      const lon = -180 + ((x + 0.5) / width) * 360;
      const value = sampleScalar(flat, lon, lat, kind);
      if (value === null) continue;
      const t = clamp((value - spec.min) / (spec.max - spec.min), 0, 1);
      const rgb = fieldColor(value, spec);
      const offset = (y * width + x) * 4;
      rgba[offset] = rgb[0];
      rgba[offset + 1] = rgb[1];
      rgba[offset + 2] = rgb[2];
      const alpha =
        kind === 'speed'
          ? 0.22 + 0.43 * Math.sqrt(t)
          : kind === 'pressure'
            ? 0.24 + 0.3 * Math.min(1, Math.abs(value - 1013) / 40)
            : 1;
      rgba[offset + 3] = Math.round(255 * alpha);
      finiteCount++;
    }
  }
  return finiteCount ? { width, height, rgba } : null;
}

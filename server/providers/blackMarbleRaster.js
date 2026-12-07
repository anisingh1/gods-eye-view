import { createHash } from 'node:crypto';

export const RASTER_VERSION = 1;
export const NATIVE_SIZE = 2400;
export const OVERVIEW_CELL = 100;
export const FIELD_ROOT = '/HDFEOS/GRIDS/VIIRS_Grid_DNB_2d/Data Fields/';
const COLORS = [
  [0, 0, 4],
  [66, 10, 104],
  [147, 38, 103],
  [221, 81, 58],
  [252, 165, 10],
  [252, 255, 164],
];

export function rasterFingerprint(cells) {
  return createHash('sha256')
    .update(JSON.stringify([RASTER_VERSION, cells]))
    .digest('hex');
}

export function radiancePixels(radiance, age, quality, scale = 1, offset = 0) {
  if (radiance.length !== age.length || age.length !== quality.length)
    throw new Error('Black Marble field dimensions disagree');
  const rgba = Buffer.alloc(radiance.length * 4);
  for (let i = 0; i < radiance.length; i++) {
    const value = radiance[i] * scale + offset;
    // Collection 2: only code 0 is high quality. An older gap-filled
    // retrieval remains usable when today's retrieval is cloudy/poor.
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      age[i] === 255 ||
      (age[i] === 0 && quality[i] !== 0)
    )
      continue;
    const level = Math.min(1, Math.log1p(value) / Math.log1p(100)) * 5;
    const low = Math.min(4, Math.floor(level));
    for (let channel = 0; channel < 3; channel++)
      rgba[i * 4 + channel] = Math.round(
        COLORS[low][channel] +
          (COLORS[low + 1][channel] - COLORS[low][channel]) * (level - low),
      );
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

export function tileBounds({ z, x, y }) {
  const n = 2 ** z;
  const latitude = (row) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return [
    (x / n) * 360 - 180,
    latitude(y + 1),
    ((x + 1) / n) * 360 - 180,
    latitude(y),
  ];
}

export const overlaps = (a, b) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export function cellBounds(tile) {
  const match = /^h(\d{2})v(\d{2})$/.exec(tile);
  if (!match || +match[1] > 35 || +match[2] > 17)
    throw new Error('Invalid Black Marble cell');
  const west = +match[1] * 10 - 180;
  const north = 90 - +match[2] * 10;
  return [west, north - 10, west + 10, north];
}

/** Reproject pixel centres, preserving no-data rather than painting it black. */
export function renderGlobalTile(at, rasters, size = 256) {
  const out = Buffer.alloc(size * size * 4);
  const n = 2 ** at.z;
  const lookup = new Map(rasters.map((raster) => [raster.tile, raster]));
  for (let y = 0; y < size; y++) {
    const lat =
      (Math.atan(
        Math.sinh(Math.PI * (1 - (2 * (at.y + (y + 0.5) / size)) / n)),
      ) *
        180) /
      Math.PI;
    for (let x = 0; x < size; x++) {
      const lon = ((at.x + (x + 0.5) / size) / n) * 360 - 180;
      const h = Math.min(35, Math.floor((lon + 180) / 10));
      const v = Math.min(17, Math.floor((90 - lat) / 10));
      const key = `h${String(h).padStart(2, '0')}v${String(v).padStart(2, '0')}`;
      const raster = lookup.get(key) || lookup.get('overview');
      if (!raster) continue;
      const [west, south, east, north] = raster.bbox;
      const column = Math.min(
        raster.width - 1,
        Math.floor(((lon - west) / (east - west)) * raster.width),
      );
      const row = Math.min(
        raster.height - 1,
        Math.floor(((north - lat) / (north - south)) * raster.height),
      );
      if (column < 0 || row < 0) continue;
      const start = (row * raster.width + column) * 4;
      out.set(raster.data.subarray(start, start + 4), (y * size + x) * 4);
    }
  }
  return out;
}

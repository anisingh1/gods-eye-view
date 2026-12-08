import { interpolateCell } from './weatherGrid.js';

export const TEMPERATURE_TILE_SIZE = 256;
export const TEMPERATURE_TILE_HEADER = 16;
export const TEMPERATURE_TILE_MAGIC = 0x54455647;

/** Geographic imagery uses two columns and one row at level zero. */
export function temperatureTileBounds(z, x, y) {
  const width = 180 / 2 ** z;
  return {
    west: -180 + x * width,
    east: -180 + (x + 1) * width,
    north: 90 - y * width,
    south: 90 - (y + 1) * width,
  };
}

/** Validate a bounded scalar/image packet before it reaches the renderer. */
export function decodeTemperatureTile(buffer) {
  const count = TEMPERATURE_TILE_SIZE ** 2;
  const offset = TEMPERATURE_TILE_HEADER + count * 4;
  if (
    !(buffer instanceof ArrayBuffer) ||
    buffer.byteLength < offset + 8 ||
    buffer.byteLength > 1024 * 1024
  )
    throw new Error('Invalid temperature tile size');
  const view = new DataView(buffer);
  if (
    view.getUint32(0, true) !== TEMPERATURE_TILE_MAGIC ||
    view.getUint32(4, true) !== 1 ||
    view.getUint32(8, true) !== count ||
    view.getUint32(12, true) !== buffer.byteLength - offset ||
    view.getUint32(offset, false) !== 0x89504e47 ||
    view.getUint32(offset + 4, false) !== 0x0d0a1a0a
  )
    throw new Error('Invalid temperature tile packet');
  const values = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const value = view.getFloat32(TEMPERATURE_TILE_HEADER + i * 4, true);
    if (!Number.isFinite(value) || value < -150 || value > 80)
      throw new Error('Invalid temperature tile value');
    values[i] = value;
  }
  return { values, image: buffer.slice(offset) };
}

export function sampleTemperatureTile(values, bounds, lat, lon) {
  const size = TEMPERATURE_TILE_SIZE;
  const px = Math.max(
    0,
    Math.min(
      size - 1,
      ((lon - bounds.west) / (bounds.east - bounds.west)) * size - 0.5,
    ),
  );
  const py = Math.max(
    0,
    Math.min(
      size - 1,
      ((bounds.north - lat) / (bounds.north - bounds.south)) * size - 0.5,
    ),
  );
  const x = Math.floor(px),
    y = Math.floor(py);
  return interpolateCell(values, {
    a: y * size + x,
    b: y * size + Math.min(size - 1, x + 1),
    c: Math.min(size - 1, y + 1) * size + x,
    d: Math.min(size - 1, y + 1) * size + Math.min(size - 1, x + 1),
    tx: px - x,
    ty: py - y,
  });
}

const cell = { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 };

/** Reused bilinear cell in a north-to-south global grid; read before the next call. */
export function gridCell({ nx, ny, lo1, la1, dx, dy }, lon, lat) {
  const x = ((wrapLongitude(lon - lo1) + 360) % 360) / dx;
  const y = Math.max(0, Math.min(ny - 1, (la1 - lat) / dy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const left = ((x0 % nx) + nx) % nx;
  const right = (left + 1) % nx;
  cell.a = y0 * nx + left;
  cell.b = y0 * nx + right;
  cell.c = Math.min(ny - 1, y0 + 1) * nx + left;
  cell.d = Math.min(ny - 1, y0 + 1) * nx + right;
  cell.tx = x - x0;
  cell.ty = y - y0;
  return cell;
}

export function interpolateCell(values, { a, b, c, d, tx, ty }) {
  return (
    (values[a] * (1 - tx) + values[b] * tx) * (1 - ty) +
    (values[c] * (1 - tx) + values[d] * tx) * ty
  );
}
import { wrapLongitude } from '../geo/vector.js';

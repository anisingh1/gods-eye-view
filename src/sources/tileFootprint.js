import { tilesForBounds, tileToBBox } from '../data/tomtomTiles.js';

const cross = (a, b, c) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Convex ground envelope of sampled screen points. */
export function convexFootprint(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
      out.push(p);
    }
    return out;
  };
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse()).slice(0, -1)];
}

/** Intersect a convex footprint with XYZ tiles, nearest to the focus first. */
export function footprintTiles(polygon, zoom, near) {
  if (polygon.length < 3) return [];
  const bounds = {
    west: Math.min(...polygon.map((p) => p[0])),
    east: Math.max(...polygon.map((p) => p[0])),
    south: Math.min(...polygon.map((p) => p[1])),
    north: Math.max(...polygon.map((p) => p[1])),
  };
  const cos = Math.cos((near.lat * Math.PI) / 180);
  return tilesForBounds(bounds, zoom, { maxTiles: 4096 })
    .filter((t) => {
      const b = tileToBBox(t.z, t.x, t.y);
      const corners = [
        [b.west, b.south],
        [b.east, b.south],
        [b.east, b.north],
        [b.west, b.north],
      ];
      for (let i = 0; i < polygon.length; i++)
        if (
          corners.every(
            (p) =>
              cross(polygon[i], polygon[(i + 1) % polygon.length], p) < -1e-12,
          )
        )
          return false;
      return true;
    })
    .sort((a, b) => {
      const distance = (t) => {
        const box = tileToBBox(t.z, t.x, t.y);
        return (
          ((box.west + box.east) / 2 - near.lon) ** 2 * cos * cos +
          ((box.south + box.north) / 2 - near.lat) ** 2
        );
      };
      return distance(a) - distance(b) || a.y - b.y || a.x - b.x;
    });
}

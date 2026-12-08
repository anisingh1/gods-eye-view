import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { fromDegrees } from '../geo/ellipsoid.js';
import { clipTileLine } from '../sources/openFreeMap.js';
import { tileToBBox } from '../data/tomtomTiles.js';

const ROAD_LEVELS = {
  motorway: 0,
  trunk: 0,
  primary: 10,
  secondary: 11,
  tertiary: 12,
  minor: 14,
};
const PLACE_RANKS = {
  country: 0,
  state: 1,
  city: 2,
  town: 3,
  village: 4,
  hamlet: 5,
  neighbourhood: 6,
  borough: 6,
  aboriginal_lands: 6,
  island: 6,
};
const PLACE_KINDS = {
  continent: 'country',
  province: 'state',
  suburb: 'neighbourhood',
  quarter: 'neighbourhood',
  isolated_dwelling: 'hamlet',
};

export const OPENFREEMAP_LABEL_CREDITS = Object.freeze([
  { text: 'OpenFreeMap', href: 'https://openfreemap.org/', inline: true },
  {
    text: '© OpenMapTiles',
    href: 'https://www.openmaptiles.org/',
    inline: true,
  },
  {
    text: 'Data from OpenStreetMap',
    href: 'https://www.openstreetmap.org/copyright',
    inline: true,
  },
]);

/** Decode geographic label anchors and tile-clipped, screen-width road lines. */
export function decodeOpenFreeMapLabels(bytes, z, x, y, parsedTile = null) {
  const tile = parsedTile || new VectorTile(new PbfReader(bytes));
  const labels = [];
  const roads = [];
  const shields = new Set();
  let coordinates = 0;
  const tileLonLat = (point, extent) => {
    const n = 2 ** z;
    const lon = ((x + point.x / extent) / n) * 360 - 180;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y / extent)) / n))) *
        180) /
      Math.PI;
    return [lon, lat];
  };
  const anchor = (point, extent) => fromDegrees(...tileLonLat(point, extent));
  const box = tileToBBox(z, x, y);
  for (const name of [
    'place',
    'poi',
    'water_name',
    'aerodrome_label',
    'transportation_name',
    'transportation',
  ]) {
    const layer = tile.layers[name];
    if (!layer) continue;
    if (layer.length > 50_000)
      throw new Error('OpenFreeMap label feature limit exceeded');
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const p = feature.properties;
      const geometry = feature.loadGeometry();
      for (const part of geometry) coordinates += part.length;
      if (coordinates > 200_000)
        throw new Error('OpenFreeMap label geometry limit exceeded');
      const point = geometry[0]?.[0];
      if (!point) continue;
      if (name === 'transportation') {
        if (
          feature.type === 2 &&
          Object.hasOwn(ROAD_LEVELS, p.class) &&
          z >= ROAD_LEVELS[p.class]
        ) {
          const major = ['motorway', 'trunk', 'primary'].includes(p.class);
          let partIndex = 0;
          for (const part of geometry) {
            const coords = part.map((point) => tileLonLat(point, layer.extent));
            for (const clipped of clipTileLine(coords, box, 0)) {
              roads.push({
                id: `road:${z}/${x}/${y}:${i}:${partIndex++}`,
                positions: clipped.map(([lon, lat]) => fromDegrees(lon, lat)),
                widthPx: major ? 1.25 : 0.65,
                mode: 'draped',
                clampTo: 'both',
                style: {
                  kind: 'solid',
                  color: major
                    ? [219 / 255, 175 / 255, 102 / 255, 0.85]
                    : [189 / 255, 177 / 255, 145 / 255, 0.55],
                },
              });
            }
          }
        }
        continue;
      }
      if (name === 'transportation_name' && feature.type === 2) {
        if (Object.hasOwn(ROAD_LEVELS, p.class) && z < ROAD_LEVELS[p.class])
          continue;
        const text = p.ref;
        const shieldId = text;
        if (
          typeof text === 'string' &&
          text &&
          !shields.has(shieldId) &&
          z >= 7
        ) {
          shields.add(shieldId);
          const line = geometry[0];
          labels.push({
            id: `shield:${shieldId}:${z}/${x}/${y}`,
            title: text,
            kind: 'shield',
            priority: 7,
            position: anchor(line[Math.floor(line.length / 2)], layer.extent),
          });
        }
      }
      if (feature.type !== 1 && feature.type !== 2) continue;
      const title = p['name:en'] || p.name_en || p.name;
      if (typeof title !== 'string' || !title.trim()) continue;
      let kind = name === 'transportation_name' ? 'road' : p.class;
      if (name === 'place' && Object.hasOwn(PLACE_KINDS, kind))
        kind = PLACE_KINDS[kind];
      if (name === 'place' && !Object.hasOwn(PLACE_RANKS, kind)) continue;
      if (name === 'poi' && z < 13) continue;
      if (name === 'transportation_name' && z < 10) continue;
      const rank =
        name === 'place' ? PLACE_RANKS[kind] : kind === 'road' ? 7 : 8;
      const native =
        typeof p.name === 'string' && p.name !== title ? p.name : null;
      const line = geometry[0];
      const mid = (line.length - 1) / 2;
      const a = line[Math.floor(mid)];
      const b = line[Math.ceil(mid)];
      const position = anchor(
        feature.type === 2 ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : point,
        layer.extent,
      );
      const lonLat =
        feature.type === 1 ? `${point.x}/${point.y}` : `${a.x}/${a.y}`;
      labels.push({
        id: `${name}:${p.osm_id ?? feature.id ?? `${title}:${z}/${x}/${y}:${lonLat}`}`,
        title,
        native,
        kind,
        sourceClass: p.class,
        displayClass: Number.isFinite(p.rank) ? p.rank : null,
        priority: rank,
        providerPriority: Number.isFinite(p.rank) ? p.rank : 0,
        position,
      });
    }
  }
  return { labels, roads };
}

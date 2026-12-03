import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { createVectorTileSource } from '../sources/vectorTiles.js';
import { fromDegrees } from '../geo/ellipsoid.js';
import { tileToBBox } from '../data/tomtomTiles.js';

const ROAD_LEVELS = {
  motorway: 0,
  trunk: 0,
  primary: 6,
  secondary: 8,
  tertiary: 10,
  minor: 12,
};
const PLACE_RANKS = {
  country: 0,
  state: 1,
  city: 2,
  town: 3,
  village: 4,
  hamlet: 5,
  neighbourhood: 6,
};

/** Decode geographic label anchors separately from the roads' tile-local geometry. */
export function decodeTomTomMap(bytes, z, x, y) {
  const tile = new VectorTile(new PbfReader(bytes));
  const labels = [];
  const roads = [];
  const shields = new Set();
  let coordinates = 0;
  const anchor = (point, extent) => {
    const n = 2 ** z;
    const lon = ((x + point.x / extent) / n) * 360 - 180;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y / extent)) / n))) *
        180) /
      Math.PI;
    return fromDegrees(lon, lat);
  };
  for (const name of ['places', 'poi_basic', 'carto_labels', 'roads']) {
    const layer = tile.layers[name];
    if (!layer) continue;
    if (layer.length > 50_000)
      throw new Error('TomTom map feature limit exceeded');
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const p = feature.properties;
      const geometry = feature.loadGeometry();
      for (const part of geometry) coordinates += part.length;
      if (coordinates > 200_000)
        throw new Error('TomTom map geometry limit exceeded');
      const point = geometry[0]?.[0];
      if (!point) continue;
      if (name === 'roads' && feature.type === 2) {
        if (Object.hasOwn(ROAD_LEVELS, p.category)) {
          roads.push({ category: p.category, geometry, extent: layer.extent });
        }
        const text = p.shield_icon_text_0;
        const shieldId = p.shield_id_0 ?? text;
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
        continue;
      }
      if (feature.type !== 1) continue;
      const title = p.name_en ?? p['name_en-GB'] ?? p.name;
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        p.category === 'address_point'
      )
        continue;
      const kind = p.subcategory ?? p.category;
      if (name === 'places' && !Object.hasOwn(PLACE_RANKS, kind)) continue;
      if (name === 'poi_basic' && z < 13) continue;
      const rank = PLACE_RANKS[kind] ?? 7;
      const native =
        typeof p.name === 'string' && p.name !== title ? p.name : null;
      labels.push({
        id: `${name}:${p.id ?? feature.id ?? `${title}:${z}/${x}/${y}:${i}`}`,
        title,
        native,
        kind,
        displayClass: Number.isFinite(p.display_class) ? p.display_class : null,
        priority: rank,
        providerPriority: Number.isFinite(p.priority) ? p.priority : 0,
        position: anchor(point, layer.extent),
      });
    }
  }
  return { labels, roads };
}

export function createTomTomMapSource(fetchImpl) {
  const source = createVectorTileSource({
    template: '/api/tomtom/map/{z}/{x}/{y}.pbf',
    allowedOrigin: globalThis.location?.origin ?? 'http://localhost',
    decode: decodeTomTomMap,
    fetchImpl,
    maxTiles: 48,
    maxZoom: 22,
    maxEntries: 96,
    maxCacheBytes: 32 * 1024 * 1024,
  });
  return {
    ...source,
    async tile({ level: z, x, y }, signal) {
      const result = await source.fetchBounds(tileToBBox(z, x, y), {
        zoom: z,
        signal,
        tiles: [{ z, x, y }],
      });
      return result.tiles[0];
    },
  };
}

/** Thin, muted road lines without the provider's baked text or white casings. */
export function paintTomTomRoads(ctx, roads, zoom, size = 256) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const road of roads) {
    if (zoom < ROAD_LEVELS[road.category]) continue;
    const major = ['motorway', 'trunk', 'primary'].includes(road.category);
    ctx.strokeStyle = major
      ? 'rgba(219, 175, 102, 0.85)'
      : 'rgba(189, 177, 145, 0.55)';
    ctx.lineWidth = major ? 1.25 : 0.65;
    ctx.beginPath();
    for (const part of road.geometry) {
      if (!part.length) continue;
      ctx.moveTo(
        (part[0].x * size) / road.extent,
        (part[0].y * size) / road.extent,
      );
      for (let i = 1; i < part.length; i++) {
        ctx.lineTo(
          (part[i].x * size) / road.extent,
          (part[i].y * size) / road.extent,
        );
      }
    }
    ctx.stroke();
  }
}

export function tomtomRoadImagerySpec(source, onError) {
  return {
    kind: 'xyz',
    url: '/api/tomtom/map/{z}/{x}/{y}.pbf',
    tiling: 'webMercator',
    minLevel: 0,
    maxLevel: 22,
    tileSize: 256,
    zOrder: 100,
    credit: { text: '© TomTom', inline: true },
    maxConcurrentRequests: 4,
    async fetchTile({ tile, signal }) {
      try {
        const data = await source.tile(tile, signal);
        signal.throwIfAborted();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        paintTomTomRoads(canvas.getContext('2d'), data.roads, tile.level);
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value
                ? resolve(value)
                : reject(new Error('TomTom road tile could not be rendered')),
            'image/png',
          ),
        );
        signal.throwIfAborted();
        return { bytes: await blob.arrayBuffer(), contentType: 'image/png' };
      } catch (error) {
        if (!signal.aborted)
          onError(error, `${tile.level}/${tile.x}/${tile.y}`);
        throw error;
      }
    },
  };
}

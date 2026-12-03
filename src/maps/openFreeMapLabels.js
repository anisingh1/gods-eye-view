import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import {
  createOpenFreeMapSource,
  registerOpenFreeMapProjection,
} from '../sources/openFreeMap.js';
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

/** Decode geographic label anchors separately from the roads' tile-local geometry. */
export function decodeOpenFreeMapLabels(bytes, z, x, y, parsedTile = null) {
  const tile = parsedTile || new VectorTile(new PbfReader(bytes));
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
        if (feature.type === 2 && Object.hasOwn(ROAD_LEVELS, p.class)) {
          roads.push({ category: p.class, geometry, extent: layer.extent });
        }
        continue;
      }
      if (name === 'transportation_name' && feature.type === 2) {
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
        displayClass: Number.isFinite(p.rank) ? p.rank : null,
        priority: rank,
        providerPriority: Number.isFinite(p.rank) ? p.rank : 0,
        position,
      });
    }
  }
  return { labels, roads };
}

registerOpenFreeMapProjection('map-labels', decodeOpenFreeMapLabels);

export function createOpenFreeMapLabelSource(fetchImpl) {
  const source = createOpenFreeMapSource({
    projection: 'map-labels',
    fetchImpl,
    maxTiles: 48,
    maxZoom: 14,
    maxEntries: 96,
    maxCacheBytes: 32 * 1024 * 1024,
  });
  let metadata = null;
  async function getMetadata(signal) {
    const value = await source.getMetadata(signal);
    if (
      !Number.isInteger(value.maxzoom) ||
      value.maxzoom < 0 ||
      value.maxzoom > 22 ||
      (value.minzoom !== undefined &&
        (!Number.isInteger(value.minzoom) ||
          value.minzoom < 0 ||
          value.minzoom > Math.min(14, value.maxzoom)))
    )
      throw new Error('Invalid OpenFreeMap label metadata');
    metadata = { ...value, maxzoom: Math.min(14, value.maxzoom) };
    return metadata;
  }
  return {
    ...source,
    getMetadata,
    get maxZoom() {
      return metadata?.maxzoom ?? 14;
    },
    get template() {
      if (!metadata) throw new Error('OpenFreeMap label metadata is not ready');
      return metadata.template;
    },
    async tile({ level, x, y }, signal) {
      const meta = await getMetadata(signal);
      const z = Math.min(level, meta.maxzoom);
      const shift = 2 ** (level - z);
      x = Math.floor(x / shift);
      y = Math.floor(y / shift);
      const result = await source.fetchBounds(tileToBBox(z, x, y), {
        zoom: z,
        signal,
        tiles: [{ z, x, y }],
      });
      return result.tiles[0];
    },
    clear() {
      metadata = null;
      source.clear();
    },
  };
}

/** Thin, muted road lines without the provider's baked text or white casings. */
export function paintOpenFreeMapRoads(ctx, roads, zoom, size = 256) {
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

export function openFreeMapRoadImagerySpec(source, onError) {
  return {
    kind: 'xyz',
    url: source.template,
    tiling: 'webMercator',
    minLevel: 0,
    maxLevel: source.maxZoom,
    tileSize: 256,
    zOrder: 100,
    maxConcurrentRequests: 4,
    async fetchTile({ tile, signal }) {
      try {
        const data = await source.tile(tile, signal);
        signal.throwIfAborted();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        paintOpenFreeMapRoads(canvas.getContext('2d'), data.roads, tile.level);
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value
                ? resolve(value)
                : reject(
                    new Error('OpenFreeMap road tile could not be rendered'),
                  ),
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

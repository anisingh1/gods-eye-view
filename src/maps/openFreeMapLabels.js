import {
  createOpenFreeMapSource,
  registerOpenFreeMapProjection,
} from '../sources/openFreeMap.js';
import { tileToBBox } from '../data/tomtomTiles.js';
import { decodeOpenFreeMapLabels } from './openFreeMapLabelGeometry.js';
import { createMapLabelWorker } from './openFreeMapLabelWorker.js';

export {
  decodeOpenFreeMapLabels,
  OPENFREEMAP_LABEL_CREDITS,
} from './openFreeMapLabelGeometry.js';

const processor = createMapLabelWorker();
const supported = () => typeof Worker === 'function';
registerOpenFreeMapProjection(
  'map-labels',
  (bytes, z, x, y, _parsed, signal) => {
    if (!supported()) return decodeOpenFreeMapLabels(bytes, z, x, y);
    // The shared source retains its bytes; only a private copy is transferred.
    const copy = bytes.slice();
    return processor.run('decode', { bytes: copy, z, x, y }, signal, [
      copy.buffer ?? copy,
    ]);
  },
  { parsedTile: false },
);

export function createOpenFreeMapLabelSource(fetchImpl) {
  let releaseWorker = null;
  const retain = () => {
    if (releaseWorker) return;
    releaseWorker = processor.retain();
    if (supported()) processor.warm();
    if (!supported() && typeof window !== 'undefined')
      console.warn(
        '[Map labels] Background decoding is unavailable; using main-thread vector decoding.',
      );
  };
  const source = createOpenFreeMapSource({
    projection: 'map-labels',
    fetchImpl,
    maxTiles: 48,
    maxZoom: 22,
    maxEntries: 96,
    maxCacheBytes: 32 * 1024 * 1024,
    timingScope: 'map-labels',
  });
  let metadata = null;
  async function getMetadata(signal) {
    retain();
    const value = await source.getMetadata(signal);
    if (
      !Number.isInteger(value.maxzoom) ||
      value.maxzoom < 0 ||
      value.maxzoom > 22 ||
      (value.minzoom !== undefined &&
        (!Number.isInteger(value.minzoom) ||
          value.minzoom < 0 ||
          value.minzoom > value.maxzoom))
    )
      throw new Error('Invalid OpenFreeMap label metadata');
    metadata = value;
    return metadata;
  }
  return {
    ...source,
    getMetadata,
    fetchBounds(...args) {
      retain();
      return source.fetchBounds(...args);
    },
    get maxZoom() {
      return metadata?.maxzoom ?? 22;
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
      releaseWorker?.();
      releaseWorker = null;
    },
  };
}

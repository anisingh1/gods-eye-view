import { readResponseBytesCapped } from '../../sources/httpBody.js';
import { createHistoryCache } from '../../sources/historyCache.js';
import {
  isGlobalInfrared,
  weatherImageUrl,
  WEATHER_IMAGE_SIZES,
} from './source.js';
import { MAX_MOSAIC_BYTES } from './infraredImage.js';

// Keep compressed PNGs rather than the archive's decoded canvases.
const MAX_HISTORY_BYTES = 25 * MAX_MOSAIC_BYTES;

/** Per-layer image bytes shared by background history loading and display. */
export function createWeatherHistoryCache({ fetchImpl, timeoutMs }) {
  const parsed = (url) => new URL(url, 'http://localhost');
  const cache = createHistoryCache({
    timeoutMs,
    maxBytes: MAX_HISTORY_BYTES,
    maxEntries: (url) => {
      const { pathname, searchParams } = parsed(url);
      return pathname.endsWith('/tile')
        ? 2048
        : isGlobalInfrared(searchParams.get('product')) &&
            !searchParams.has('bbox')
          ? 25
          : 64;
    },
    sizeOf: (value) => value.byteLength,
    async load(url, { signal }) {
      const response = await fetchImpl(url, { signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(new Error(`Weather HTTP ${response.status}`), {
          statusCode: response.status,
        });
      }
      const { pathname, searchParams } = parsed(url);
      const limit = pathname.endsWith('/tile')
        ? MAX_MOSAIC_BYTES + 65_536
        : isGlobalInfrared(searchParams.get('product')) &&
            !searchParams.has('bbox')
          ? MAX_MOSAIC_BYTES
          : 16 * 1024 * 1024;
      return readResponseBytesCapped(response, limit, signal);
    },
  });
  const cacheable = (url) =>
    typeof url === 'string' &&
    (url.startsWith('/api/weather/image?') ||
      url.startsWith('/api/weather/tile?')) &&
    Object.hasOwn(WEATHER_IMAGE_SIZES, parsed(url).searchParams.get('product'));

  return {
    async fetch(url, options = {}) {
      if (!cacheable(url)) return fetchImpl(url, options);
      const data = await cache.get(url, options);
      return new Response(data, { headers: { 'Content-Type': 'image/png' } });
    },
    has: cache.has,
    preloadUrls: cache.preload,
    preload(snapshot, size, options) {
      return cache.preload(
        snapshot.times
          .filter((time) => time !== snapshot.latest)
          .map((time) => weatherImageUrl(snapshot.product, time, size)),
        options,
      );
    },
    clear: cache.clear,
    getDiagnostics: cache.getDiagnostics,
  };
}

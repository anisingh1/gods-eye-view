import { readResponseJsonCapped } from './httpBody.js';

const TTL = 600_000;
const MAX_AGE = 2 * 3600_000;
const keyOf = ({ lat, lon }) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

/** Viewport-driven current conditions, independent of the forecast raster. */
export function createCityTemperatureSource({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();
  let retryAt = 0;
  let problem = null;
  const sample = (lat, lon) => {
    const held = cache.get(keyOf({ lat, lon }));
    return held && now() < held.expires ? held.value : null;
  };
  return {
    sample,
    async load(points, { signal, onChange = () => {} } = {}) {
      signal?.throwIfAborted();
      if (now() < retryAt) throw problem;
      const unique = new Map(points.map((point) => [keyOf(point), point]));
      const queue = [...unique].filter(([key]) => {
        const held = cache.get(key);
        return !held || now() >= held.expires;
      });
      let cursor = 0;
      let failure = null;
      const worker = async () => {
        while (!failure && cursor < queue.length) {
          const [key, { lat, lon }] = queue[cursor++];
          signal?.throwIfAborted();
          try {
            const response = await fetchImpl(
              `/api/city-temperature?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`,
              {
                signal: signal
                  ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
                  : AbortSignal.timeout(15_000),
              },
            );
            const value = await readResponseJsonCapped(
              response,
              16 * 1024,
              signal,
            );
            if (!response.ok)
              throw new Error(
                value?.error || `City temperatures HTTP ${response.status}`,
              );
            const at = Date.parse(value?.at);
            if (
              value?.source !== 'OpenWeather Current Weather' ||
              value.units !== '°C' ||
              !Number.isFinite(value.temperature) ||
              !Number.isFinite(at) ||
              at > now() + 600_000 ||
              now() - at >= MAX_AGE
            )
              throw new Error('Invalid or outdated city temperatures');
            signal?.throwIfAborted();
            cache.delete(key);
            cache.set(key, {
              value,
              expires: Math.min(now() + TTL, at + MAX_AGE),
            });
            while (cache.size > 1024) cache.delete(cache.keys().next().value);
            onChange();
          } catch (error) {
            failure ??= error;
          }
        }
      };
      await Promise.allSettled(
        Array.from({ length: Math.min(3, queue.length) }, worker),
      );
      signal?.throwIfAborted();
      if (failure) {
        problem = failure;
        retryAt = now() + 60_000;
        throw failure;
      }
      problem = null;
      retryAt = 0;
    },
  };
}

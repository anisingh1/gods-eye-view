import { readResponseBytesCapped } from '../../sources/httpBody.js';
import {
  requestWithDeadline,
  waitForSignal,
} from '../../sources/requestDeadline.js';
import { isGlobalInfrared, weatherImageUrl } from './source.js';
import { MAX_MOSAIC_BYTES } from './infraredImage.js';

// Keep compressed PNGs, not 25 decoded canvases (200 MiB before GPU copies).
const MAX_HISTORY_BYTES = 25 * MAX_MOSAIC_BYTES;

/** Per-layer image bytes shared by background history loading and display. */
export function createWeatherHistoryCache({ fetchImpl, timeoutMs }) {
  const cached = new Map();
  const pending = new Map();
  let bytes = 0;

  async function fetchFrame(url, options = {}) {
    if (typeof url !== 'string' || !url.startsWith('/api/weather/image?'))
      return fetchImpl(url, options);
    const query = new URL(url, 'http://localhost').searchParams;
    if (!isGlobalInfrared(query.get('product')) || query.has('bbox'))
      return fetchImpl(url, options);
    const { signal } = options;
    signal?.throwIfAborted();
    let data = cached.get(url);
    if (data) {
      cached.delete(url);
      cached.set(url, data);
    } else {
      let entry = pending.get(url);
      if (entry?.controller.signal.aborted) entry = null;
      if (!entry) {
        const controller = new AbortController();
        entry = { controller, users: 0 };
        const owner = entry;
        entry.promise = requestWithDeadline(
          async (active) => {
            const response = await fetchImpl(url, {
              ...options,
              signal: active,
            });
            if (!response.ok) {
              await response.body?.cancel();
              throw new Error(`Weather HTTP ${response.status}`);
            }
            const value = await readResponseBytesCapped(
              response,
              MAX_MOSAIC_BYTES,
              active,
            );
            active.throwIfAborted();
            while (
              cached.size >= 25 ||
              bytes + value.byteLength > MAX_HISTORY_BYTES
            ) {
              const key = cached.keys().next().value;
              bytes -= cached.get(key).byteLength;
              cached.delete(key);
            }
            cached.set(url, value);
            bytes += value.byteLength;
            return value;
          },
          { signal: controller.signal, timeoutMs },
        ).finally(() => {
          if (pending.get(url) === owner) pending.delete(url);
        });
        pending.set(url, entry);
      }
      entry.users++;
      try {
        data = await waitForSignal(entry.promise, signal);
      } finally {
        if (--entry.users === 0) entry.controller.abort();
      }
    }
    signal?.throwIfAborted();
    return new Response(data, { headers: { 'Content-Type': 'image/png' } });
  }

  return {
    fetch: fetchFrame,
    async preload(snapshot, size, { signal }) {
      const times = snapshot.times.filter((time) => time !== snapshot.latest);
      let next = 0;
      const errors = [];
      const worker = async () => {
        while (next < times.length) {
          signal.throwIfAborted();
          const time = times[next++];
          try {
            await fetchFrame(weatherImageUrl(snapshot.product, time, size), {
              signal,
            });
          } catch (error) {
            signal.throwIfAborted();
            errors.push(error);
          }
        }
      };
      await Promise.all([worker(), worker()]);
      signal.throwIfAborted();
      if (errors.length)
        throw new AggregateError(
          errors,
          'Some historical cloud images could not be preloaded',
        );
    },
    clear() {
      for (const entry of pending.values()) entry.controller.abort();
      pending.clear();
      cached.clear();
      bytes = 0;
    },
    getDiagnostics: () => ({
      frames: cached.size,
      bytes,
      pending: pending.size,
    }),
  };
}

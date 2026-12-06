import { requestWithDeadline, waitForSignal } from './requestDeadline.js';

/** Bounded history shared by background loaders and foreground playback. */
export function createHistoryCache({
  load,
  sizeOf,
  maxBytes,
  maxEntries,
  timeoutMs,
}) {
  const cached = new Map();
  const pending = new Map();
  let bytes = 0;

  async function get(key, { signal } = {}) {
    signal?.throwIfAborted();
    const found = cached.get(key);
    if (found) {
      cached.delete(key);
      cached.set(key, found);
      return found.value;
    }
    let entry = pending.get(key);
    if (entry?.controller.signal.aborted) entry = null;
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, users: 0 };
      const owner = entry;
      entry.promise = requestWithDeadline(
        async (active) => {
          const value = await load(key, { signal: active });
          active.throwIfAborted();
          const size = sizeOf(value);
          const limit =
            typeof maxEntries === 'function' ? maxEntries(key) : maxEntries;
          if (size <= maxBytes) {
            while (cached.size >= limit || bytes + size > maxBytes) {
              const oldest = cached.keys().next().value;
              bytes -= cached.get(oldest).bytes;
              cached.delete(oldest);
            }
            cached.set(key, { value, bytes: size });
            bytes += size;
          }
          return value;
        },
        {
          signal: controller.signal,
          timeoutMs:
            typeof timeoutMs === 'function' ? timeoutMs(key) : timeoutMs,
        },
      ).finally(() => {
        if (pending.get(key) === owner) pending.delete(key);
      });
      pending.set(key, entry);
    }
    entry.users++;
    try {
      return await waitForSignal(entry.promise, signal);
    } finally {
      if (--entry.users === 0) entry.controller.abort();
    }
  }

  return {
    get,
    has: (key) => cached.has(key) || pending.has(key),
    invalidate(key) {
      const entry = cached.get(key);
      if (entry) bytes -= entry.bytes;
      cached.delete(key);
      pending.get(key)?.controller.abort();
      pending.delete(key);
    },
    async preload(keys, { signal }) {
      let next = 0;
      const errors = [];
      const worker = async () => {
        while (next < keys.length) {
          signal.throwIfAborted();
          const key = keys[next++];
          try {
            await get(key, { signal });
          } catch (error) {
            signal.throwIfAborted();
            errors.push(error);
          }
        }
      };
      await Promise.all([worker(), worker()]);
      signal.throwIfAborted();
      if (keys.some((key) => !cached.has(key)))
        errors.push(
          new Error(
            'History exceeds the browser cache budget or has missing frames',
          ),
        );
      if (errors.length)
        throw new AggregateError(errors, 'Some history could not be preloaded');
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

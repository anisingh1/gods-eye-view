import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistoryCache } from './historyCache.js';

test('history memory is bounded and an oversized archive is explicitly reported', async () => {
  const calls = [];
  const cache = createHistoryCache({
    load: async (key) => {
      calls.push(key);
      return new Uint8Array(4);
    },
    sizeOf: (value) => value.byteLength,
    maxBytes: 8,
    maxEntries: 10,
    timeoutMs: 1000,
  });
  await assert.rejects(
    cache.preload([0, 1, 2], {
      signal: new AbortController().signal,
    }),
    AggregateError,
  );
  assert.equal(cache.getDiagnostics().bytes, 8);
  await cache.get(0);
  assert.deepEqual(calls, [0, 1, 2, 0]);
  cache.clear();
});

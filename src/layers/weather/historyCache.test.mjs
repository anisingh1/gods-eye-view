import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherHistoryCache } from './historyCache.js';
import { weatherImageUrl, weatherTileUrl } from './source.js';

const times = Array.from({ length: 25 }, (_, i) =>
  new Date(Date.UTC(2026, 11, 1, i * 3)).toISOString(),
);
const snapshot = { product: 'clouds', times, latest: times.at(-1) };
const size = { width: 2048, height: 1024 };
const url = (time) => weatherImageUrl(snapshot.product, time, size);
const signal = () => new AbortController().signal;
const turn = () => new Promise((resolve) => setImmediate(resolve));

test('global precipitation retains full images, detail windows and tiles for repeated playback', async () => {
  for (const product of ['radar']) {
    const calls = [];
    const cache = createWeatherHistoryCache({
      timeoutMs: 1000,
      fetchImpl: async (url) => {
        calls.push(url);
        return new Response(new Uint8Array([1, 2]));
      },
    });
    const urls = times.slice(0, 13).flatMap((time) => [
      weatherImageUrl(product, time),
      weatherImageUrl(product, time, undefined, {
        west: -110,
        south: 30,
        east: -100,
        north: 35,
      }),
      weatherTileUrl(product, time, { size: 256 })
        .replace('{z}', '6')
        .replace('{x}', '27')
        .replace('{y}', '19'),
    ]);
    await cache.preloadUrls(urls, { signal: signal() });
    for (let replay = 0; replay < 2; replay++)
      for (const url of urls)
        assert.deepEqual(
          new Uint8Array(await (await cache.fetch(url)).arrayBuffer()),
          new Uint8Array([1, 2]),
        );
    assert.equal(
      calls.length,
      urls.length,
      'playback reuses every warmed representation',
    );
    cache.clear();
  }
});

test('enabling can preload the whole archive with two workers and replay twice without any more API calls', async () => {
  let calls = 0,
    active = 0,
    peak = 0;
  const cache = createWeatherHistoryCache({
    timeoutMs: 1000,
    fetchImpl: async () => {
      calls++;
      peak = Math.max(peak, ++active);
      await turn();
      active--;
      return new Response(new Uint8Array([1, 2, 3]));
    },
  });
  await cache.fetch(url(snapshot.latest));
  await cache.preload(snapshot, size, { signal: signal() });
  assert.equal(peak, 2);
  assert.equal(calls, 25);
  for (let replay = 0; replay < 2; replay++)
    for (const time of times)
      assert.deepEqual(
        new Uint8Array(await (await cache.fetch(url(time))).arrayBuffer()),
        new Uint8Array([1, 2, 3]),
      );
  assert.equal(calls, 25, 'replays make no additional image API calls');
  assert.deepEqual(cache.getDiagnostics(), {
    frames: 25,
    bytes: 75,
    pending: 0,
  });
  cache.clear();
  assert.equal(cache.getDiagnostics().bytes, 0);
  await cache.fetch(url(times[0]));
  assert.equal(calls, 26, 'clearing releases the archive');
  cache.clear();
});

test('playback shares a pending preload and cancelling preload does not cancel the displayed frame', async () => {
  const requests = [];
  const cache = createWeatherHistoryCache({
    timeoutMs: 1000,
    fetchImpl: (url, { signal }) =>
      new Promise((resolve) => requests.push({ url, signal, resolve })),
  });
  const controller = new AbortController();
  const preload = cache.preload(snapshot, size, { signal: controller.signal });
  const rejected = assert.rejects(preload, { name: 'AbortError' });
  await turn();
  const display = cache.fetch(url(times[0]), { signal: signal() });
  controller.abort();
  await rejected;
  assert.equal(requests.length, 2);
  assert.equal(
    requests[0].signal.aborted,
    false,
    'display still owns the request',
  );
  assert.equal(
    requests[1].signal.aborted,
    true,
    'unneeded preload is cancelled',
  );
  requests[0].resolve(new Response(new Uint8Array([4])));
  await display;
  cache.clear();
  requests[1].resolve(new Response(new Uint8Array([5])));
  await turn();
  assert.equal(
    cache.getDiagnostics().frames,
    0,
    'cancelled late responses never repopulate the cache',
  );
});

test('failed history preloads are reported, other frames finish, and playback can retry the failed image', async () => {
  let fail = true;
  const calls = [];
  const cache = createWeatherHistoryCache({
    timeoutMs: 1000,
    fetchImpl: async (target) => {
      calls.push(target);
      return target === url(times[0]) && fail
        ? new Response(null, { status: 503 })
        : new Response(new Uint8Array([1]));
    },
  });
  await assert.rejects(
    cache.preload(snapshot, size, { signal: signal() }),
    AggregateError,
  );
  assert.equal(calls.length, 24);
  assert.equal(cache.getDiagnostics().frames, 23);
  fail = false;
  await cache.fetch(url(times[0]));
  assert.equal(calls.length, 25);
  cache.clear();
});

test('the compressed history cache evicts old frames after 25 and keeps image sizes separate', async () => {
  let calls = 0;
  const cache = createWeatherHistoryCache({
    timeoutMs: 1000,
    fetchImpl: async () => {
      calls++;
      return new Response(new Uint8Array([1]));
    },
  });
  for (const time of times) await cache.fetch(url(time));
  await cache.fetch(weatherImageUrl('clouds', times[0], { width: 1024, height: 512 }));
  assert.equal(cache.getDiagnostics().frames, 25);
  await cache.fetch(url(times[0]));
  assert.equal(calls, 27, 'the evicted full-size image is not the smaller image');
  cache.clear();
});

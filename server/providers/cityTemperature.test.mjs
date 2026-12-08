import test from 'node:test';
import assert from 'node:assert/strict';
import { cityTemperatureProxy } from './cityTemperature.js';

const start = Date.parse('2026-12-08T15:00:00Z');
function install(options) {
  let handler;
  const postHook = cityTemperatureProxy(options).configureServer({
    middlewares: { use(_route, callback) { handler = callback; } },
  });
  assert.equal(postHook, undefined, 'Vite must not call the middleware stack as a post-install hook');
  return async (url = '/?lat=28.6&lon=77.2', headers = {}) => {
    const res = {
      headers: {},
      setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers); },
      end(value) { this.body = JSON.parse(value); },
    };
    await handler({ url, method: 'GET', headers: { host: 'localhost', ...headers }, socket: { remoteAddress: '127.0.0.1' } }, res);
    return res;
  };
}
test('current conditions require a server key and valid same-origin coordinates', async () => {
  let calls = 0;
  const request = install({ environment: {}, fetchImpl: () => { calls++; } });
  assert.match((await request()).body.error, /OPENWEATHER_API_KEY/);
  assert.equal((await request('/?lat=&lon=77')).statusCode, 400);
  assert.equal((await request('/?lat=91&lon=77')).statusCode, 400);
  assert.equal((await request('/?lat=0&lon=0', { origin: 'https://foreign.example' })).statusCode, 403);
  assert.equal(calls, 0);
});

test('current conditions are metric, bounded, coalesced and cached independently of the heatmap', async () => {
  let now = start, calls = 0, finish;
  const request = install({
    environment: { OPENWEATHER_API_KEY: 'test-secret' },
    now: () => now,
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url.hostname, 'api.openweathermap.org');
      assert.equal(url.pathname, '/data/2.5/weather');
      assert.equal(url.searchParams.get('units'), 'metric');
      assert.equal(url.searchParams.get('appid'), 'test-secret');
      assert.equal(options.redirect, 'error');
      await new Promise(resolve => { finish = resolve; });
      return Response.json({ cod: 200, dt: now / 1000, main: { temp: 17 } });
    },
  });
  const one = request(), two = request();
  finish();
  const [a, b] = await Promise.all([one, two]);
  assert.equal(calls, 1);
  assert.deepEqual(a.body, b.body);
  assert.equal(a.body.temperature, 17);
  assert.equal(a.body.at, new Date(now).toISOString());
  assert.ok(!JSON.stringify(a).includes('test-secret'));
  await request();
  assert.equal(calls, 1);
  now += 600_001;
  const next = request();
  finish();
  await next;
  assert.equal(calls, 2);
});

test('upstream errors never leak credential URLs or become successful temperatures', async () => {
  const request = install({
    environment: { OPENWEATHER_API_KEY: 'test-secret' },
    now: () => start,
    fetchImpl: async () => { throw new Error('https://upstream?appid=test-secret'); },
  });
  const response = await request();
  assert.equal(response.statusCode, 503);
  assert.match(response.body.error, /network/);
  assert.ok(!JSON.stringify(response).includes('test-secret'));
});

test('outdated, future, malformed and oversized temperatures are rejected', async () => {
  for (const body of [
    { dt: (start - 3 * 3600_000) / 1000, main: { temp: 17 } },
    { dt: (start + 3600_000) / 1000, main: { temp: 17 } },
    { dt: start / 1000, main: { temp: '17' } },
    { dt: start / 1000, main: { temp: 999 } },
    { dt: start / 1000, main: { temp: 17 }, padding: 'x'.repeat(65536) },
  ]) {
    const request = install({
      environment: { OPENWEATHER_API_KEY: 'fixture' },
      now: () => start,
      fetchImpl: async () => Response.json(body),
    });
    assert.equal((await request()).statusCode, 503);
  }
});

test('account-wide quota and upstream rate limits stop fan-out', async () => {
  let calls = 0;
  const request = install({
    environment: { OPENWEATHER_API_KEY: 'fixture', GEV_RATELIMIT_OPENWEATHER_PER_MIN: '1' },
    now: () => start,
    fetchImpl: async () => { calls++; return Response.json({ dt: start / 1000, main: { temp: 0 } }); },
  });
  assert.equal((await request('/?lat=0&lon=0')).body.temperature, 0);
  assert.equal((await request('/?lat=1&lon=1')).statusCode, 429);
  assert.equal(calls, 1);
  let upstreamCalls = 0;
  const limited = install({
    environment: { OPENWEATHER_API_KEY: 'fixture' },
    now: () => start,
    fetchImpl: async () => { upstreamCalls++; return new Response('limit', { status: 429 }); },
  });
  assert.equal((await limited()).statusCode, 429);
  assert.equal((await limited('/?lat=1&lon=1')).statusCode, 429);
  assert.equal(upstreamCalls, 1);
});

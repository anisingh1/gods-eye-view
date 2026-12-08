import test from 'node:test';
import assert from 'node:assert/strict';
import { createCityTemperatureSource } from './cityTemperatures.js';

const start = Date.parse('2026-12-08T15:00:00Z');
const reading = (at = start, temperature = 17) => ({
  source: 'OpenWeather Current Weather',
  temperature,
  units: '°C',
  at: new Date(at).toISOString(),
});

test('current city requests deduplicate coordinates, cache readings and refresh without inventing values', async () => {
  let now = start;
  const urls = [];
  const source = createCityTemperatureSource({
    now: () => now,
    fetchImpl: async (url) => {
      urls.push(url);
      return Response.json(reading(now));
    },
  });
  assert.equal(source.sample(28.6, 77.2), null);
  let changes = 0;
  const point = { lat: 28.6, lon: 77.2 };
  await source.load([point, point], {
    onChange: () => {
      changes++;
    },
  });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /^\/api\/city-temperature\?lat=28.6000&lon=77.2000$/);
  assert.equal(changes, 1);
  assert.equal(source.sample(28.6, 77.2).temperature, 17);
  await source.load([point]);
  assert.equal(urls.length, 1);
  now += 600_001;
  assert.equal(source.sample(28.6, 77.2), null);
  await source.load([point]);
  assert.equal(urls.length, 2);
});

test('city provider failures back off, never become a forecast, and reject outdated readings', async () => {
  let now = start,
    calls = 0;
  const source = createCityTemperatureSource({
    now: () => now,
    fetchImpl: async () => {
      calls++;
      return calls === 1
        ? Response.json(
            { error: 'OPENWEATHER_API_KEY required' },
            { status: 503 },
          )
        : Response.json(reading(start - 3 * 3600_000));
    },
  });
  const points = [
    { lat: 0, lon: 0 },
    { lat: 10, lon: 10 },
  ];
  await assert.rejects(source.load(points), /OPENWEATHER_API_KEY/);
  await assert.rejects(source.load(points), /OPENWEATHER_API_KEY/);
  assert.equal(
    calls,
    2,
    'a failure stops the queue after its bounded in-flight requests',
  );
  assert.equal(source.sample(0, 0), null);
  now += 60_001;
  await assert.rejects(source.load(points), /outdated/);
  assert.equal(source.sample(0, 0), null);
});

test('disabling during an abort-insensitive request cannot publish a late city reading', async () => {
  let resolve;
  const source = createCityTemperatureSource({
    now: () => start,
    fetchImpl: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });

  const controller = new AbortController();
  const pending = source.load([{ lat: 0, lon: 0 }], {
    signal: controller.signal,
  });
  controller.abort();
  resolve(Response.json(reading()));
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(source.sample(0, 0), null);
});

test('visible city readings load concurrently within the shared upstream concurrency budget', async () => {
  let active = 0,
    peak = 0;
  const finish = [];
  const source = createCityTemperatureSource({
    now: () => start,
    fetchImpl: () => {
      active++;
      peak = Math.max(peak, active);
      return new Promise((resolve) =>
        finish.push(() => {
          active--;
          resolve(Response.json(reading()));
        }),
      );
    },
  });
  const job = source.load(
    Array.from({ length: 7 }, (_, lat) => ({ lat, lon: 0 })),
  );
  assert.equal(
    active,
    3,
    'three visible cities start together, rather than one at a time',
  );
  while (finish.length || active) {
    finish.splice(0).forEach((done) => done());
    await new Promise((resolve) => setImmediate(resolve));
  }
  await job;
  assert.equal(peak, 3);
  assert.equal(source.sample(6, 0).temperature, 17);
});

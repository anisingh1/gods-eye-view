import assert from 'node:assert/strict';
import test from 'node:test';
import { createGeocodePlaceService } from './places.js';

const answer = {
  place: { label: 'Tokyo, Japan', lat: 35.68, lng: 139.76 },
  answered: true,
};

test('place lookups are cached by name for a while, and failures are not', async () => {
  let clock = 0;
  const requests = [];
  let fail = true;
  const places = createGeocodePlaceService({
    now: () => clock,
    cacheMs: 1000,
    geocoder: {
      async geocode(name) {
        requests.push(name);
        if (fail) throw new Error('Geocode unavailable');
        return answer;
      },
    },
  });
  await assert.rejects(places.resolve('Tokyo'), /Geocode unavailable/);
  fail = false;
  const first = await places.resolve('Tokyo');
  assert.deepEqual(first.point, { lat: 35.68, lon: 139.76 });
  assert.equal(await places.resolve(' tokyo '), first);
  assert.equal(requests.length, 2);
  clock = 2000;
  await places.resolve('Tokyo');
  assert.equal(requests.length, 3);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(places.resolve('Tokyo', { signal: aborted.signal }));
});

test('a lookup every caller abandoned is cancelled and not reused', async () => {
  const signals = [];
  const places = createGeocodePlaceService({
    geocoder: {
      geocode(name, { signal }) {
        signals.push(signal);
        if (signals.length === 1)
          return new Promise((resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason)),
          );
        return Promise.resolve(answer);
      },
    },
  });
  const caller = new AbortController();
  const first = places.resolve('Tokyo', { signal: caller.signal });
  caller.abort();
  await assert.rejects(first);
  assert.equal(signals[0].aborted, true);
  const again = await places.resolve('Tokyo');
  assert.deepEqual(again.point, { lat: 35.68, lon: 139.76 });
  assert.equal(signals.length, 2);
});

test('a shared lookup outlives one cancelled caller, and times out on its own', async () => {
  let release;
  const signals = [];
  const places = createGeocodePlaceService({
    timeoutMs: 50,
    geocoder: {
      geocode(name, { signal }) {
        signals.push(signal);
        if (name.includes('Slow'))
          return new Promise((resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason)),
          );
        return new Promise((resolve) => {
          release = () => resolve(answer);
        });
      },
    },
  });
  const leaving = new AbortController();
  const gone = places.resolve('Tokyo', { signal: leaving.signal });
  const staying = places.resolve('Tokyo', {
    signal: new AbortController().signal,
  });
  leaving.abort();
  await assert.rejects(gone);
  assert.equal(signals[0].aborted, false);
  release();
  assert.deepEqual((await staying).point, { lat: 35.68, lon: 139.76 });
  await assert.rejects(
    places.resolve('Slow'),
    (error) => error.name === 'TimeoutError',
  );
  await places.resolve('Slow').catch(() => {});
  assert.equal(signals.length, 3, 'a timed-out lookup is not cached');
});

const mukteshwar = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [79.6480433, 29.4720782] },
  properties: {
    name: 'Mukteshwar',
    state: 'Uttarakhand',
    country: 'India',
    osm_key: 'place',
    osm_value: 'village',
  },
};

test('named tool areas use Photon when Google refuses and Nominatim is not configured', async () => {
  const requests = [];
  const places = createGeocodePlaceService({
    resolveApiKey: () => 'test-key',
    fetchImpl: async (url) => {
      requests.push(String(url));
      if (String(url).startsWith('/api/google/geocode?'))
        return Response.json({ status: 'REQUEST_DENIED', results: [] });
      assert.equal(new URL(url).hostname, 'photon.komoot.io');
      return Response.json({ features: [mukteshwar] });
    },
  });
  const result = await places.resolve('Mukteshwar');
  assert.deepEqual(result.point, { lat: 29.4720782, lon: 79.6480433 });
  assert.equal(result.name, 'Mukteshwar, Uttarakhand, India');
  assert.equal(requests.length, 2);
  assert.ok(result.bounds.west < result.point.lon);
  assert.ok(result.bounds.east > result.point.lon);
});

test('a configured Google geocoder supplies bounds without calling other providers', async () => {
  const viewport = {
    southwest: { lat: 29.46, lng: 79.63 },
    northeast: { lat: 29.49, lng: 79.67 },
  };
  const places = createGeocodePlaceService({
    resolveApiKey: () => 'test-key',
    fetchImpl: async (url) => {
      assert.equal(url, '/api/google/geocode?address=Mukteshwar');
      return Response.json({
        status: 'OK',
        results: [
          {
            formatted_address: 'Mukteshwar, India',
            geometry: {
              location: { lat: 29.4720782, lng: 79.6480433 },
              viewport,
            },
          },
        ],
      });
    },
  });
  assert.deepEqual((await places.resolve('Mukteshwar')).bounds, {
    west: 79.63,
    south: 29.46,
    east: 79.67,
    north: 29.49,
  });
});

test('geocoding failures are explicit and retryable; an answered miss remains a miss', async () => {
  let outage = true;
  const places = createGeocodePlaceService({
    fetchImpl: async (url) => {
      if (url === '/api/geocode/status')
        return Response.json({ configured: false });
      const request = new URL(url);
      assert.equal(request.hostname, 'photon.komoot.io');
      if (outage) return new Response(null, { status: 503 });
      return Response.json({
        features:
          request.searchParams.get('q') === 'Mukteshwar' ? [mukteshwar] : [],
      });
    },
  });
  await assert.rejects(
    places.resolve('Mukteshwar'),
    (error) =>
      error.code === 'unavailable' && /Place-name lookup/.test(error.message),
  );
  outage = false;
  assert.equal((await places.resolve('Mukteshwar')).point.lat, 29.4720782);
  assert.equal(await places.resolve('No such place'), null);
});

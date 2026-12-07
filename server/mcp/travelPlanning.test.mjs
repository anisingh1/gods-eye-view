import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravelPlanning } from './travelPlanning.js';
import { createSourceDataService } from './sourceData.js';
import {
  composeCatalog,
  coreTools,
  toolsForSurface,
} from '../../src/tools/index.js';
import { TRAVEL_READS } from '../../src/tools/travelCatalog.js';

const now = () => Date.parse('2026-12-05T12:00:00Z');
const endpoints = {
  from: { lat: 37.77, lon: -122.42 },
  to: { lat: 37.78, lon: -122.4 },
};
test('Google accepts fractional UTC timestamps and more than four alternatives, while bounding returned journeys', async () => {
  for (const count of [6, 12]) {
    const service = createTravelPlanning({
      now,
      environment: { GOOGLE_TRAVEL_API_KEY: 'fixture-secret' },
      fetchImpl: async (_, init) => {
        assert.equal(
          JSON.parse(init.body).arrivalTime,
          '2026-12-06T12:00:00.123Z',
        );
        return Response.json({
          routes: Array.from({ length: count }, () => ({
            distanceMeters: 2000,
            duration: '600s',
            legs: [{ steps: [{ travelMode: 'WALK' }] }],
          })),
        });
      },
    });
    const data = await service.journeys('google', {
      ...endpoints,
      arrival_time: '2026-12-06T12:00:00.123Z',
    });
    assert.equal(data.records.length, Math.min(count, 10));
    assert.equal(data.total_returned_routes, count);
    assert.equal(data.truncated, count > 10);
  }
});
test('Google transit resolves exact identities, uses UTC and preserves actual train/walking segments and optional fare', async () => {
  const calls = [];
  const service = createTravelPlanning({
    now,
    environment: { GOOGLE_TRAVEL_API_KEY: 'fixture-secret' },
    fetchImpl: async (input, init) => {
      const url = new URL(input, 'http://localhost');
      calls.push(url);
      if (url.pathname === '/api/google/place-details')
        return Response.json({
          place: {
            id: url.searchParams.get('place_id'),
            lat: 37.77,
            lon: -122.42,
          },
        });
      const body = JSON.parse(init.body);
      assert.equal(body.travelMode, 'TRANSIT');
      assert.equal(body.departureTime, '2026-12-06T12:00:00Z');
      assert.equal(body.origin.location.latLng.latitude, 37.77);
      assert.deepEqual(body.transitPreferences.allowedTravelModes, ['TRAIN']);
      return Response.json({
        routes: [
          {
            distanceMeters: 2000,
            duration: '600s',
            legs: [
              {
                steps: [
                  { travelMode: 'WALK' },
                  {
                    transitDetails: {
                      transitLine: {
                        vehicle: { type: 'HEAVY_RAIL' },
                        agencies: [{ name: 'Operator' }],
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      });
    },
  });
  const result = await service.journeys('google', {
    ...endpoints,
    from: { place_id: 'exact-google-id' },
    departure_time: '2026-12-06T12:00:00Z',
    preferred_modes: ['TRAIN'],
  });
  assert.equal(result.records[0].segments[0].mode, 'WALK');
  assert.equal(result.records[0].segments[1].mode, 'HEAVY_RAIL');
  assert.equal(result.records[0].fare, null);
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify(result).includes('fixture-secret'), false);
  await assert.rejects(
    service.journeys('google', {
      ...endpoints,
      departure_time: '2027-12-05T12:00:00Z',
    }),
    { code: 'invalid_arguments' },
  );
  await assert.rejects(
    service.journeys('google', {
      ...endpoints,
      arrival_time: '2026-12-06T12:00:00Z',
      departure_time: '2026-12-06T12:00:00Z',
    }),
    { code: 'invalid_arguments' },
  );
});
test('Transitland sends origin-local clock values and never mislabels missing fares or realtime', async () => {
  let calls = 0;
  const service = createTravelPlanning({
    now,
    environment: { TRANSITLAND_API_KEY: 'fixture-secret' },
    fetchImpl: async (input, init) => {
      calls++;
      const url = new URL(input);
      assert.equal(url.pathname, '/api/v2/routing/otp/plan');
      assert.equal(url.searchParams.get('time'), '08:30');
      assert.equal(init.headers.apikey, 'fixture-secret');
      return Response.json({
        plan: {
          itineraries: [
            {
              duration: 600,
              startTime: now(),
              endTime: now() + 600000,
              legs: [
                {
                  mode: 'BUS',
                  startTime: now(),
                  endTime: now() + 600000,
                  realTime: false,
                },
              ],
            },
          ],
        },
      });
    },
  });
  const data = await service.journeys('transitland', {
    ...endpoints,
    departure_date: '2026-12-06',
    departure_time: '08:30',
  });
  assert.equal(data.records[0].fare, null);
  assert.equal(data.records[0].segments[0].real_time, false);
  await assert.rejects(
    service.journeys('transitland', { ...endpoints, departure_time: '08:30' }),
    { code: 'invalid_arguments' },
  );
  assert.equal(calls, 1);
});
test('flight status preserves zero delay, distinguishes units and rejects mismatched flights and missing keys', async () => {
  const service = createTravelPlanning({
    environment: {
      AIRLABS_API_KEY: 'fixture-secret',
      AVIATIONSTACK_API_KEY: 'fixture-secret',
    },
    fetchImpl: async (input) => {
      if (new URL(input).hostname === 'airlabs.co')
        return Response.json({
          response: {
            flight_iata: 'AI101',
            dep_time_ts: now() / 1000,
            dep_delayed: 0,
            arr_iata: 'LHR',
          },
        });
      return Response.json({
        data: [
          {
            flight: { iata: 'AI101' },
            flight_date: '2026-12-05',
            departure: { scheduled: '2026-12-05T18:30:00+05:30', delay: 0 },
          },
        ],
        pagination: { total: 20 },
      });
    },
  });
  const air = await service.flight('airlabs', { flight_iata: 'AI101' });
  assert.equal(air.records[0].departure.delay_minutes, 0);
  assert.equal(air.records[0].departure.scheduled_epoch_seconds, now() / 1000);
  const aviation = await service.flight('aviationstack', {
    flight_iata: 'AI101',
  });
  assert.equal(aviation.truncated, true);
  assert.equal(aviation.records[0].departure.delay, 0);
  await assert.rejects(service.flight('airlabs', { flight_iata: 'AI999' }), {
    code: 'malformed',
  });
  await assert.rejects(
    createTravelPlanning({ environment: {} }).flight('airlabs', {
      flight_iata: 'AI101',
    }),
    { code: 'unavailable' },
  );
});
test('every new source dispatches to its adapter, is discoverable and has a dedicated non-voice capability', async () => {
  const seen = [];
  const planning = {
    read: async (source, operation) => {
      seen.push([source, operation]);
      return { records: [{ id: 'fixture' }] };
    },
    providers: () => ({ records: [] }),
  };
  const sourceData = createSourceDataService({
    fetchImpl: async () => {
      throw new Error('Unexpected request');
    },
    travelPlanning: planning,
  });
  const catalog = composeCatalog({
    tools: coreTools,
    services: { sourceData, travelPlanning: planning },
  });
  for (const [source, reads] of Object.entries(TRAVEL_READS)) {
    const discovered = await catalog.call('list_data_sources', { source });
    assert.equal(discovered.data.sources[0].id, source);
    await sourceData.read({
      source,
      operation: Object.keys(reads)[0],
      parameters: {},
      limit: 5,
    });
  }
  assert.equal(seen.length, 14);
  for (const name of [
    'plan_transit_journey',
    'get_destination_forecast',
    'get_travel_alerts',
    'get_flight_status',
    'get_travel_provider_status',
  ]) {
    assert.ok(catalog.get(name));
    assert.equal(
      toolsForSurface(coreTools, 'voice').some((tool) => tool.name === name),
      false,
    );
  }
  await assert.rejects(
    createTravelPlanning().read('travel-not-real', 'offers', {}),
    { code: 'invalid_arguments' },
  );
});
test('configuration reports only presence and keeps licensed activation separate', () => {
  const result = createTravelPlanning({
    environment: {
      DUFFEL_ACCESS_TOKEN: 'private-fixture-token',
      CIRIUM_APP_ID: 'private-fixture-id',
    },
  }).providers();
  assert.equal(JSON.stringify(result).includes('private-fixture'), false);
  assert.equal(
    result.records.find((row) => row.provider === 'duffel').configured,
    true,
  );
  assert.equal(
    result.records.find((row) => row.provider === 'cirium').configured,
    false,
  );
  assert.equal(
    result.records.find((row) => row.provider === 'cirium').enabled,
    false,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransportDetailsService } from './transportDetails.js';
import { createLocalMcpServer } from './server.js';

const place = {
  id: 'ChI_airport',
  name: 'Example Airport',
  lat: 30,
  lon: 78,
  type: 'airport',
  types: ['airport'],
};
const airports =
  'ident,name,latitude_deg,longitude_deg,icao_code,iata_code,type,elevation_ft,scheduled_service,iso_country,iso_region,home_link\nTEST,"Example Airport",30,78,TEST,EXA,medium_airport,1000,yes,IN,IN-UK,https://example.aero\n';
const runways =
  'id,airport_ident,length_ft,width_ft,surface,lighted,closed,le_ident,he_ident,le_displaced_threshold_ft\n1,TEST,6000,150,"ASP, CON",1,0,09,27,100\n';
function fixture({ duplicate = false, googleFailure = false } = {}) {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/api/google/place-details'))
      return googleFailure
        ? new Response('unavailable', { status: 503 })
        : Response.json({ place });
    if (url.endsWith('/airports.csv'))
      return new Response(
        airports +
          (duplicate ? 'OTHER,Example Airport,30.01,78.01,,,,,,,,\n' : ''),
      );
    if (url.endsWith('/runways.csv')) return new Response(runways);
    if (url.includes('overpass-api'))
      return new Response('offline', { status: 503 });
    assert.fail(`Unexpected provider request: ${url}`);
  };
  return {
    fetchImpl,
    calls,
    service: createTransportDetailsService({ fetchImpl }),
  };
}

test('airport enrichment parses quoted CSV, converts feet, caches and retains critical unknowns', async () => {
  const { service, calls } = fixture();
  const result = await service.details({
    place_id: place.id,
    sources: ['ourairports'],
  });
  assert.equal(result.sources.google.place.id, place.id);
  const airport = result.sources.ourairports;
  assert.equal(airport.status, 'ok');
  assert.equal(airport.scheduled_service, true);
  assert.equal(airport.elevation_m, 304.8);
  assert.deepEqual(airport.runways[0], {
    id: '1',
    designators: '09/27',
    length_m: 1828.8,
    width_m: 45.7,
    surface: 'ASP, CON',
    lighted: true,
    closed: false,
    low_end_displaced_threshold_m: 30.5,
    high_end_displaced_threshold_m: null,
  });
  assert.ok(result.unknown.includes('aircraft_jet_approval'));
  assert.ok(result.unknown.includes('current_international_service'));
  await service.details({ place_id: place.id, sources: ['ourairports'] });
  assert.equal(calls.filter((url) => url.endsWith('.csv')).length, 2);
});

test('ambiguous airport and unavailable OSM results are explicit, not silently attached', async () => {
  const { service } = fixture({ duplicate: true });
  const result = await service.details({
    place_id: place.id,
    sources: ['ourairports', 'osm'],
  });
  assert.equal(result.sources.ourairports.status, 'ambiguous');
  assert.match(result.sources.ourairports.error, /Multiple facilities/);
  assert.equal(result.sources.osm.status, 'unavailable');
  assert.match(result.sources.osm.error, /503/);
});

test('Google identity failure never invokes a specialist search fallback', async () => {
  const { service, calls } = fixture({ googleFailure: true });
  await assert.rejects(service.details({ place_id: place.id }), /503/);
  assert.equal(calls.length, 1);
});

test('default airport Context schedules run after matched identity and receive the requested local date', async () => {
  const { fetchImpl } = fixture();
  const activity = {
    status: 'ok',
    scheduled_departures: 12,
    scheduled_movements: 12,
    flights: [{ flight_number: '101' }],
    flights_included: true,
  };
  const service = createTransportDetailsService({
    fetchImpl,
    travel: {
      airportActivity(verified, airport, requestedDate) {
        assert.equal(verified.id, place.id);
        assert.equal(airport.status, 'ok');
        assert.equal(airport.iata, 'EXA');
        assert.equal(requestedDate, '2026-12-06');
        return activity;
      },
    },
  });
  const result = await service.details({
    place_id: place.id,
    date: '2026-12-06',
  });
  assert.equal(result.sources.cirium.scheduled_departures, 12);
  assert.equal(result.sources.cirium.flights.length, 0);
  assert.equal(result.sources.cirium.flights_included, false);
  assert.equal(result.sources.cirium.flights_truncated, true);
  assert.equal(
    activity.flights.length,
    1,
    'lightweight receipts cannot mutate the provider snapshot',
  );
  const detailed = await service.details({
    place_id: place.id,
    date: '2026-12-06',
    include_flights: true,
  });
  assert.equal(detailed.sources.cirium.flights[0].flight_number, '101');
  assert.equal(result.sources.osm, undefined);
});

test('bus stations with generic transit tags are not classified as railway stations', async () => {
  const service = createTransportDetailsService({
    fetchImpl: async () =>
      Response.json({
        place: {
          ...place,
          name: 'Example Bus Terminal',
          type: 'bus_station',
          types: ['bus_station', 'transit_station'],
        },
      }),
  });
  assert.equal(
    (await service.details({ place_id: place.id, sources: ['google'] })).kind,
    'bus_terminal',
  );
});

test('OSM and Wikidata attach only the matched facility, with approximate closed site area', async () => {
  const service = createTransportDetailsService({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/api/google/')) return Response.json({ place });
      if (url.includes('overpass-api'))
        return Response.json({
          elements: [
            {
              type: 'way',
              id: 12,
              center: { lat: 30, lon: 78 },
              tags: {
                name: place.name,
                wikidata: 'Q123',
                operator: 'Airport Authority',
              },
              geometry: [
                { lat: 30, lon: 78 },
                { lat: 30, lon: 78.01 },
                { lat: 30.01, lon: 78.01 },
                { lat: 30.01, lon: 78 },
                { lat: 30, lon: 78 },
              ],
            },
            {
              type: 'node',
              id: 13,
              lat: 30,
              lon: 78,
              tags: { name: 'Unrelated Airport', operator: 'Wrong operator' },
            },
          ],
        });
      return Response.json({
        entities: {
          Q123: {
            labels: { en: { value: place.name } },
            claims: {
              P625: [
                {
                  mainsnak: {
                    datavalue: { value: { latitude: 30, longitude: 78 } },
                  },
                },
              ],
              P239: [{ mainsnak: { datavalue: { value: 'TEST' } } }],
            },
          },
        },
      });
    },
  });
  const result = await service.details({
    place_id: place.id,
    sources: ['osm', 'wikidata'],
  });
  assert.equal(result.sources.osm.tags.operator, 'Airport Authority');
  assert.ok(
    result.sources.osm.mapped_area_m2 > 1000000 &&
      result.sources.osm.mapped_area_m2 < 1100000,
  );
  assert.deepEqual(result.sources.wikidata.icao, ['TEST']);
});

test('MCP discovers and calls transport enrichment using the exact Google ID', async () => {
  const { fetchImpl } = fixture();
  const server = createLocalMcpServer({
    fetchImpl,
    apiBase: 'http://localhost:4173',
  });
  const rpc = async (method, params) =>
    (await server.handle({ jsonrpc: '2.0', id: 1, method, params })).result;
  const tools = (await rpc('tools/list')).tools;
  assert.ok(tools.some((tool) => tool.name === 'get_transport_details'));
  assert.ok(tools.some((tool) => tool.name === 'read_transport_publication'));
  const result = await rpc('tools/call', {
    name: 'get_transport_details',
    arguments: { place_id: place.id, sources: ['ourairports'] },
  });
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.sources.ourairports.icao, 'TEST');
});

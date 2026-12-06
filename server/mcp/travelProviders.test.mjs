import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravelProviders } from './travelProviders.js';
import { composeCatalog, coreTools } from '../../src/tools/index.js';
import { createSourceDataService } from './sourceData.js';

const environment = {
  CIRIUM_APP_ID: 'fixture-id',
  CIRIUM_APP_KEY: 'fixture-key',
  CIRIUM_AIRPORT_SCHEDULES_ENABLED: 'true',
  DUFFEL_ACCESS_TOKEN: 'fixture-token',
  DISTRIBUSION_API_KEY: 'fixture-key',
};
const now = () => Date.parse('2026-12-05T20:00:00Z');
const place = { lat: 30, lon: 78 };
const origin = {
  iata: 'EXA',
  name: 'Example Airport',
  countryCode: 'IN',
  timeZoneRegionName: 'Asia/Kolkata',
};
const destination = {
  iata: 'LHR',
  name: 'Heathrow',
  countryCode: 'GB',
  timeZoneRegionName: 'Europe/London',
};
function flight(overrides = {}) {
  return {
    isCodeshare: false,
    carrierFsCode: 'AI',
    carrier: { name: 'Air India' },
    flightNumber: '101',
    departureAirportFsCode: 'EXA',
    arrivalAirportFsCode: 'LHR',
    departureTime: '2026-12-06T10:00:00',
    arrivalTime: '2026-12-06T14:00:00',
    departureAirport: origin,
    arrivalAirport: destination,
    flightEquipmentIataCode: '788',
    ...overrides,
  };
}
function schedules({ failHour, rows } = {}) {
  const calls = [];
  const service = createTravelProviders({
    environment,
    now,
    fetchImpl: async (input) => {
      const url = new URL(input);
      calls.push(url);
      assert.equal(url.searchParams.has('numHours'), false);
      if (url.pathname.includes('/airports/'))
        return Response.json({
          airports: [{ ...origin, latitude: 30, longitude: 78 }],
        });
      const hour = Number(url.pathname.split('/').at(-1));
      if (hour === failHour) return new Response(null, { status: 503 });
      const departing = url.pathname.includes('/from/');
      const incoming = flight({
        flightNumber: '102',
        departureAirportFsCode: 'LHR',
        arrivalAirportFsCode: 'EXA',
        departureAirport: destination,
        arrivalAirport: origin,
      });
      return Response.json({
        scheduledFlights: rows
          ? rows(departing, hour)
          : hour === 10
            ? departing
              ? [flight(), flight(), flight({ isCodeshare: true })]
              : [incoming]
            : [],
      });
    },
  });
  return { service, calls };
}

test('airport schedules cover all 48 local hours, deduplicate operating flights and cache a dated full snapshot', async () => {
  const { service, calls } = schedules();
  const result = await service.airportActivity(place, { iata: 'EXA' });
  assert.equal(result.date, '2026-12-06');
  assert.equal(calls.length, 49);
  assert.equal(
    new Set(
      calls
        .filter((url) => url.pathname.includes('/schedules/'))
        .map((url) => url.pathname),
    ).size,
    48,
  );
  assert.equal(result.scheduled_departures, 1);
  assert.equal(result.scheduled_arrivals, 1);
  assert.equal(result.international_movements, 2);
  assert.equal(result.completed_movements, null);
  assert.deepEqual(result.carriers, [{ code: 'AI', name: 'Air India' }]);
  assert.equal(result.destinations[0].code, 'LHR');
  assert.equal(
    await service.airportActivity(place, { iata: 'EXA' }, result.date),
    result,
  );
  assert.equal(calls.length, 50);
});

test('incomplete hourly coverage or mismatched airport cannot produce a daily total', async () => {
  await assert.rejects(
    schedules({ failHour: 7 }).service.airportActivity(place, { iata: 'EXA' }),
    /503/,
  );
  await assert.rejects(
    schedules({
      rows: () => [flight({ departureAirport: destination })],
    }).service.airportActivity(place, { iata: 'EXA' }),
    /different airport/,
  );
});

test('airport classifications retain unknowns and flight rows are capped without truncating counts', async () => {
  const rows = (_, hour) =>
    hour !== 10
      ? []
      : Array.from({ length: 110 }, (_, index) =>
          flight({
            flightNumber: String(index + 1),
            arrivalAirportFsCode: 'EXA',
            arrivalAirport:
              index === 0 ? { ...origin, countryCode: undefined } : origin,
          }),
        );
  const { service } = schedules({ rows });
  const result = await service.airportActivity(place, { iata: 'EXA' });
  assert.equal(result.scheduled_movements, 220);
  assert.equal(result.domestic_movements, 218);
  assert.equal(result.unclassified_movements, 2);
  assert.equal(result.flights.length, 100);
  assert.equal(result.flights_truncated, true);
  assert.equal(result.service, 'partially classified');
});

test('missing credentials, absent identity and disabled paid fan-out fail before provider requests', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    assert.fail('Must not query a provider');
  };
  const disabled = createTravelProviders({
    fetchImpl,
    environment: { ...environment, CIRIUM_AIRPORT_SCHEDULES_ENABLED: 'false' },
  });
  await assert.rejects(
    disabled.airportActivity(place, { iata: 'EXA' }),
    /48 hourly/,
  );
  const missing = createTravelProviders({ fetchImpl, environment: {} });
  await assert.rejects(missing.flightOffers({}), /DUFFEL_ACCESS_TOKEN/);
  await assert.rejects(missing.groundJourneys({}), /DISTRIBUSION_API_KEY/);
  await assert.rejects(
    createTravelProviders({ environment, fetchImpl }).airportActivity(
      place,
      {},
    ),
    /identity-matched/,
  );
  assert.equal(calls, 0);
});

const offerArgs = {
  origin: 'EXA',
  destination: 'LHR',
  departure_date: '2026-12-06',
  passengers: [{ type: 'adult' }, { age: 12 }],
};
function offerPayload() {
  return {
    data: {
      id: 'request-1',
      live_mode: false,
      offers: [
        {
          id: 'offer-1',
          total_currency: 'GBP',
          total_amount: '225.50',
          expires_at: '2026-12-06T01:00:00Z',
          slices: [
            {
              duration: 'PT9H',
              segments: [
                {
                  origin: { iata_code: 'EXA', time_zone: 'Asia/Kolkata' },
                  destination: { iata_code: 'LHR', time_zone: 'Europe/London' },
                  departing_at: '2026-12-06T10:00:00',
                  arriving_at: '2026-12-06T14:00:00',
                  operating_carrier: { name: 'Air India', iata_code: 'AI' },
                  operating_carrier_flight_number: '101',
                  passengers: [
                    {
                      cabin_class: 'economy',
                      baggages: [{ type: 'checked', quantity: 1 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}
test('flight offer requests normalize passengers, preserve prices/expiry/baggage and explicitly label test fares', async () => {
  const service = createTravelProviders({
    environment,
    now,
    fetchImpl: async (url, init) => {
      assert.equal(
        url,
        'https://api.duffel.com/air/offer_requests?return_offers=true',
      );
      assert.equal(init.headers['Duffel-Version'], 'v2');
      assert.equal(init.redirect, 'error');
      assert.deepEqual(
        JSON.parse(init.body).data.passengers,
        offerArgs.passengers,
      );
      return Response.json(offerPayload());
    },
  });
  const result = await service.flightOffers({
    ...offerArgs,
    passengers: [{ type: 'adult', extra: 'discard' }, { age: 12 }],
  });
  assert.equal(result.live_mode, false);
  assert.equal(result.offers[0].total_amount, '225.50');
  assert.equal(
    result.offers[0].slices[0].segments[0].passengers[0].baggages[0].quantity,
    1,
  );
  assert.match(result.limitation, /not real fares/);
});

test('invalid travel dates and mismatched flight itineraries are explicit failures', async () => {
  let calls = 0;
  const service = createTravelProviders({
    environment,
    fetchImpl: async () => {
      calls++;
      const payload = offerPayload();
      payload.data.offers[0].slices[0].segments[0].destination.iata_code =
        'CDG';
      return Response.json(payload);
    },
  });
  await assert.rejects(
    service.flightOffers({ ...offerArgs, departure_date: '2026-02-30' }),
    /real date/,
  );
  assert.equal(calls, 0);
  await assert.rejects(service.flightOffers(offerArgs), /mismatched flight/);
});

function groundPayload() {
  const relation = (type, id) => ({ data: { type, id } });
  const station = (id) => ({
    type: 'stations',
    id,
    attributes: {
      code: id,
      name: id,
      latitude: 30,
      longitude: 78,
      time_zone: 'Asia/Kolkata',
    },
  });
  return {
    meta: { currency: 'EUR', locale: 'en' },
    data: [
      {
        type: 'connections',
        id: 'journey',
        attributes: {
          departure_time: '2026-12-06T09:00:00',
          arrival_time: '2026-12-06T11:00:00',
          duration: 7200,
          total_seats_left: null,
          booked_out: false,
        },
        relationships: {
          departure_station: relation('stations', 'A'),
          arrival_station: relation('stations', 'B'),
          marketing_carrier: relation('marketing_carriers', 'carrier'),
          segments: { data: [{ type: 'segments', id: 'segment' }] },
          fares: { data: [{ type: 'fares', id: 'fare' }] },
        },
      },
    ],
    included: [
      station('A'),
      station('B'),
      {
        type: 'marketing_carriers',
        id: 'carrier',
        attributes: { name: 'Example Rail' },
      },
      {
        type: 'operating_carriers',
        id: 'operator',
        attributes: { name: 'Bus Operator' },
      },
      {
        type: 'vehicles',
        id: 'vehicle',
        relationships: { vehicle_type: relation('vehicle_types', 'mode') },
      },
      { type: 'vehicle_types', id: 'mode', attributes: { code: 'bus' } },
      {
        type: 'segments',
        id: 'segment',
        attributes: {
          vehicle_number: 'B12',
          departure_time: '2026-12-06T09:00:00',
        },
        relationships: {
          departure_station: relation('stations', 'A'),
          arrival_station: relation('stations', 'B'),
          operating_carrier: relation('operating_carriers', 'operator'),
          vehicle: relation('vehicles', 'vehicle'),
        },
      },
      {
        type: 'fares',
        id: 'fare',
        attributes: {
          price: 100,
          original_price: 100,
          seats_left: 3,
          booked_out: false,
          offer_expires_at: '2026-12-06T00:00:00Z',
        },
        relationships: { conditions: { data: [] }, fare_class: null },
      },
    ],
  };
}
const groundArgs = {
  origin_place_id: 'ChI_origin',
  destination_place_id: 'ChI_destination',
  departure_date: '2026-12-06',
  departure_time: '09:00',
  currency: 'EUR',
  passenger_ages: [33, 0],
};

test('registered agent tools and source reads execute the licensed adapters with the shared schemas', async () => {
  const fetchImpl = async (url) => {
    if (String(url).startsWith('/api/google/'))
      return Response.json({
        place: {
          id: new URL(url, 'http://localhost').searchParams.get('place_id'),
          ...place,
        },
      });
    return Response.json(
      String(url).includes('duffel') ? offerPayload() : groundPayload(),
    );
  };
  const transport = {
    travel: createTravelProviders({ environment, now, fetchImpl }),
  };
  const tools = composeCatalog({
    tools: coreTools,
    services: {
      transport,
      sourceData: createSourceDataService({ transport, fetchImpl }),
    },
  });
  assert.equal(
    (await tools.call('search_flight_offers', offerArgs)).data.offers[0]
      .total_amount,
    '225.50',
  );
  assert.equal(
    (await tools.call('search_ground_journeys', groundArgs)).data.journeys[0]
      .segments[0].mode,
    'bus',
  );
  const read = await tools.call('read_data_source', {
    source: 'travel-flights',
    operation: 'offers',
    parameters: offerArgs,
  });
  assert.equal(read.data.payload.offers[0].id, 'offer-1');
  const discovery = await tools.call('list_data_sources', {
    source: 'travel-ground',
  });
  assert.ok(discovery.data.sources[0].tools.includes('search_ground_journeys'));
  await assert.rejects(
    tools.call('search_flight_offers', {
      ...offerArgs,
      passengers: [{ age: 20 }],
    }),
    /maximum|17/,
  );
});
test('ground journeys verify Google endpoints, POST six-decimal geo coordinates and retain actual modes and fractional prices', async () => {
  const service = createTravelProviders({
    environment: { ...environment, DISTRIBUSION_ENVIRONMENT: 'demo' },
    now,
    fetchImpl: async (url, init) => {
      if (String(url).startsWith('/api/google/'))
        return Response.json({
          place: {
            id: new URL(url, 'http://localhost').searchParams.get('place_id'),
            ...place,
          },
        });
      assert.equal(
        url,
        'https://api.demo.distribusion.com/retailers/v4/connections/find',
      );
      assert.equal(init.method, 'POST');
      const body = JSON.parse(init.body);
      assert.equal(
        body.search_bounds[0].departure_location.value,
        '30.000000,78.000000',
      );
      assert.equal(body.passengers[1].max_age, 1);
      return Response.json(groundPayload());
    },
  });
  const result = await service.groundJourneys(groundArgs);
  assert.equal(result.live_mode, false);
  assert.equal(result.journeys[0].segments[0].mode, 'bus');
  assert.equal(result.journeys[0].fares[0].price, 100);
  assert.equal(result.journeys[0].fares[0].seats_left, 3);
  assert.equal(result.journeys[0].seats_left, null);
  assert.match(result.journeys[0].price_unit, /fractional/);
});

test('missing ground metadata and failed Google identity do not return success-shaped journeys', async () => {
  const service = createTravelProviders({
    environment,
    fetchImpl: async (url) => {
      if (String(url).startsWith('/api/google/'))
        return Response.json({
          place: {
            id: new URL(url, 'http://localhost').searchParams.get('place_id'),
            ...place,
          },
        });
      const payload = groundPayload();
      payload.included = payload.included.filter(
        (row) => row.type !== 'stations',
      );
      return Response.json(payload);
    },
  });
  await assert.rejects(
    service.groundJourneys(groundArgs),
    /omitted referenced departure_station/,
  );
  let requests = 0;
  const wrong = createTravelProviders({
    environment,
    fetchImpl: async () => {
      requests++;
      return Response.json({ place: { id: 'wrong', ...place } });
    },
  });
  await assert.rejects(wrong.groundJourneys(groundArgs), /verify/);
  assert.equal(requests, 2);
});

test('invalid fare/vacancy and an unknown provider environment cannot masquerade as valid production inventory', async () => {
  const service = createTravelProviders({
    environment,
    fetchImpl: async (url) => {
      if (String(url).startsWith('/api/google/'))
        return Response.json({
          place: {
            id: new URL(url, 'http://localhost').searchParams.get('place_id'),
            ...place,
          },
        });
      const payload = groundPayload();
      payload.included.find((row) => row.type === 'fares').attributes.price =
        '100';
      return Response.json(payload);
    },
  });
  await assert.rejects(service.groundJourneys(groundArgs), /invalid fare/);
  const invalid = createTravelProviders({
    environment: { ...environment, DISTRIBUSION_ENVIRONMENT: 'staging' },
    fetchImpl: async () =>
      assert.fail('Invalid configuration must fail before requests'),
  });
  await assert.rejects(
    invalid.groundJourneys(groundArgs),
    /production or demo/,
  );
});

test('provider failures never expose credential-bearing URLs or raw error bodies, and honor cancellation and size limits', async () => {
  const service = createTravelProviders({
    environment,
    fetchImpl: async (url) => {
      throw new Error(`Failed ${url}`);
    },
  });
  await assert.rejects(
    service.airportActivity(place, { iata: 'EXA' }),
    (error) =>
      /network request/.test(error.message) &&
      !error.message.includes('fixture-key'),
  );
  const rejected = createTravelProviders({
    environment,
    fetchImpl: async () =>
      Response.json({ errors: [{ message: 'fixture-token' }] }),
  });
  await assert.rejects(
    rejected.flightOffers(offerArgs),
    (error) => !error.message.includes('fixture-token'),
  );
  const oversized = createTravelProviders({
    environment,
    fetchImpl: async () => new Response(' '.repeat(4 * 1024 * 1024 + 1)),
  });
  await assert.rejects(oversized.flightOffers(offerArgs), /oversized/);
  await assert.rejects(
    service.flightOffers(offerArgs, { signal: AbortSignal.abort() }),
    { name: 'AbortError' },
  );
});

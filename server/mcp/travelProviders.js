import { ToolError } from '../../src/tools/catalog.js';
import { distanceKm } from '../../src/tools/area.js';
import { readResponseJsonCapped } from '../../src/sources/httpBody.js';
import { makeRateLimiter } from '../../src/sources/rateLimit.js';

const code = (value) => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const airportInfo = (airport) => ({
  iata_code: airport.iata_code,
  name: airport.name,
  latitude: airport.latitude,
  longitude: airport.longitude,
  time_zone: airport.time_zone,
});
const carrierInfo = (carrier) =>
  carrier ? { iata_code: carrier.iata_code, name: carrier.name } : null;
function date(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new ToolError(
      'invalid_arguments',
      'Use a real date in YYYY-MM-DD format',
    );
  return value;
}
function list(value, label, max = 10000) {
  if (!Array.isArray(value) || value.length > max)
    throw new ToolError(
      'malformed',
      `${label} returned invalid or oversized records`,
    );
  return value;
}
function airportDay(timeZone, now) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type).value)
    .join('-');
}

/** Licensed travel data only; credentials and provider URLs never enter receipts. */
export function createTravelProviders({
  fetchImpl = globalThis.fetch,
  environment = process.env,
  now = () => Date.now(),
} = {}) {
  const allowance = makeRateLimiter({
    windowMs: 60000,
    max: 300,
    globalMax: 600,
    now,
  });
  const snapshots = new Map();
  const value = (key) => String(environment[key] || '').trim();
  function requireKeys(provider, keys) {
    const missing = keys.filter((key) => !value(key));
    if (missing.length)
      throw new ToolError(
        'unavailable',
        `${provider} is not configured. Set ${missing.join(', ')} on the server.`,
      );
  }
  async function json(provider, url, signal, init = {}) {
    signal?.throwIfAborted();
    if (!allowance(provider))
      throw new ToolError(
        'retry_later',
        `${provider} local request limit reached`,
        { retryAfterSeconds: 60 },
      );
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000);
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: deadline,
        redirect: 'error',
      });
    } catch {
      signal?.throwIfAborted();
      throw new ToolError(
        'unavailable',
        `${provider} network request failed or timed out`,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ToolError(
        response.status === 429 ? 'retry_later' : 'unavailable',
        `${provider} HTTP ${response.status}; check credentials, account coverage and provider quota`,
      );
    }
    let result;
    try {
      result = await readResponseJsonCapped(
        response,
        4 * 1024 * 1024,
        deadline,
      );
    } catch {
      signal?.throwIfAborted();
      throw new ToolError(
        'malformed',
        `${provider} returned invalid, oversized or incomplete JSON`,
      );
    }
    if (!result || result.error || result.errors?.length)
      throw new ToolError(
        'unavailable',
        `${provider} rejected the request; check account access and request parameters`,
      );
    return result;
  }
  function ciriumUrl(path) {
    const url = new URL(`https://api.flightstats.com/flex/${path}`);
    url.search = new URLSearchParams({
      appId: value('CIRIUM_APP_ID'),
      appKey: value('CIRIUM_APP_KEY'),
      codeType: 'IATA',
      extendedOptions: 'useInlinedReferences',
    }).toString();
    return url;
  }
  async function airportActivity(place, airport, requestedDate, signal) {
    requireKeys('Cirium', ['CIRIUM_APP_ID', 'CIRIUM_APP_KEY']);
    if (value('CIRIUM_AIRPORT_SCHEDULES_ENABLED') !== 'true')
      throw new ToolError(
        'unavailable',
        'Cirium daily schedules require CIRIUM_AIRPORT_SCHEDULES_ENABLED=true: 48 hourly requests per uncached airport/day.',
      );
    if (!code(airport?.iata))
      throw new ToolError(
        'unavailable',
        'No identity-matched IATA airport code; Cirium was not queried',
      );
    const metadata = await json(
      'Cirium',
      ciriumUrl(`airports/rest/v1/json/iata/${airport.iata}`),
      signal,
    );
    const facility = list(metadata.airports, 'Cirium airports').find(
      (row) =>
        row.iata === airport.iata &&
        Number.isFinite(row.latitude) &&
        Number.isFinite(row.longitude) &&
        distanceKm(place, { lat: row.latitude, lon: row.longitude }) <= 15,
    );
    if (!facility?.timeZoneRegionName || !facility.countryCode)
      throw new ToolError(
        'malformed',
        'Cirium airport identity, country or time zone did not match',
      );
    const day = requestedDate
      ? date(requestedDate)
      : airportDay(facility.timeZoneRegionName, now());
    const key = `${airport.iata}:${day}`;
    const cached = snapshots.get(key);
    if (cached && now() - cached.at < 3600000) return cached.data;
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    const flights = new Map();
    let unknownClassification = 0;
    const jobs = ['from', 'to'].flatMap((direction) =>
      Array.from({ length: 24 }, (_, hour) => ({ direction, hour })),
    );
    // The documented Schedules API returns one hour, not a configurable full day.
    for (let index = 0; index < jobs.length; index += 4) {
      const responses = await Promise.all(
        jobs.slice(index, index + 4).map(async ({ direction, hour }) => {
          const action = direction === 'from' ? 'departing' : 'arriving';
          const payload = await json(
            'Cirium',
            ciriumUrl(
              `schedules/rest/v1/json/${direction}/${airport.iata}/${action}/${year}/${month}/${dayOfMonth}/${hour}`,
            ),
            signal,
          );
          return {
            direction,
            rows: list(payload.scheduledFlights, 'Cirium schedules'),
          };
        }),
      );
      for (const { direction, rows } of responses)
        for (const row of rows) {
          if (row.isCodeshare === true) continue;
          if (
            row.isCodeshare !== false ||
            !row.carrierFsCode ||
            !row.flightNumber ||
            !row.departureTime ||
            !row.arrivalTime ||
            !row.departureAirportFsCode ||
            !row.arrivalAirportFsCode
          )
            throw new ToolError(
              'malformed',
              'Cirium returned an incomplete operating-flight record',
            );
          const origin = row.departureAirport;
          const destination = row.arrivalAirport;
          const localTime =
            direction === 'from' ? row.departureTime : row.arrivalTime;
          if (!String(localTime).startsWith(day))
            throw new ToolError(
              'malformed',
              'Cirium returned flights outside the requested local date',
            );
          const selected = direction === 'from' ? origin : destination;
          if (selected?.iata !== airport.iata)
            throw new ToolError(
              'malformed',
              'Cirium returned flights for a different airport',
            );
          const id = `${direction}:${row.carrierFsCode}:${row.flightNumber}:${row.departureAirportFsCode}:${row.arrivalAirportFsCode}:${row.departureTime}`;
          if (flights.has(id)) continue;
          const service =
            origin?.countryCode && destination?.countryCode
              ? origin.countryCode === destination.countryCode
                ? 'domestic'
                : 'international'
              : 'unknown';
          if (service === 'unknown') unknownClassification++;
          flights.set(id, {
            direction: direction === 'from' ? 'departure' : 'arrival',
            carrier: {
              code: row.carrierFsCode,
              name: row.carrier?.name || row.carrierFsCode,
            },
            flight_number: row.flightNumber,
            origin: {
              code: origin?.iata || row.departureAirportFsCode,
              name: origin?.name,
              country: origin?.countryCode,
            },
            destination: {
              code: destination?.iata || row.arrivalAirportFsCode,
              name: destination?.name,
              country: destination?.countryCode,
            },
            departure_local: row.departureTime,
            arrival_local: row.arrivalTime,
            departure_time_zone: origin?.timeZoneRegionName,
            arrival_time_zone: destination?.timeZoneRegionName,
            departure_terminal: row.departureTerminal,
            arrival_terminal: row.arrivalTerminal,
            aircraft:
              row.flightEquipment?.name || row.flightEquipmentIataCode || null,
            stops: row.stops,
            service,
            service_type: row.serviceType,
            status: 'scheduled',
            codeshares: (row.codeshares || []).map((share) => ({
              carrier_code: share.carrierFsCode,
              flight_number: share.flightNumber,
            })),
          });
        }
    }
    const rows = [...flights.values()];
    const departures = rows.filter((row) => row.direction === 'departure');
    const domestic = rows.filter((row) => row.service === 'domestic').length;
    const international = rows.filter(
      (row) => row.service === 'international',
    ).length;
    const data = {
      status: 'ok',
      provider: 'Cirium',
      date: day,
      time_zone: facility.timeZoneRegionName,
      fetched_at: new Date(now()).toISOString(),
      scheduled_departures: departures.length,
      scheduled_arrivals: rows.length - departures.length,
      scheduled_movements: rows.length,
      completed_movements: null,
      domestic_movements: domestic,
      international_movements: international,
      unclassified_movements: unknownClassification,
      service:
        domestic && international
          ? 'domestic and international'
          : unknownClassification
            ? 'partially classified'
            : domestic
              ? 'domestic'
              : international
                ? 'international'
                : 'no scheduled service returned',
      carriers: [
        ...new Map(rows.map((row) => [row.carrier.code, row.carrier])).values(),
      ],
      destinations: [
        ...new Map(
          departures.map((row) => [row.destination.code, row.destination]),
        ).values(),
      ],
      flights: rows.slice(0, 100),
      flights_included: true,
      flights_truncated: rows.length > 100,
      limitation:
        'Counts cover provider-returned operating schedules for this local date, not completed flights or a certified inventory. Codeshares are excluded. Cargo/charter availability depends on the subscription.',
    };
    snapshots.set(key, { at: now(), data });
    while (snapshots.size > 100)
      snapshots.delete(snapshots.keys().next().value);
    return data;
  }
  async function flightOffers(args, { signal } = {}) {
    requireKeys('Duffel', ['DUFFEL_ACCESS_TOKEN']);
    if (
      !code(args.origin) ||
      !code(args.destination) ||
      args.origin === args.destination
    )
      throw new ToolError(
        'invalid_arguments',
        'Provide distinct IATA origin and destination airport codes',
      );
    date(args.departure_date);
    if (args.return_date && date(args.return_date) < args.departure_date)
      throw new ToolError(
        'invalid_arguments',
        'Return date precedes departure date',
      );
    const passengers = list(args.passengers, 'Flight passenger request', 9);
    if (
      !passengers.length ||
      passengers.some(
        (row) =>
          !row ||
          !(
            row.type === 'adult' ||
            (Number.isInteger(row.age) && row.age >= 0 && row.age <= 17)
          ),
      )
    )
      throw new ToolError(
        'invalid_arguments',
        'Supply adult passengers or child ages (0–17)',
      );
    const slices = [
      {
        origin: args.origin,
        destination: args.destination,
        departure_date: args.departure_date,
      },
    ];
    if (args.return_date)
      slices.push({
        origin: args.destination,
        destination: args.origin,
        departure_date: args.return_date,
      });
    const payload = await json(
      'Duffel',
      'https://api.duffel.com/air/offer_requests?return_offers=true',
      signal,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${value('DUFFEL_ACCESS_TOKEN')}`,
          'Duffel-Version': 'v2',
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          data: {
            slices,
            passengers: passengers.map((row) =>
              row.type === 'adult' ? { type: 'adult' } : { age: row.age },
            ),
            cabin_class: args.cabin_class || 'economy',
          },
        }),
      },
    );
    const data = payload.data;
    if (!data?.id || typeof data.live_mode !== 'boolean')
      throw new ToolError(
        'malformed',
        'Duffel omitted offer-request identity or live/test mode',
      );
    const offers = list(data.offers, 'Duffel offers');
    const rows = offers.slice(0, 10).map((offer) => {
      if (
        !offer.id ||
        !offer.total_currency ||
        !/^\d+(\.\d+)?$/.test(offer.total_amount) ||
        !Number.isFinite(Date.parse(offer.expires_at))
      )
        throw new ToolError(
          'malformed',
          'Duffel returned an incomplete price or expiry',
        );
      const offeredSlices = list(offer.slices, 'Duffel slices', 6);
      if (offeredSlices.length !== slices.length)
        throw new ToolError(
          'malformed',
          'Duffel returned a different itinerary',
        );
      return {
        id: offer.id,
        total_amount: offer.total_amount,
        currency: offer.total_currency,
        expires_at: offer.expires_at,
        conditions: offer.conditions,
        slices: offeredSlices.map((slice, index) => {
          const segments = list(slice.segments, 'Duffel segments', 12);
          const requested = slices[index];
          if (
            !segments.length ||
            segments[0].origin?.iata_code !== requested.origin ||
            segments.at(-1).destination?.iata_code !== requested.destination ||
            !segments[0].departing_at?.startsWith(requested.departure_date) ||
            segments.some(
              (segment) =>
                !segment.origin?.iata_code ||
                !segment.destination?.iata_code ||
                !segment.departing_at ||
                !segment.arriving_at ||
                !segment.operating_carrier_flight_number,
            )
          )
            throw new ToolError(
              'malformed',
              'Duffel returned missing or mismatched flight segments',
            );
          return {
            duration: slice.duration,
            segments: segments.map((segment) => ({
              origin: airportInfo(segment.origin),
              destination: airportInfo(segment.destination),
              departing_at: segment.departing_at,
              arriving_at: segment.arriving_at,
              departure_terminal: segment.origin_terminal,
              arrival_terminal: segment.destination_terminal,
              operating_carrier: carrierInfo(segment.operating_carrier),
              operating_flight_number: segment.operating_carrier_flight_number,
              marketing_carrier: carrierInfo(segment.marketing_carrier),
              marketing_flight_number: segment.marketing_carrier_flight_number,
              aircraft: segment.aircraft?.name || null,
              duration: segment.duration,
              passengers: segment.passengers?.map((row) => ({
                cabin_class: row.cabin_class,
                cabin_class_marketing_name: row.cabin_class_marketing_name,
                baggages: row.baggages,
              })),
            })),
          };
        }),
      };
    });
    return {
      provider: 'Duffel',
      live_mode: data.live_mode,
      request_id: data.id,
      fetched_at: new Date(now()).toISOString(),
      offers: rows,
      truncated: offers.length > rows.length,
      limitation:
        'Offers apply to the supplied dates/passengers and expire. Search is not a booking; available offers do not disclose total empty seats. Airline coverage depends on account access. Test-mode offers are not real fares.',
    };
  }
  async function verifiedPlace(id, signal) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id))
      throw new ToolError('invalid_arguments', 'Use an exact Google place_id');
    const payload = await json(
      'Google Place Details',
      `/api/google/place-details?place_id=${encodeURIComponent(id)}`,
      signal,
    );
    if (
      payload.place?.id !== id ||
      !Number.isFinite(payload.place.lat) ||
      !Number.isFinite(payload.place.lon) ||
      Math.abs(payload.place.lat) > 90 ||
      Math.abs(payload.place.lon) > 180
    )
      throw new ToolError(
        'malformed',
        'Google could not verify the requested travel endpoint',
      );
    return payload.place;
  }
  async function groundJourneys(args, { signal } = {}) {
    requireKeys('Distribusion', ['DISTRIBUSION_API_KEY']);
    const mode = value('DISTRIBUSION_ENVIRONMENT') || 'production';
    if (!['production', 'demo'].includes(mode))
      throw new ToolError(
        'unavailable',
        'DISTRIBUSION_ENVIRONMENT must be production or demo',
      );
    date(args.departure_date);
    if (
      !/^[A-Z]{3}$/.test(args.currency) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(args.departure_time)
    )
      throw new ToolError(
        'invalid_arguments',
        'Specify currency and local departure time (HH:MM)',
      );
    const ages = list(args.passenger_ages, 'Ground passenger request', 9);
    if (
      !ages.length ||
      ages.some((age) => !Number.isInteger(age) || age < 0 || age > 120)
    )
      throw new ToolError(
        'invalid_arguments',
        'Provide passenger ages (0–120)',
      );
    const [origin, destination] = await Promise.all([
      verifiedPlace(args.origin_place_id, signal),
      verifiedPlace(args.destination_place_id, signal),
    ]);
    const location = (place) => ({
      type: 'geo',
      value: `${place.lat.toFixed(6)},${place.lon.toFixed(6)}`,
      radius: 500,
    });
    const demo = mode === 'demo';
    const payload = await json(
      'Distribusion',
      `https://${demo ? 'api.demo' : 'api'}.distribusion.com/retailers/v4/connections/find`,
      signal,
      {
        method: 'POST',
        headers: {
          'Api-Key': value('DISTRIBUSION_API_KEY'),
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          locale: 'en',
          currency: args.currency,
          number_of_connections: 10,
          search_bounds: [
            {
              is_requested: true,
              departure_date: args.departure_date,
              departure_start_time: args.departure_time,
              departure_location: location(origin),
              arrival_location: location(destination),
            },
          ],
          passengers: ages.map((age) => ({
            pax: 1,
            max_age: Math.max(1, age),
          })),
        }),
      },
    );
    const connections = list(payload.data, 'Distribusion connections');
    const included = new Map(
      list(payload.included, 'Distribusion included records').map((row) => [
        `${row.type}:${row.id}`,
        row,
      ]),
    );
    if (payload.meta?.currency !== args.currency)
      throw new ToolError(
        'malformed',
        'Distribusion returned a different or missing currency',
      );
    function related(row, name) {
      const relation = row.relationships?.[name]?.data;
      const lookup = (reference) => {
        const record =
          reference && included.get(`${reference.type}:${reference.id}`);
        if (!record)
          throw new ToolError(
            'malformed',
            `Distribusion omitted referenced ${name} metadata`,
          );
        return record;
      };
      return Array.isArray(relation) ? relation.map(lookup) : lookup(relation);
    }
    const rows = connections.slice(0, 10).map((row) => {
      if (
        row.type !== 'connections' ||
        !row.id ||
        !row.attributes?.departure_time ||
        !row.attributes.arrival_time
      )
        throw new ToolError(
          'malformed',
          'Distribusion returned an incomplete connection',
        );
      return {
        id: row.id,
        departure_local: row.attributes.departure_time,
        arrival_local: row.attributes.arrival_time,
        duration_seconds: row.attributes.duration,
        booked_out: row.attributes.booked_out,
        seats_left: row.attributes.total_seats_left,
        currency: args.currency,
        price_unit:
          'provider fractional currency units (JPY/KRW use full units)',
        origin: related(row, 'departure_station').attributes,
        destination: related(row, 'arrival_station').attributes,
        marketing_carrier: related(row, 'marketing_carrier').attributes,
        segments: related(row, 'segments').map((segment) => ({
          ...segment.attributes,
          origin: related(segment, 'departure_station').attributes,
          destination: related(segment, 'arrival_station').attributes,
          operating_carrier: related(segment, 'operating_carrier').attributes,
          mode: related(related(segment, 'vehicle'), 'vehicle_type').attributes
            .code,
        })),
        fares: related(row, 'fares').map((fare) => {
          if (
            !Number.isFinite(fare.attributes?.price) ||
            fare.attributes.price < 0 ||
            (fare.attributes.seats_left !== null &&
              (!Number.isInteger(fare.attributes.seats_left) ||
                fare.attributes.seats_left < 0)) ||
            (fare.attributes.booked_out !== null &&
              typeof fare.attributes.booked_out !== 'boolean')
          )
            throw new ToolError(
              'malformed',
              'Distribusion returned an invalid fare or vacancy',
            );
          return {
            ...fare.attributes,
            conditions: related(fare, 'conditions').map(
              (condition) => condition.attributes,
            ),
            fare_class: fare.relationships?.fare_class?.data
              ? related(fare, 'fare_class').attributes
              : null,
          };
        }),
      };
    });
    return {
      provider: 'Distribusion',
      live_mode: !demo,
      fetched_at: new Date(now()).toISOString(),
      requested_places: { origin, destination },
      journeys: rows,
      truncated: connections.length > rows.length,
      limitation:
        'Only account-approved carriers supporting coordinate search within 500 m. Inspect actual boarding stations and modes; results may include bus or mixed trips, not just trains. Missing coverage does not mean no trains exist. Prices and vacancy can change; no booking was made.',
    };
  }
  return { airportActivity, flightOffers, groundJourneys };
}

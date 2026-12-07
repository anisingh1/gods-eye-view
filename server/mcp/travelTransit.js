import { ToolError } from '../../src/tools/catalog.js';
import { resolveGoogleServerKey } from '../providers/places/google-key.js';
import {
  createTravelHttp,
  travelPoint,
  travelRows,
  travelDate,
} from './travelHttp.js';

export function createTravelTransit(options = {}) {
  const http = options.http || createTravelHttp(options);
  async function endpoint(value, signal) {
    if (!value || (value.place_id && (value.lat != null || value.lon != null)))
      throw new ToolError(
        'invalid_arguments',
        'Use a Google place_id or exact coordinates, not both',
      );
    return value.place_id
      ? http.place(value.place_id, signal)
      : travelPoint(value);
  }
  async function journeys(provider, args, { signal } = {}) {
    if (!['google', 'transitland'].includes(provider))
      throw new ToolError('invalid_arguments', 'Unknown transit provider');
    if (args.departure_time && args.arrival_time)
      throw new ToolError(
        'invalid_arguments',
        'Specify departure OR arrival, not both',
      );
    let input,
      init = { signal };
    if (provider === 'google') {
      if (args.departure_date)
        throw new ToolError(
          'invalid_arguments',
          'Google transit requires a UTC timestamp, not a separate local date',
        );
      const time = args.departure_time || args.arrival_time;
      if (time) travelDate(time.slice(0, 10));
      if (
        time &&
        (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/.test(
          time,
        ) ||
          !Number.isFinite(Date.parse(time)) ||
          Date.parse(time) < (options.now || Date.now)() - 7 * 86400000 ||
          Date.parse(time) > (options.now || Date.now)() + 100 * 86400000)
      )
        throw new ToolError(
          'invalid_arguments',
          'Google transit time must be a real UTC timestamp within -7/+100 days',
        );
      const key =
        http.value('GOOGLE_TRAVEL_API_KEY') ||
        resolveGoogleServerKey(options.environment || process.env);
      if (!key)
        throw new ToolError(
          'unavailable',
          'Google transit requires a server key with Routes API enabled',
        );
      const [from, to] = await Promise.all([
        endpoint(args.from, signal),
        endpoint(args.to, signal),
      ]);
      const waypoint = ({ lat, lon }) => ({
        location: { latLng: { latitude: lat, longitude: lon } },
      });
      input = 'https://routes.googleapis.com/directions/v2:computeRoutes';
      init = {
        ...init,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask':
            'routes.distanceMeters,routes.duration,routes.legs,routes.polyline,routes.travelAdvisory.transitFare',
        },
        body: JSON.stringify({
          origin: waypoint(from),
          destination: waypoint(to),
          travelMode: 'TRANSIT',
          computeAlternativeRoutes: true,
          ...(time
            ? { [args.arrival_time ? 'arrivalTime' : 'departureTime']: time }
            : {}),
          ...(args.preferred_modes
            ? {
                transitPreferences: {
                  allowedTravelModes: args.preferred_modes,
                },
              }
            : {}),
        }),
      };
      const { data: payload, fetched_at } = await http.read(
        'Google Routes',
        input,
        init,
      );
      const routes = travelRows(payload.routes ?? [], 'Google Routes');
      const records = routes.slice(0, 10).map((route) => {
        if (
          !Number.isFinite(route.distanceMeters) ||
          !/^\d+(\.\d+)?s$/.test(route.duration)
        )
          throw new ToolError(
            'malformed',
            'Google transit omitted route distance or duration',
          );
        return {
          distance_m: route.distanceMeters,
          duration_seconds: Number(route.duration.slice(0, -1)),
          fare: route.travelAdvisory?.transitFare || null,
          encoded_polyline: route.polyline?.encodedPolyline || null,
          segments: travelRows(route.legs, 'Google Routes', 20).flatMap((leg) =>
            travelRows(leg.steps, 'Google Routes', 500).map((step) => ({
              mode:
                step.transitDetails?.transitLine?.vehicle?.type ||
                step.travelMode ||
                null,
              duration: step.staticDuration || null,
              distance_m: step.distanceMeters ?? null,
              instruction: step.navigationInstruction?.instructions || null,
              transit: step.transitDetails || null,
            })),
          ),
        };
      });
      return {
        provider: 'google',
        from,
        to,
        records,
        total_returned_routes: routes.length,
        truncated: routes.length > records.length,
        retrieved_at: fetched_at,
        limitation:
          'Google transit coverage varies. Preferred modes are not guarantees. Fare is optional Google Money (currencyCode/units/nanos), not a bookable ticket. No flight inventory or reserved seat availability. Geometry is provider-returned, not a guessed map annotation.',
        attribution: 'Google Maps',
      };
    }
    if (args.arrival_time || args.preferred_modes)
      throw new ToolError(
        'invalid_arguments',
        'Transitland currently supports departure-based transit/walking without preferred mode filters here',
      );
    if (
      Boolean(args.departure_date) !== Boolean(args.departure_time) ||
      (args.departure_time &&
        !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(args.departure_time))
    )
      throw new ToolError(
        'invalid_arguments',
        'Transitland requires paired local YYYY-MM-DD and HH:MM[:SS], or neither for now',
      );
    if (args.departure_date) travelDate(args.departure_date);
    const key = http.credential('Transitland', 'TRANSITLAND_API_KEY');
    const [from, to] = await Promise.all([
      endpoint(args.from, signal),
      endpoint(args.to, signal),
    ]);
    const query = new URLSearchParams({
      fromPlace: `${from.lat},${from.lon}`,
      toPlace: `${to.lat},${to.lon}`,
      maxItineraries: '3',
    });
    if (args.departure_date) {
      query.set('date', args.departure_date);
      query.set('time', args.departure_time);
    }
    const { data: payload, fetched_at } = await http.read(
      'Transitland',
      `https://transit.land/api/v2/routing/otp/plan?${query}`,
      { signal, headers: { apikey: key } },
    );
    if (!payload.plan)
      throw new ToolError(
        'unavailable',
        'Transitland returned no plan; check US GTFS coverage and travel date',
      );
    const records = travelRows(payload.plan.itineraries, 'Transitland', 10).map(
      (row) => ({
        duration_seconds: row.duration,
        departure_epoch_ms: row.startTime,
        arrival_epoch_ms: row.endTime,
        transfers: row.transfers,
        fare: null,
        segments: travelRows(row.legs, 'Transitland', 100).map((leg) => ({
          mode: leg.mode,
          from: leg.from,
          to: leg.to,
          route: leg.route,
          agency: leg.agencyName,
          departure_epoch_ms: leg.startTime,
          arrival_epoch_ms: leg.endTime,
          real_time: leg.realTime ?? null,
          departure_delay_seconds: leg.departureDelay ?? null,
          arrival_delay_seconds: leg.arrivalDelay ?? null,
          encoded_polyline: leg.legGeometry?.points || null,
        })),
      }),
    );
    return {
      provider,
      from,
      to,
      records,
      retrieved_at: fetched_at,
      attribution: 'Transitland and underlying GTFS operators',
      limitation:
        'US static GTFS routing; realtime currently San Francisco Bay Area only. No fares or bookable seats. Transfers.txt and cross-timezone trips are not fully supported. Local times are at the origin; do not pass UTC clock time as local time.',
    };
  }
  return { journeys };
}

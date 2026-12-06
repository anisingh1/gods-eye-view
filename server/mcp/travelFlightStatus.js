import { ToolError } from '../../src/tools/catalog.js';
import { createTravelHttp, travelRows } from './travelHttp.js';

export function createTravelFlightStatus(options = {}) {
  const http = options.http || createTravelHttp(options);
  async function flight(provider, { flight_iata }, { signal } = {}) {
    if (!/^[A-Z0-9]{2}[0-9]{1,5}$/.test(flight_iata || ''))
      throw new ToolError(
        'invalid_arguments',
        'Provide an exact IATA flight designator',
      );
    let payload,
      fetched_at,
      records,
      more = false;
    if (provider === 'airlabs') {
      const query = new URLSearchParams({
        flight_iata,
        api_key: http.credential('AirLabs', 'AIRLABS_API_KEY'),
      });
      ({ data: payload, fetched_at } = await http.read(
        'AirLabs',
        `https://airlabs.co/api/v9/flight?${query}`,
        { signal, ttl: 60000 },
      ));
      const row = payload.response;
      if (!row || row.flight_iata !== flight_iata)
        throw new ToolError(
          'malformed',
          'AirLabs omitted or mismatched the flight',
        );
      records = [
        {
          flight_iata: row.flight_iata,
          status: row.status || null,
          airline_iata: row.airline_iata || null,
          departure: {
            airport_iata: row.dep_iata,
            scheduled_epoch_seconds: row.dep_time_ts ?? null,
            estimated_epoch_seconds: row.dep_estimated_ts ?? null,
            actual_epoch_seconds: row.dep_actual_ts ?? null,
            gate: row.dep_gate || null,
            terminal: row.dep_terminal || null,
            delay_minutes: row.dep_delayed ?? null,
          },
          arrival: {
            airport_iata: row.arr_iata,
            scheduled_epoch_seconds: row.arr_time_ts ?? null,
            estimated_epoch_seconds: row.arr_estimated_ts ?? null,
            actual_epoch_seconds: row.arr_actual_ts ?? null,
            gate: row.arr_gate || null,
            terminal: row.arr_terminal || null,
            delay_minutes: row.arr_delayed ?? null,
          },
          aircraft: row.aircraft_icao || null,
          provider_updated_epoch_seconds: row.updated ?? null,
        },
      ];
    } else if (provider === 'aviationstack') {
      const query = new URLSearchParams({
        flight_iata,
        access_key: http.credential('Aviationstack', 'AVIATIONSTACK_API_KEY'),
        limit: '10',
      });
      ({ data: payload, fetched_at } = await http.read(
        'Aviationstack',
        `https://api.aviationstack.com/v1/flights?${query}`,
        { signal, ttl: 60000 },
      ));
      records = travelRows(payload.data, 'Aviationstack', 10).map((row) => {
        if (row.flight?.iata !== flight_iata)
          throw new ToolError(
            'malformed',
            'Aviationstack returned a different flight',
          );
        return {
          flight_iata,
          date: row.flight_date,
          status: row.flight_status,
          airline: row.airline,
          departure: row.departure,
          arrival: row.arrival,
          aircraft: row.aircraft || null,
          live: row.live || null,
        };
      });
      more =
        Number.isFinite(payload.pagination?.total) &&
        payload.pagination.total > records.length;
    } else
      throw new ToolError(
        'invalid_arguments',
        'Unknown flight-status provider',
      );
    return {
      provider,
      records,
      truncated: more,
      retrieved_at: fetched_at,
      attribution: provider,
      limitation:
        'Current/closest operating flight, not a future-day inventory, daily airport count, fare or seat-availability API. Reused flight numbers can refer to multiple dates; inspect actual date and timestamps. Some fields and HTTPS access depend on plan; never downgrade credential-bearing requests to HTTP.',
    };
  }
  return { flight };
}

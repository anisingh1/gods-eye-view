import { ToolError } from '../../src/tools/catalog.js';
import {
  FORECAST_PROVIDERS,
  TRAVEL_READS,
} from '../../src/tools/travelCatalog.js';
import { resolveGoogleServerKey } from '../providers/places/google-key.js';
import { createTravelHttp } from './travelHttp.js';
import { createTravelForecasts } from './travelForecasts.js';
import { createTravelTransit } from './travelTransit.js';
import { createTravelAlerts } from './travelAlerts.js';
import { createTravelFlightStatus } from './travelFlightStatus.js';

export function createTravelPlanning(options = {}) {
  const http = createTravelHttp(options);
  const shared = { ...options, http };
  const forecasts = createTravelForecasts(shared);
  const transit = createTravelTransit(shared);
  const alerts = createTravelAlerts(shared);
  const status = createTravelFlightStatus(shared);
  return {
    ...forecasts,
    ...transit,
    ...alerts,
    ...status,
    providers() {
      const google = Boolean(
        http.value('GOOGLE_TRAVEL_API_KEY') ||
        resolveGoogleServerKey(options.environment || process.env),
      );
      const records = Object.entries(FORECAST_PROVIDERS).map(
        ([provider, row]) => ({
          provider,
          capability: 'forecast',
          configured:
            provider === 'google-weather'
              ? google
              : Boolean(http.value(row.key)) || Boolean(row.optionalKey),
          credential_names: [row.key],
          signup_url: row.signup,
          horizon_days: row.maxDays,
          limitation:
            provider === 'open-meteo'
              ? 'Keyless hosted usage is noncommercial/evaluation; commercial hosted service needs a subscription.'
              : provider === 'visual-crossing'
                ? 'Anonymous commercial use has shared application/IP fair-use limits.'
                : 'API enablement, billing and plan horizons must be verified.',
        }),
      );
      for (const [provider, capability, keys, signup] of [
        [
          'google',
          'transit',
          ['GOOGLE_TRAVEL_API_KEY'],
          'https://developers.google.com/maps/documentation/routes/get-api-key',
        ],
        [
          'transitland',
          'US transit',
          ['TRANSITLAND_API_KEY'],
          'https://app.interline.io/products/tlv2_api/orders/new',
        ],
        [
          'airlabs',
          'flight status',
          ['AIRLABS_API_KEY'],
          'https://airlabs.co/account',
        ],
        [
          'aviationstack',
          'flight status',
          ['AVIATIONSTACK_API_KEY'],
          'https://aviationstack.com/signup/free',
        ],
        [
          'cirium',
          'licensed airport schedules',
          ['CIRIUM_APP_ID', 'CIRIUM_APP_KEY'],
          'https://developer.flightstats.com/',
        ],
        [
          'duffel',
          'flight offers',
          ['DUFFEL_ACCESS_TOKEN'],
          'https://app.duffel.com/join',
        ],
        [
          'distribusion',
          'licensed ground journeys',
          ['DISTRIBUSION_API_KEY'],
          'https://www.distribusion.com/',
        ],
      ])
        records.push({
          provider,
          capability,
          credential_names: keys,
          signup_url: signup,
          configured:
            provider === 'google'
              ? google
              : keys.every((key) => Boolean(http.value(key))),
          ...(provider === 'cirium'
            ? {
                enabled:
                  http
                    .value('CIRIUM_AIRPORT_SCHEDULES_ENABLED')
                    .toLowerCase() === 'true',
              }
            : {}),
        });
      records.push(
        ...['nws', 'sachet', 'meteoalarm'].map((provider) => ({
          provider,
          capability: 'authoritative alerts',
          configured: true,
          credential_names: [],
        })),
      );
      return {
        records,
        limitation:
          'Configured means credentials/keyless access exist, NOT a successful live check or coverage guarantee. No credentials, accounts, subscriptions or bookings are created by this tool.',
      };
    },
    async read(source, operation, parameters, options) {
      if (!TRAVEL_READS[source]?.[operation])
        throw new ToolError(
          'invalid_arguments',
          'Unknown travel source operation',
        );
      if (source.startsWith('travel-forecast-'))
        return forecasts.forecast(
          source.slice('travel-forecast-'.length),
          parameters,
          options,
        );
      if (source.startsWith('travel-transit-'))
        return transit.journeys(
          source.slice('travel-transit-'.length),
          parameters,
          options,
        );
      if (source.startsWith('travel-status-'))
        return status.flight(
          source.slice('travel-status-'.length),
          parameters,
          options,
        );
      if (source.startsWith('travel-alerts-'))
        return alerts.active(
          source.slice('travel-alerts-'.length),
          parameters,
          options,
        );
      throw new ToolError('unsupported', 'Travel source has no adapter');
    },
  };
}

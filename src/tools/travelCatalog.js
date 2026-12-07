export const FORECAST_PROVIDERS = Object.freeze({
  'open-meteo': {
    maxDays: 16,
    key: 'OPEN_METEO_API_KEY',
    signup: 'https://open-meteo.com/en/pricing',
    optionalKey: true,
  },
  'google-weather': {
    maxDays: 10,
    key: 'GOOGLE_TRAVEL_API_KEY',
    signup:
      'https://developers.google.com/maps/documentation/weather/get-api-key',
  },
  weatherapi: {
    maxDays: 14,
    key: 'WEATHERAPI_API_KEY',
    signup: 'https://www.weatherapi.com/signup.aspx',
  },
  openweather: {
    maxDays: 5,
    key: 'OPENWEATHER_API_KEY',
    signup: 'https://home.openweathermap.org/users/sign_up',
  },
  'tomorrow-io': {
    maxDays: 5,
    key: 'TOMORROW_API_KEY',
    signup: 'https://app.tomorrow.io/signup',
  },
  'visual-crossing': {
    maxDays: 15,
    key: 'VISUAL_CROSSING_API_KEY',
    signup: 'https://www.visualcrossing.com/sign-up/',
    optionalKey: true,
  },
  weatherbit: {
    maxDays: 16,
    key: 'WEATHERBIT_API_KEY',
    signup: 'https://www.weatherbit.io/account/create',
  },
});
const lat = { type: 'number', minimum: -90, maximum: 90 };
const lon = { type: 'number', minimum: -180, maximum: 180 };
const endpoint = {
  type: 'object',
  additionalProperties: false,
  description:
    'An exact Google place_id, OR exact lat/lon from Google or resolve_chat_location; never a guessed location.',
  properties: {
    place_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,256}$' },
    lat,
    lon,
  },
};
const operation = (properties, required = []) => ({
  path: null,
  parameters: {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  },
});
export const TRANSIT_READ = operation(
  {
    from: endpoint,
    to: endpoint,
    departure_time: {
      type: 'string',
      description:
        'Google: RFC3339 UTC timestamp ending Z. Transitland: origin-local HH:MM:SS; provide departure_date.',
    },
    arrival_time: {
      type: 'string',
      description:
        'Google only: RFC3339 UTC timestamp ending Z; mutually exclusive with departure_time.',
    },
    departure_date: {
      type: 'string',
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
      description:
        'Transitland only: origin-local date, paired with departure_time.',
    },
    preferred_modes: {
      type: 'array',
      maxItems: 5,
      minItems: 1,
      items: {
        type: 'string',
        enum: ['BUS', 'SUBWAY', 'TRAIN', 'LIGHT_RAIL', 'RAIL'],
      },
    },
  },
  ['from', 'to'],
);
export const ALERT_READ = operation(
  {
    lat,
    lon,
    country: {
      type: 'string',
      pattern: '^[A-Z]{2}$',
      description:
        'Actual destination ISO country; selects an authoritative feed. Never assume worldwide coverage.',
    },
  },
  ['lat', 'lon', 'country'],
);
export const FLIGHT_STATUS_READ = operation(
  {
    flight_iata: {
      type: 'string',
      pattern: '^[A-Z0-9]{2}[0-9]{1,5}$',
      description:
        'Exact IATA flight designator from a real flight receipt, e.g. AI101. Current/closest flight only, not a future schedule search.',
    },
  },
  ['flight_iata'],
);
export const TRAVEL_READS = Object.freeze({
  ...Object.fromEntries(
    Object.entries(FORECAST_PROVIDERS).map(([provider, config]) => [
      `travel-forecast-${provider}`,
      {
        forecast: operation(
          {
            lat,
            lon,
            days: { type: 'integer', minimum: 1, maximum: config.maxDays },
          },
          ['lat', 'lon'],
        ),
      },
    ]),
  ),
  'travel-transit-google': { journeys: TRANSIT_READ },
  'travel-transit-transitland': { journeys: TRANSIT_READ },
  'travel-status-airlabs': { flight: FLIGHT_STATUS_READ },
  'travel-status-aviationstack': { flight: FLIGHT_STATUS_READ },
  'travel-alerts-nws': { active: ALERT_READ },
  'travel-alerts-meteoalarm': { active: ALERT_READ },
  'travel-alerts-sachet': { active: ALERT_READ },
});

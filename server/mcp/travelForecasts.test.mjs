import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravelForecasts } from './travelForecasts.js';
import { createTravelHttp } from './travelHttp.js';

const now = () => Date.parse('2026-12-05T12:00:00Z');
const day = '2026-12-05';
const point = { lat: 30, lon: 78, days: 1 };
const fixtures = {
  'open-meteo': {
    timezone: 'Asia/Kolkata',
    daily_units: {
      temperature_2m_max: '°C',
      precipitation_sum: 'mm',
      wind_speed_10m_max: 'km/h',
    },
    daily: {
      time: [day],
      temperature_2m_min: [0],
      temperature_2m_max: [8],
      precipitation_sum: [0],
      precipitation_probability_max: [0],
      wind_speed_10m_max: [3],
      weather_code: [0],
    },
  },
  'google-weather': {
    timeZone: { id: 'Asia/Kolkata' },
    forecastDays: [
      {
        displayDate: { year: 2026, month: 12, day: 5 },
        minTemperature: { degrees: 0, unit: 'CELSIUS' },
        maxTemperature: { degrees: 8, unit: 'CELSIUS' },
        daytimeForecast: {
          precipitation: {
            probability: { percent: 0 },
            qpf: { quantity: 0, unit: 'MILLIMETERS' },
          },
        },
        nighttimeForecast: {
          precipitation: {
            probability: { percent: 0 },
            qpf: { quantity: 0, unit: 'MILLIMETERS' },
          },
        },
      },
    ],
  },
  weatherapi: {
    location: { tz_id: 'Asia/Kolkata' },
    forecast: {
      forecastday: [
        {
          date: day,
          day: {
            mintemp_c: 0,
            maxtemp_c: 8,
            totalprecip_mm: 0,
            daily_chance_of_rain: '0',
            maxwind_kph: 3,
          },
        },
      ],
    },
  },
  openweather: {
    cod: '200',
    city: { timezone: 19800 },
    list: [
      {
        dt: now() / 1000 + 10800,
        main: { temp: 0 },
        pop: 0.25,
        wind: { speed: 2 },
      },
    ],
  },
  'tomorrow-io': {
    timelines: {
      daily: [
        {
          time: `${day}T00:00:00Z`,
          values: {
            temperatureMin: 0,
            temperatureMax: 8,
            rainAccumulationSum: 0,
            precipitationProbabilityMax: 0,
            windSpeedMax: 2,
          },
        },
      ],
    },
  },
  'visual-crossing': {
    timezone: 'Asia/Kolkata',
    days: [
      {
        datetime: day,
        tempmin: 0,
        tempmax: 8,
        precip: 0,
        precipprob: 0,
        windspeed: 3,
        source: 'fcst',
      },
    ],
  },
  weatherbit: {
    timezone: 'Asia/Kolkata',
    data: [
      {
        valid_date: day,
        min_temp: 0,
        max_temp: 8,
        precip: 0,
        pop: 0,
        wind_spd: 2,
      },
    ],
  },
};
const environment = {
  GOOGLE_TRAVEL_API_KEY: 'fixture-secret',
  WEATHERAPI_API_KEY: 'fixture-secret',
  OPENWEATHER_API_KEY: 'fixture-secret',
  TOMORROW_API_KEY: 'fixture-secret',
  WEATHERBIT_API_KEY: 'fixture-secret',
};
for (const [provider, payload] of Object.entries(fixtures)) {
  test(`${provider} normalizes forecast dates, zero values and declared units without exposing credentials`, async () => {
    const calls = [];
    const service = createTravelForecasts({
      now,
      environment,
      fetchImpl: async (input, init) => {
        const url = new URL(input);
        calls.push(url);
        assert.equal(init.redirect, 'error');
        assert.equal(url.protocol, 'https:');
        return Response.json(payload);
      },
    });
    const result = await service.forecast(provider, point);
    assert.equal(calls.length, 1);
    assert.equal(JSON.stringify(result).includes('fixture-secret'), false);
    if (provider === 'openweather') {
      assert.equal(result.resolution, '3-hourly');
      assert.equal(result.records[0].temperature_c, 0);
      assert.equal(result.records[0].precipitation_probability_pct, 25);
      assert.equal(result.records[0].wind_kph, 7.2);
      assert.equal(
        Object.hasOwn(result.records[0], 'temperature_min_c'),
        false,
      );
      assert.equal(result.coverage_complete, false);
    } else {
      assert.equal(result.records[0].date, day);
      assert.equal(result.records[0].temperature_min_c, 0);
      assert.equal(result.records[0].precipitation_probability_pct, 0);
      assert.equal(result.coverage_complete, true);
    }
    const cached = await service.forecast(provider, point);
    assert.equal(calls.length, 1);
    assert.equal(cached.retrieved_at, result.retrieved_at);
  });
}
test('commercial Open-Meteo uses the customer endpoint; missing keys and unsupported horizons fail before requests', async () => {
  let calls = 0;
  const service = createTravelForecasts({
    now,
    environment: { OPEN_METEO_API_KEY: 'fixture-commercial' },
    fetchImpl: async (input) => {
      calls++;
      assert.equal(new URL(input).hostname, 'customer-api.open-meteo.com');
      return Response.json(fixtures['open-meteo']);
    },
  });

  await service.forecast('open-meteo', point);
  await assert.rejects(service.forecast('weatherapi', point), {
    code: 'unavailable',
  });
  await assert.rejects(service.forecast('tomorrow-io', { ...point, days: 6 }), {
    code: 'invalid_arguments',
  });
  assert.equal(calls, 1);
});
test('Google protobuf zero-valued numeric fields can be omitted without becoming unknown or invalid', async () => {
  const payload = structuredClone(fixtures['google-weather']);
  const row = payload.forecastDays[0];
  delete row.minTemperature.degrees;
  for (const part of [row.daytimeForecast, row.nighttimeForecast]) {
    delete part.precipitation.probability.percent;
    delete part.precipitation.qpf.quantity;
  }
  const service = createTravelForecasts({
    now,
    environment,
    fetchImpl: async () => Response.json(payload),
  });
  const data = await service.forecast('google-weather', point);
  assert.equal(data.records[0].temperature_min_c, 0);
  assert.equal(data.records[0].precipitation_mm, 0);
  assert.equal(data.records[0].precipitation_probability_pct, 0);
});

test('daily array misalignment, duplicate dates, foreign units and statistical periods are explicit errors', async () => {
  for (const [provider, payload] of [
    [
      'open-meteo',
      {
        ...fixtures['open-meteo'],
        daily: { ...fixtures['open-meteo'].daily, temperature_2m_min: [] },
      },
    ],
    [
      'google-weather',
      {
        forecastDays: [
          {
            ...fixtures['google-weather'].forecastDays[0],
            maxTemperature: { degrees: 46, unit: 'FAHRENHEIT' },
          },
        ],
      },
    ],
    [
      'visual-crossing',
      {
        days: [
          fixtures['visual-crossing'].days[0],
          fixtures['visual-crossing'].days[0],
        ],
      },
    ],
    [
      'visual-crossing',
      { days: [{ ...fixtures['visual-crossing'].days[0], source: 'stats' }] },
    ],
  ]) {
    const service = createTravelForecasts({
      now,
      environment,
      fetchImpl: async () => Response.json(payload),
    });
    await assert.rejects(service.forecast(provider, { ...point, days: 2 }), {
      code: 'malformed',
    });
  }
});
test('shared HTTP rejects oversized bodies, hides provider secrets, observes cancellation and enforces cooldown', async () => {
  let calls = 0;
  const service = createTravelHttp({
    now,
    environment: {},
    fetchImpl: async () => {
      calls++;
      return new Response('fixture-secret', {
        status: 429,
        headers: { 'retry-after': '60' },
      });
    },
  });
  await assert.rejects(
    service.read('fixture', 'https://example.com'),
    (error) =>
      error.code === 'retry_later' && !error.message.includes('fixture-secret'),
  );
  await assert.rejects(service.read('fixture', 'https://example.com'), {
    code: 'retry_later',
  });
  assert.equal(calls, 1);
  const aborted = AbortSignal.abort();
  await assert.rejects(
    service.read('other', 'https://example.com', { signal: aborted }),
    { name: 'AbortError' },
  );
  const huge = createTravelHttp({
    fetchImpl: async () =>
      new Response('{}', {
        headers: { 'content-length': String(5 * 1024 * 1024) },
      }),
  });
  await assert.rejects(huge.read('fixture', 'https://example.com'), {
    code: 'malformed',
  });
});

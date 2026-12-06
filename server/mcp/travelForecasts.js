import { ToolError } from '../../src/tools/catalog.js';
import { resolveGoogleServerKey } from '../providers/places/google-key.js';
import {
  createTravelHttp,
  travelPoint,
  travelRows,
  travelDate,
} from './travelHttp.js';
import { FORECAST_PROVIDERS } from '../../src/tools/travelCatalog.js';
const number = (value) => (Number.isFinite(value) ? value : null);
const daily = (date, min, max, rain, probability, wind, conditions) => {
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min > max ||
    (Number.isFinite(probability) && (probability < 0 || probability > 100))
  )
    throw new ToolError(
      'malformed',
      'Forecast returned invalid temperatures or precipitation probability',
    );
  return {
    date: travelDate(date),
    temperature_min_c: min,
    temperature_max_c: max,
    precipitation_mm: number(rain),
    precipitation_probability_pct: number(probability),
    wind_kph: number(wind),
    conditions: conditions || null,
  };
};

export function createTravelForecasts(options = {}) {
  const http = options.http || createTravelHttp(options);
  async function forecast(provider, args, { signal } = {}) {
    const config = FORECAST_PROVIDERS[provider];
    if (!config)
      throw new ToolError('invalid_arguments', 'Unknown forecast provider');
    const { lat, lon } = travelPoint(args);
    const days = args.days ?? Math.min(7, config.maxDays);
    if (!Number.isInteger(days) || days < 1 || days > config.maxDays)
      throw new ToolError(
        'invalid_arguments',
        `${provider} supports 1 to ${config.maxDays} forecast days`,
      );
    const params = new URLSearchParams();
    let url, key;
    if (provider === 'google-weather') {
      key =
        http.value(config.key) ||
        resolveGoogleServerKey(options.environment || process.env);
      if (!key)
        throw new ToolError(
          'unavailable',
          'Google Weather requires a server key with Weather API enabled',
        );
    } else
      key = config.optionalKey
        ? http.value(config.key)
        : http.credential(provider, config.key);
    const location = `${lat},${lon}`;
    switch (provider) {
      case 'open-meteo':
        params.set('latitude', lat);
        params.set('longitude', lon);
        params.set('timezone', 'auto');
        params.set('forecast_days', days);
        params.set(
          'daily',
          'temperature_2m_min,temperature_2m_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,weather_code',
        );
        if (key) params.set('apikey', key);
        url = `https://${key ? 'customer-api' : 'api'}.open-meteo.com/v1/forecast`;
        break;
      case 'google-weather':
        params.set('key', key);
        params.set('location.latitude', lat);
        params.set('location.longitude', lon);
        params.set('days', days);
        params.set('pageSize', days);
        params.set('unitsSystem', 'METRIC');
        url = 'https://weather.googleapis.com/v1/forecast/days:lookup';
        break;
      case 'weatherapi':
        params.set('key', key);
        params.set('q', location);
        params.set('days', days);
        url = 'https://api.weatherapi.com/v1/forecast.json';
        break;
      case 'openweather':
        params.set('appid', key);
        params.set('lat', lat);
        params.set('lon', lon);
        params.set('units', 'metric');
        url = 'https://api.openweathermap.org/data/2.5/forecast';
        break;
      case 'tomorrow-io':
        params.set('apikey', key);
        params.set('location', location);
        params.set('timesteps', 'daily');
        params.set('units', 'metric');
        url = 'https://api.tomorrow.io/v4/weather/forecast';
        break;
      case 'visual-crossing':
        if (key) params.set('key', key);
        params.set('unitGroup', 'metric');
        params.set('include', 'days');
        params.set('contentType', 'json');
        url = `https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/${location}`;
        break;
      case 'weatherbit':
        params.set('key', key);
        params.set('lat', lat);
        params.set('lon', lon);
        params.set('days', days);
        params.set('units', 'M');
        url = 'https://api.weatherbit.io/v2.0/forecast/daily';
        break;
    }
    const { data: payload, fetched_at } = await http.read(
      provider,
      `${url}?${params}`,
      { signal, ttl: 600000 },
    );
    let records,
      timeZone = null,
      resolution = 'daily';
    switch (provider) {
      case 'open-meteo': {
        const data = payload.daily;
        const dates = travelRows(data?.time, provider, 16);
        for (const field of [
          'temperature_2m_min',
          'temperature_2m_max',
          'precipitation_sum',
          'precipitation_probability_max',
          'wind_speed_10m_max',
          'weather_code',
        ])
          if (
            !Array.isArray(data[field]) ||
            data[field].length !== dates.length
          )
            throw new ToolError(
              'malformed',
              'Open-Meteo returned misaligned daily arrays',
            );
        if (
          payload.daily_units?.temperature_2m_max !== '°C' ||
          payload.daily_units?.precipitation_sum !== 'mm' ||
          payload.daily_units?.wind_speed_10m_max !== 'km/h'
        )
          throw new ToolError(
            'malformed',
            'Open-Meteo returned unexpected measurement units',
          );
        records = dates.map((date, i) =>
          daily(
            date,
            data.temperature_2m_min[i],
            data.temperature_2m_max[i],
            data.precipitation_sum[i],
            data.precipitation_probability_max[i],
            data.wind_speed_10m_max[i],
            String(data.weather_code[i]),
          ),
        );
        timeZone = payload.timezone;
        break;
      }
      case 'google-weather':
        records = travelRows(payload.forecastDays, provider, 10).map((row) => {
          if (
            row.minTemperature?.unit !== 'CELSIUS' ||
            row.maxTemperature?.unit !== 'CELSIUS'
          )
            throw new ToolError(
              'malformed',
              'Google Weather returned unexpected temperature units',
            );
          const date = row.displayDate;
          const day = row.daytimeForecast;
          const night = row.nighttimeForecast;
          // Google protobuf JSON may omit zero-valued numeric fields.
          const rain = [day, night].map((part) =>
            part?.precipitation?.qpf
              ? (part.precipitation.qpf.quantity ?? 0)
              : null,
          );
          for (const part of [day, night])
            if (
              part?.precipitation?.qpf &&
              part.precipitation.qpf.unit !== 'MILLIMETERS'
            )
              throw new ToolError(
                'malformed',
                'Google Weather returned unexpected precipitation units',
              );
          const probabilities = [
            day?.precipitation?.probability
              ? (day.precipitation.probability.percent ?? 0)
              : null,
            night?.precipitation?.probability
              ? (night.precipitation.probability.percent ?? 0)
              : null,
          ].filter(Number.isFinite);
          return daily(
            `${date?.year}-${String(date?.month).padStart(2, '0')}-${String(date?.day).padStart(2, '0')}`,
            row.minTemperature.degrees ?? 0,
            row.maxTemperature.degrees ?? 0,
            rain.every(Number.isFinite) ? rain[0] + rain[1] : null,
            probabilities.length ? Math.max(...probabilities) : null,
            null,
            day?.weatherCondition?.description?.text,
          );
        });
        timeZone = payload.timeZone?.id;
        break;
      case 'weatherapi':
        records = travelRows(payload.forecast?.forecastday, provider, 14).map(
          ({ date, day }) =>
            daily(
              date,
              day?.mintemp_c,
              day?.maxtemp_c,
              day?.totalprecip_mm,
              day?.daily_chance_of_rain == null
                ? null
                : Number(day.daily_chance_of_rain),
              day?.maxwind_kph,
              day?.condition?.text,
            ),
        );
        timeZone = payload.location?.tz_id;
        break;
      case 'openweather':
        if (String(payload.cod) !== '200')
          throw new ToolError(
            'unavailable',
            'OpenWeather rejected the forecast',
          );
        resolution = '3-hourly';
        timeZone = Number.isFinite(payload.city?.timezone)
          ? `UTC offset ${payload.city.timezone} seconds`
          : null;
        records = travelRows(payload.list, provider, 40)
          .map((row) => {
            if (!Number.isFinite(row.dt))
              throw new ToolError(
                'malformed',
                'OpenWeather omitted forecast time',
              );
            return {
              time: new Date(row.dt * 1000).toISOString(),
              temperature_c: number(row.main?.temp),
              precipitation_probability_pct: Number.isFinite(row.pop)
                ? row.pop * 100
                : null,
              precipitation_mm: number(row.rain?.['3h']),
              wind_kph: Number.isFinite(row.wind?.speed)
                ? row.wind.speed * 3.6
                : null,
              conditions: row.weather?.[0]?.description || null,
            };
          })
          .slice(0, days * 8);
        break;
      case 'tomorrow-io':
        records = travelRows(payload.timelines?.daily, provider, 16)
          .slice(0, days)
          .map(({ time, values: v }) =>
            daily(
              time?.slice(0, 10),
              v?.temperatureMin,
              v?.temperatureMax,
              v?.rainAccumulationSum,
              v?.precipitationProbabilityMax,
              Number.isFinite(v?.windSpeedMax) ? v.windSpeedMax * 3.6 : null,
              null,
            ),
          );
        timeZone = 'UTC';
        break;
      case 'visual-crossing':
        records = travelRows(payload.days, provider, 32)
          .slice(0, days)
          .map((row) => {
            if (row.source === 'stats')
              throw new ToolError(
                'malformed',
                'Statistical climate data are not a weather forecast',
              );
            return daily(
              row.datetime,
              row.tempmin,
              row.tempmax,
              row.precip,
              row.precipprob,
              row.windspeed,
              row.conditions,
            );
          });
        timeZone = payload.timezone;
        break;
      case 'weatherbit':
        records = travelRows(payload.data, provider, 16).map((row) =>
          daily(
            row.valid_date || row.datetime,
            row.min_temp,
            row.max_temp,
            row.precip,
            row.pop,
            Number.isFinite(row.wind_spd) ? row.wind_spd * 3.6 : null,
            row.weather?.description,
          ),
        );
        timeZone = payload.timezone;
        break;
    }
    if (!records.length)
      throw new ToolError(
        'malformed',
        `${provider} returned no forecast records`,
      );
    if (
      resolution === 'daily' &&
      records.some(
        (row, index) =>
          index &&
          Date.parse(row.date) - Date.parse(records[index - 1].date) !==
            86400000,
      )
    )
      throw new ToolError(
        'malformed',
        `${provider} returned duplicate, unordered or discontinuous forecast dates`,
      );
    return {
      provider,
      location: { lat, lon },
      resolution,
      time_zone: timeZone || null,
      requested_days: days,
      returned_records: records.length,
      coverage_complete:
        records.length >= (resolution === 'daily' ? days : days * 8),
      records,
      retrieved_at: fetched_at,
      wind_basis:
        resolution === '3-hourly'
          ? 'interval'
          : ['weatherbit', 'visual-crossing'].includes(provider)
            ? 'daily_average'
            : 'daily_maximum_where_supplied',
      precipitation_basis:
        provider === 'tomorrow-io' || provider === 'openweather'
          ? 'rain_only'
          : 'provider_daily_total',
      probability_basis:
        provider === 'google-weather'
          ? 'maximum_returned_day_or_night_probability'
          : 'provider_probability',
      attribution:
        provider === 'open-meteo'
          ? 'Weather data by Open-Meteo.com; underlying weather models'
          : provider,
      limitation:
        'Forecast horizon and coverage depend on provider/plan. Missing values are unknown. Do not extrapolate beyond returned dates or treat forecasts as official alerts.',
    };
  }
  return { forecast };
}

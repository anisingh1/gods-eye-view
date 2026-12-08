import { readResponseJsonCapped, discardBody } from './common/http.js';
import { requiredFiniteQueryNumber } from './common/query.js';
import { sameSiteGated } from './common/same-site.js';
import { makeRateLimiter, resolvePerMinuteCap } from './common/rate-limit.js';

const TEN_MINUTES = 600_000;
const MAX_AGE = 2 * 3600_000;
const failure = (message, status = 503) =>
  Object.assign(new Error(message), { status });

/** Current conditions only; never substitutes a forecast or exposes credentials. */
export function cityTemperatureProxy({
  fetchImpl = globalThis.fetch,
  environment = process.env,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();
  const pending = new Map();
  const cap = resolvePerMinuteCap(
    environment.GEV_RATELIMIT_OPENWEATHER_PER_MIN,
    50,
  );
  const allow = cap
    ? makeRateLimiter({ windowMs: 60_000, max: cap, globalMax: cap, now })
    : () => true;
  let credential = null;
  let retryAt = 0;

  async function current(lat, lon) {
    const apiKey = String(environment.OPENWEATHER_API_KEY || '').trim();
    if (!apiKey)
      throw failure(
        'City temperatures require OPENWEATHER_API_KEY on the server',
      );
    if (credential !== apiKey) {
      credential = apiKey;
      cache.clear();
    }
    const key = `${apiKey}:${lat},${lon}`;
    const held = cache.get(key);
    if (held && now() < held.expires) return held.value;
    if (pending.has(key)) return pending.get(key);
    if (now() < retryAt || pending.size >= 4 || !allow('openweather'))
      throw failure('OpenWeather request limit reached; retry later', 429);
    const job = (async () => {
      const url = new URL('https://api.openweathermap.org/data/2.5/weather');
      url.search = new URLSearchParams({
        lat: String(lat),
        lon: String(lon),
        units: 'metric',
        appid: apiKey,
      }).toString();
      const signal = AbortSignal.timeout(10_000);
      let response;
      try {
        response = await fetchImpl(url, { signal, redirect: 'error' });
      } catch {
        throw failure('OpenWeather network request failed or timed out');
      }
      if (!response.ok) {
        await discardBody(response);
        if (response.status === 429) retryAt = now() + 60_000;
        throw failure(
          `OpenWeather HTTP ${response.status}; check credentials, plan and quota`,
          response.status === 429 ? 429 : 503,
        );
      }
      let body;
      try {
        body = await readResponseJsonCapped(response, 64 * 1024, signal);
      } catch {
        throw failure(
          'OpenWeather returned invalid or oversized current weather',
        );
      }
      const at = body?.dt * 1000;
      const temperature = body?.main?.temp;
      if (
        typeof body?.dt !== 'number' ||
        !Number.isFinite(at) ||
        at > now() + 600_000 ||
        now() - at > MAX_AGE ||
        !Number.isFinite(temperature) ||
        temperature < -100 ||
        temperature > 80 ||
        (body.cod !== undefined && String(body.cod) !== '200')
      )
        throw failure(
          'OpenWeather returned invalid or outdated current weather',
        );
      const value = {
        source: 'OpenWeather Current Weather',
        temperature,
        units: '°C',
        at: new Date(at).toISOString(),
      };
      if (credential === apiKey) {
        cache.delete(key);
        cache.set(key, {
          value,
          expires: Math.min(now() + TEN_MINUTES, at + MAX_AGE),
        });
        while (cache.size > 1024) cache.delete(cache.keys().next().value);
      }
      return value;
    })();
    pending.set(key, job);
    try {
      return await job;
    } finally {
      pending.delete(key);
    }
  }
  const handler = sameSiteGated(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...(status === 429 ? { 'Retry-After': '60' } : {}),
      });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'GET required' });
    const url = new URL(req.url, 'http://localhost');
    const lat = requiredFiniteQueryNumber(url.searchParams, 'lat');
    const lon = requiredFiniteQueryNumber(url.searchParams, 'lon');
    if (
      lat === null ||
      lon === null ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    )
      return send(400, { error: 'Valid latitude and longitude required' });
    try {
      return send(
        200,
        await current(Number(lat.toFixed(4)), Number(lon.toFixed(4))),
      );
    } catch (error) {
      return send(error.status || 503, {
        error: error.status ? error.message : 'City temperatures unavailable',
      });
    }
  });
  const install = (server) => {
    server.middlewares.use('/api/city-temperature', handler);
  };
  return {
    name: 'city-temperature',
    configureServer: install,
    configurePreviewServer: install,
  };
}

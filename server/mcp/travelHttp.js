import { ToolError } from '../../src/tools/catalog.js';
import {
  readResponseJsonCapped,
  readResponseTextCapped,
} from '../../src/sources/httpBody.js';
import { makeRateLimiter } from '../../src/sources/rateLimit.js';

export function travelDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new ToolError('invalid_arguments', 'Use a real YYYY-MM-DD date');
  return value;
}

export function travelPoint({ lat, lon }) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    throw new ToolError(
      'invalid_arguments',
      'Provide valid latitude and longitude',
    );
  return { lat, lon };
}

export function travelRows(value, provider, maximum = 2000) {
  if (!Array.isArray(value) || value.length > maximum)
    throw new ToolError(
      'malformed',
      `${provider} returned invalid or oversized records`,
    );
  return value;
}

export function createTravelHttp({
  fetchImpl = globalThis.fetch,
  environment = process.env,
  now = () => Date.now(),
} = {}) {
  const allowance = makeRateLimiter({
    windowMs: 60000,
    max: 60,
    globalMax: 240,
    now,
  });
  const cooldowns = new Map();
  const cache = new Map();
  const value = (key) => String(environment[key] || '').trim();
  function credential(provider, key) {
    if (!value(key))
      throw new ToolError(
        'unavailable',
        `${provider} requires ${key} on the server`,
      );
    return value(key);
  }
  async function read(
    provider,
    input,
    { signal, ttl = 0, text = false, ...init } = {},
  ) {
    signal?.throwIfAborted();
    const key = JSON.stringify([String(input), init, text]);
    const held = cache.get(key);
    if (held && now() < held.expires) return held.data;
    if (now() < (cooldowns.get(provider) || 0) || !allowance(provider))
      throw new ToolError(
        'retry_later',
        `${provider} request limit reached; retry later`,
      );
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000);
    let response;
    try {
      response = await fetchImpl(input, {
        ...init,
        signal: deadline,
        redirect: 'error',
      });
      if (!response.ok) {
        if (response.status === 429) {
          const retry = response.headers.get('retry-after');
          const seconds = Number(retry);
          const until =
            retry && !Number.isFinite(seconds)
              ? Date.parse(retry)
              : now() + (seconds > 0 ? seconds : 60) * 1000;
          cooldowns.set(
            provider,
            Number.isFinite(until) ? until : now() + 60000,
          );
        }
        await response.body?.cancel();
      }
    } catch {
      signal?.throwIfAborted();
      throw new ToolError(
        'unavailable',
        `${provider} network request failed or timed out`,
      );
    }
    if (!response.ok)
      throw new ToolError(
        response.status === 429 ? 'retry_later' : 'unavailable',
        `${provider} HTTP ${response.status}; check API enablement, credentials, plan and coverage`,
      );
    let data;
    try {
      data = await (text ? readResponseTextCapped : readResponseJsonCapped)(
        response,
        4 * 1024 * 1024,
        deadline,
      );
    } catch {
      signal?.throwIfAborted();
      throw new ToolError(
        'malformed',
        `${provider} returned invalid, oversized or incomplete data`,
      );
    }
    if (
      !text &&
      (!data || data.error || data.errors?.length || data.success === false)
    )
      throw new ToolError(
        'unavailable',
        `${provider} rejected the request; check account access`,
      );
    const result = { data, fetched_at: new Date(now()).toISOString() };
    if (ttl) {
      cache.set(key, { data: result, expires: now() + ttl });
      while (cache.size > 64) cache.delete(cache.keys().next().value);
    }
    return result;
  }
  async function place(id, signal) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id))
      throw new ToolError('invalid_arguments', 'Use an exact Google place_id');
    const { data: payload } = await read(
      'Google Place Details',
      `/api/google/place-details?place_id=${encodeURIComponent(id)}`,
      { signal },
    );
    if (payload.place?.id !== id)
      throw new ToolError(
        'malformed',
        'Google returned a different travel endpoint',
      );
    travelPoint(payload.place);
    return payload.place;
  }
  return { read, value, credential, place };
}

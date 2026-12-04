import { ToolError } from '../../src/tools/catalog.js';
import { makeRateLimiter } from '../../src/sources/rateLimit.js';
import { parseRetryAfterMs } from '../../src/sources/retryAfter.js';
import { waitForSignal } from '../../src/sources/requestDeadline.js';
import {
  coalesceProxyRequest,
  readResponseJsonCapped,
} from '../../src/sources/httpBody.js';
import { createBoundedCache } from '../providers/common/boundedCache.js';
import { providerUserAgent } from '../providers/common/userAgent.js';

const DAY_MS = 86_400_000;
const PAGE_SIZE = 200;
const shared = new WeakMap();

// Chat creates an MCP composition per request; provider budgets must outlive it.
export function sharedWildlifeSource(fetchImpl = globalThis.fetch) {
  if (!shared.has(fetchImpl))
    shared.set(fetchImpl, createWildlifeSource({ fetchImpl }));
  return shared.get(fetchImpl);
}

export function createWildlifeSource({ fetchImpl, now = () => Date.now() }) {
  const cache = createBoundedCache({
    dir: null,
    ttlMs: 600_000,
    maxMemoryEntries: 40,
    now,
  });
  const inFlight = new Map();
  const cooldown = new Map();
  const minute = makeRateLimiter({ windowMs: 60_000, max: 30, now });
  const daily = makeRateLimiter({ windowMs: DAY_MS, max: 8000, now });

  async function load(url, provider, signal) {
    const remaining = (cooldown.get(provider) || 0) - now();
    if (remaining > 0)
      throw new ToolError('retry_later', `${provider} is cooling down`, {
        retryAfterSeconds: Math.ceil(remaining / 1000),
      });
    if (!minute(provider))
      throw new ToolError(
        'retry_later',
        `${provider} minute request budget exhausted`,
        {
          retryAfterSeconds: 60,
        },
      );
    if (provider === 'inaturalist' && !daily(provider))
      throw new ToolError(
        'retry_later',
        'iNaturalist daily request budget exhausted',
        {
          retryAfterSeconds: 86400,
        },
      );
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
      : AbortSignal.timeout(20_000);
    try {
      const response = await fetchImpl(url, {
        signal: requestSignal,
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'User-Agent': providerUserAgent('wildlife-mcp'),
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429) {
          const delay = Math.max(
            1000,
            parseRetryAfterMs(response.headers.get('retry-after'), now()) ||
              60_000,
          );
          cooldown.set(provider, now() + delay);
          throw new ToolError(
            'retry_later',
            `${provider} rate limited the request`,
            {
              retryAfterSeconds: Math.ceil(delay / 1000),
            },
          );
        }
        throw new ToolError(
          [400, 422].includes(response.status)
            ? 'invalid_arguments'
            : 'unavailable',
          `${provider} request failed (HTTP ${response.status})`,
        );
      }
      const payload = await readResponseJsonCapped(
        response,
        8 * 1024 * 1024,
        requestSignal,
      );
      const rows = provider === 'inaturalist' ? payload?.results : payload;
      if (
        !Array.isArray(rows) ||
        rows.length > (provider === 'inaturalist' ? PAGE_SIZE : 10000) ||
        (provider === 'inaturalist' &&
          (!Number.isSafeInteger(payload.total_results) ||
            payload.total_results < rows.length))
      )
        throw new ToolError(
          'malformed',
          `${provider} returned an invalid observation collection`,
        );
      return {
        fetched_at: new Date(now()).toISOString(),
        records: rows
          .map((row) => project(row, provider, now()))
          .filter(Boolean),
        ...(provider === 'inaturalist'
          ? {
              provider_total: payload.total_results,
              provider_page: Number(url.searchParams.get('page')),
              provider_truncated: payload.total_results > 10000,
              provider_next_page:
                Number(url.searchParams.get('page')) < 50 &&
                payload.total_results >
                  Number(url.searchParams.get('page')) * PAGE_SIZE
                  ? Number(url.searchParams.get('page')) + 1
                  : null,
              provider_page_size: PAGE_SIZE,
            }
          : {}),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ToolError) {
        if (error.code !== 'retry_later')
          cooldown.set(provider, now() + 15_000);
        throw error;
      }
      cooldown.set(provider, now() + 15_000);
      throw new ToolError(
        error instanceof SyntaxError || error?.code === 'RESPONSE_TOO_LARGE'
          ? 'malformed'
          : 'unavailable',
        `${provider} response could not be read`,
      );
    }
  }

  return {
    async read({ operation, parameters, area, signal }) {
      signal?.throwIfAborted();
      if (!['observations', 'marine-mammals'].includes(operation))
        throw new ToolError('invalid_arguments', 'Unknown wildlife operation');
      const inat = operation === 'observations';
      const provider = inat ? 'inaturalist' : 'acartia';
      const days = parameters.days ?? 7;
      const cutoff = now() - days * DAY_MS;
      const url = new URL(
        inat
          ? 'https://api.inaturalist.org/v1/observations'
          : 'https://acartia.io/api/v1/sightings/current',
      );
      if (inat) {
        if (!area || area.west >= area.east)
          throw new ToolError(
            'invalid_arguments',
            'Wildlife observations require area; split antimeridian-crossing boxes into two queries',
          );
        url.search = new URLSearchParams({
          swlng: String(area.west),
          swlat: String(area.south),
          nelng: String(area.east),
          nelat: String(area.north),
          d1: new Date(cutoff).toISOString().slice(0, 10),
          verifiable: 'true',
          captive: 'false',
          order_by: 'observed_on',
          order: 'desc',
          per_page: String(PAGE_SIZE),
          page: String(parameters.page ?? 1),
          ...(parameters.taxon_id
            ? { taxon_id: String(parameters.taxon_id) }
            : {}),
          ...(parameters.taxon_name
            ? { taxon_name: parameters.taxon_name }
            : {}),
          ...(parameters.research_only ? { quality_grade: 'research' } : {}),
        }).toString();
      }
      const key = url.href;
      let payload = await cache.get(key);
      signal?.throwIfAborted();
      if (!payload) {
        const { promise } = coalesceProxyRequest(inFlight, key, async () => {
          const value = await load(url, provider, signal);
          await cache.set(key, value);
          return value;
        });
        payload = signal ? await waitForSignal(promise, signal) : await promise;
      }
      signal?.throwIfAborted();
      return {
        ...payload,
        records: payload.records.filter((row) => {
          const observed = Date.parse(
            row.observed_at ?? `${row.observed_on}T00:00:00Z`,
          );
          return observed >= cutoff && observed <= now() + 600_000;
        }),
        provider,
        attribution: inat
          ? 'iNaturalist contributors; licences per observation. Not a population census.'
          : 'Acartia (CC BY 4.0); reporting provider credited per sighting. Be Whale Wise.',
        coverage: inat
          ? 'Global community observations within the requested area'
          : 'Salish Sea: 45.5-50.5 N, 126-121 W; current seven-day feed',
        limitations:
          'Opportunistic reports, not live animal tracking or proof of absence. iNaturalist paging stops at 10,000 upstream results; narrow the query if provider_truncated. Obscured iNaturalist locations are approximate 0.2-degree cell centres with date only; Acartia locations are rounded to 0.01 degree. Do not infer precise positions.',
      };
    },
  };
}

function text(value, length = 120) {
  return typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
        .trim()
        .slice(0, length)
    : null;
}

function observationTime(value) {
  if (typeof value !== 'string') return null;
  const sql = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value);
  if (
    !sql &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      value,
    )
  )
    return null;
  const [hour, minute, second] = value.slice(11, 19).split(':').map(Number);
  if (!dateOnly(value.slice(0, 10)) || hour > 23 || minute > 59 || second > 59)
    return null;
  const time = Date.parse(sql ? `${value.replace(' ', 'T')}Z` : value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === value
    ? value
    : null;
}

function project(raw, provider, nowMs) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    raw.geoprivacy === 'private' ||
    raw.taxon_geoprivacy === 'private'
  )
    return null;
  const inat = provider === 'inaturalist';
  if (
    inat &&
    (!Number.isSafeInteger(raw.id) ||
      raw.id <= 0 ||
      !['research', 'needs_id'].includes(raw.quality_grade))
  )
    return null;
  const id = inat
    ? String(raw.id)
    : typeof raw.entry_id === 'string'
      ? text(raw.entry_id)
      : Number.isSafeInteger(raw.entry_id)
        ? String(raw.entry_id)
        : null;
  if (!id) return null;
  if (!inat && (!text(raw.type) || !text(raw.data_source_name))) return null;
  let lat = inat ? raw.geojson?.coordinates?.[1] : coordinate(raw.latitude);
  let lon = inat ? raw.geojson?.coordinates?.[0] : coordinate(raw.longitude);
  if (
    ![lat, lon].every(Number.isFinite) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    return null;
  if (!inat && (lat < 45.5 || lat > 50.5 || lon < -126 || lon > -121))
    return null;
  const obscured =
    inat &&
    (raw.obscured === true ||
      raw.geoprivacy === 'obscured' ||
      raw.taxon_geoprivacy === 'obscured');
  const observed = observationTime(inat ? raw.time_observed_at : raw.created);
  if (observed && Date.parse(observed) > nowMs + 600_000) return null;
  const day = inat
    ? (dateOnly(raw.observed_on) ?? observed?.slice(0, 10))
    : observed?.slice(0, 10);
  if (!day) return null;
  if (!inat && !observed) return null;
  if (obscured) {
    lat = Math.min(89.9, Math.floor(lat * 5) / 5 + 0.1);
    lon = Math.min(179.9, Math.floor(lon * 5) / 5 + 0.1);
  }
  const precision = obscured ? 10 : inat ? 1e6 : 100;
  return {
    id: `${provider}:${id}`,
    lat: Math.round(lat * precision) / precision,
    lon: Math.round(lon * precision) / precision,
    obscured,
    position_precision_degrees: obscured ? 0.2 : inat ? null : 0.01,
    observed_at: obscured ? null : observed,
    observed_on: day,
    common_name: text(inat ? raw.taxon?.preferred_common_name : raw.type),
    scientific_name: inat ? text(raw.taxon?.name) : null,
    quality: inat ? raw.quality_grade : null,
    ...(inat
      ? { licence: text(raw.license_code), attribution: text(raw.user?.login) }
      : {
          reporting_provider: text(raw.data_source_name),
          trusted: [true, 1, 'true'].includes(raw.trusted),
          licence: 'CC BY 4.0',
        }),
    url: inat
      ? `https://www.inaturalist.org/observations/${raw.id}`
      : 'https://acartia.io/',
  };
}

function coordinate(value) {
  return typeof value === 'number' ||
    (typeof value === 'string' && value.trim())
    ? Number(value)
    : NaN;
}

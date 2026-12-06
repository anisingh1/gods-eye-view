import { parse } from 'csv-parse/sync';
import { ToolError } from '../../src/tools/catalog.js';
import { distanceKm } from '../../src/tools/area.js';
import { EARTH_RADIUS_KM } from '../../src/geoDistance.js';
import {
  readResponseTextCapped,
  readResponseJsonCapped,
} from '../../src/sources/httpBody.js';
import { waitForSignal } from '../../src/sources/requestDeadline.js';
import { createTransportPublications } from './transportPublications.js';
import { createTransportGtfs } from './transportGtfs.js';
import { createTravelProviders } from './travelProviders.js';

const AIRPORTS_URL =
  'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv';
const RUNWAYS_URL =
  'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/runways.csv';
const normalized = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const number = (value) =>
  value != null && String(value).trim() && Number.isFinite(Number(value))
    ? Number(value)
    : null;
const nameMatch = (a, b) => {
  const left = normalized(a),
    right = normalized(b);
  if (
    left === right ||
    (left.length > 8 && right.includes(left)) ||
    (right.length > 8 && left.includes(right))
  )
    return true;
  const tokens = (name) =>
    name
      .split(' ')
      .filter(
        (word) =>
          word.length > 2 &&
          ![
            'airport',
            'international',
            'domestic',
            'station',
            'railway',
            'terminal',
            'bus',
          ].includes(word),
      );
  const words = tokens(left),
    other = new Set(tokens(right));
  return (
    words.length > 0 &&
    words.filter((word) => other.has(word)).length /
      Math.max(words.length, other.size) >=
      0.6
  );
};
function matchFacility(place, rows, maxDistance, code) {
  const near = rows.filter(
    (row) =>
      Number.isFinite(row.lat) &&
      Number.isFinite(row.lon) &&
      distanceKm(place, row) <= maxDistance,
  );
  const matches = near.filter(
    (row) =>
      (code && row.codes?.includes(code)) || nameMatch(place.name, row.name),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1)
    throw new ToolError(
      'invalid_arguments',
      'Multiple facilities match this location; details were not attached',
    );
  return null;
}

function mappedArea(geometry) {
  if (
    !Array.isArray(geometry) ||
    geometry.length < 4 ||
    geometry.length > 10000
  )
    return null;
  if (
    geometry.some(
      (p) =>
        !Number.isFinite(p.lat) ||
        !Number.isFinite(p.lon) ||
        Math.abs(p.lat) > 90 ||
        Math.abs(p.lon) > 180,
    )
  )
    return null;
  const first = geometry[0],
    last = geometry.at(-1);
  if (first.lat !== last.lat || first.lon !== last.lon) return null;
  const rad = Math.PI / 180;
  let sum = 0;
  for (let i = 1; i < geometry.length; i++) {
    const a = geometry[i - 1],
      b = geometry[i];
    const delta = (((b.lon - a.lon + 540) % 360) - 180) * rad;
    sum += delta * (2 + Math.sin(a.lat * rad) + Math.sin(b.lat * rad));
  }
  return Math.round((Math.abs(sum) * (EARTH_RADIUS_KM * 1000) ** 2) / 2);
}

/** Specialist enrichment of a Google-selected facility, never a POI search fallback. */
export function createTransportDetailsService({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  publications = createTransportPublications({ fetchImpl }),
  gtfs = createTransportGtfs({ fetchImpl, now }),
  travel = createTravelProviders({ fetchImpl, now }),
} = {}) {
  let airportCache = null,
    airportsPending = null;
  async function json(url, signal, init) {
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000);
    const response = await fetchImpl(url, {
      ...init,
      signal: deadline,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ToolError(
        'unavailable',
        `Transport source HTTP ${response.status}`,
      );
    }
    return readResponseJsonCapped(response, 8 * 1024 * 1024, deadline);
  }
  async function airports(signal) {
    if (airportCache && now() - airportCache.time < 86400000)
      return airportCache;
    if (!airportsPending)
      airportsPending = (async () => {
        const download = async (url) => {
          const deadline = AbortSignal.timeout(20000);
          const response = await fetchImpl(url, {
            signal: deadline,
            redirect: 'error',
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new ToolError(
              'unavailable',
              `OurAirports HTTP ${response.status}`,
            );
          }
          const text = await readResponseTextCapped(
            response,
            32 * 1024 * 1024,
            deadline,
          );
          let count = 0;
          const rows = parse(text, {
            columns: true,
            skip_empty_lines: true,
            bom: true,
            max_record_size: 65536,
            on_record(row) {
              if (++count > 150000)
                throw new ToolError(
                  'unavailable',
                  'OurAirports exceeds the safe record limit',
                );
              return row;
            },
          });
          if (!rows.length || rows.length > 150000)
            throw new ToolError(
              'malformed',
              'OurAirports dataset is empty or exceeds its record limit',
            );
          return rows;
        };
        const [rows, runways] = await Promise.all([
          download(AIRPORTS_URL),
          download(RUNWAYS_URL),
        ]);
        if (
          !['ident', 'name', 'latitude_deg', 'longitude_deg'].every((key) =>
            Object.hasOwn(rows[0], key),
          ) ||
          !['airport_ident', 'length_ft', 'width_ft'].every((key) =>
            Object.hasOwn(runways[0], key),
          )
        )
          throw new ToolError(
            'malformed',
            'OurAirports CSV is missing required columns',
          );
        const byAirport = new Map();
        for (const row of runways) {
          if (!byAirport.has(row.airport_ident))
            byAirport.set(row.airport_ident, []);
          byAirport.get(row.airport_ident).push(row);
        }
        const mapped = rows.map((row) => ({
          ...row,
          lat: number(row.latitude_deg),
          lon: number(row.longitude_deg),
          codes: [row.ident, row.icao_code, row.iata_code].filter(Boolean),
        }));
        airportCache = { time: now(), rows: mapped, runways: byAirport };
        return airportCache;
      })().finally(() => {
        airportsPending = null;
      });
    return waitForSignal(airportsPending, signal);
  }
  async function airport(place, signal) {
    const data = await airports(signal);
    const row = matchFacility(place, data.rows, 15);
    if (!row) return { status: 'not_found', url: AIRPORTS_URL };
    const ft = (value) =>
      number(value) == null
        ? null
        : Math.round(number(value) * 0.3048 * 10) / 10;
    return {
      status: 'ok',
      url: AIRPORTS_URL,
      fetched_at: new Date(data.time).toISOString(),
      match_method: 'name_and_coordinates',
      ident: row.ident,
      icao: row.icao_code || null,
      iata: row.iata_code || null,
      local_code: row.local_code || null,
      category: row.type,
      elevation_m: ft(row.elevation_ft),
      scheduled_service:
        row.scheduled_service === 'yes'
          ? true
          : row.scheduled_service === 'no'
            ? false
            : null,
      country: row.iso_country,
      region: row.iso_region,
      official_website: row.home_link || null,
      runways_url: RUNWAYS_URL,
      truncated: (data.runways.get(row.ident) || []).length > 20,
      runways: (data.runways.get(row.ident) || []).slice(0, 20).map((r) => ({
        id: r.id,
        designators: [r.le_ident, r.he_ident].filter(Boolean).join('/'),
        length_m: ft(r.length_ft),
        width_m: ft(r.width_ft),
        surface: r.surface || null,
        lighted: r.lighted === '1' ? true : r.lighted === '0' ? false : null,
        closed: r.closed === '1' ? true : r.closed === '0' ? false : null,
        low_end_displaced_threshold_m: ft(r.le_displaced_threshold_ft),
        high_end_displaced_threshold_m: ft(r.he_displaced_threshold_ft),
      })),
      limitation:
        'Community dataset, not an AIP. Airport category is not measured area. Scheduled service does not establish domestic/international service. Runway surface length is not declared landing distance or jet approval.',
    };
  }
  async function osm(place, kind, code, signal) {
    const filters =
      kind === 'airport'
        ? ['["aeroway"="aerodrome"]']
        : kind === 'railway_station'
          ? ['["railway"="station"]', '["public_transport"="station"]']
          : ['["amenity"="bus_station"]'];
    const radius = kind === 'airport' ? 15000 : 400;
    const query = `[out:json][timeout:12];(${filters.map((filter) => `nwr(around:${radius},${place.lat},${place.lon})${filter};`).join('')});out center tags geom;`;
    const data = await json('https://overpass-api.de/api/interpreter', signal, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }),
    });
    if (!Array.isArray(data.elements))
      throw new ToolError(
        'malformed',
        'OSM enrichment returned no element collection',
      );
    const candidates = data.elements.slice(0, 100).map((e) => ({
      ...e,
      lat: e.lat ?? e.center?.lat,
      lon: e.lon ?? e.center?.lon,
      name: e.tags?.['name:en'] || e.tags?.name,
      codes: [e.tags?.icao, e.tags?.iata].filter(Boolean),
    }));
    const match = matchFacility(place, candidates, radius / 1000, code);
    if (!match)
      return {
        status: 'not_found',
        url: 'https://www.openstreetmap.org/copyright',
      };
    const tags = Object.fromEntries(
      [
        'name',
        'name:en',
        'operator',
        'network',
        'icao',
        'iata',
        'uic_ref',
        'ref',
        'aerodrome:type',
        'international',
        'wheelchair',
        'railway:platforms',
        'toilets',
        'internet_access',
        'website',
        'wikidata',
      ]
        .filter((key) => match.tags?.[key] != null)
        .map((key) => [key, match.tags[key]]),
    );
    return {
      status: 'ok',
      url: `https://www.openstreetmap.org/${match.type}/${match.id}`,
      match_method: 'name_or_identifier_and_coordinates',
      tags,
      mapped_area_m2: mappedArea(match.geometry),
      truncated: data.elements.length > 100,
      limitation:
        'Only the identity-matched facility is enriched. Area is approximate closed mapped site geometry, not surveyed land area. Tags and mapped platform counts may be incomplete or outdated.',
    };
  }
  async function wikidata(qid, place, kind, signal) {
    if (!/^Q[1-9]\d{0,11}$/.test(qid))
      throw new ToolError(
        'malformed',
        'Facility has an invalid Wikidata identifier',
      );
    const result = await json(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=claims%7Clabels&languages=en&format=json`,
      signal,
      {
        headers: {
          'User-Agent':
            'GodsEyeView/1.0 (transport context; https://github.com/anisingh1/gods-eye-view)',
        },
      },
    );
    const entity = result.entities?.[qid];
    const coordinate = entity?.claims?.P625?.find(
      (claim) => claim.rank !== 'deprecated',
    )?.mainsnak?.datavalue?.value;
    if (
      !coordinate ||
      !Number.isFinite(coordinate.latitude) ||
      !Number.isFinite(coordinate.longitude) ||
      Math.abs(coordinate.latitude) > 90 ||
      Math.abs(coordinate.longitude) > 180 ||
      !nameMatch(place.name, entity?.labels?.en?.value) ||
      distanceKm(place, {
        lat: coordinate.latitude,
        lon: coordinate.longitude,
      }) > (kind === 'airport' ? 15 : 0.75)
    )
      return {
        status: 'unverified_identity',
        url: `https://www.wikidata.org/wiki/${qid}`,
      };
    const values = (key) =>
      (entity.claims?.[key] || [])
        .filter((c) => c.rank !== 'deprecated')
        .map((c) => c.mainsnak?.datavalue?.value)
        .filter((v) => typeof v === 'string')
        .slice(0, 8);
    return {
      status: 'ok',
      url: `https://www.wikidata.org/wiki/${qid}`,
      name: entity.labels?.en?.value,
      icao: values('P239'),
      iata: values('P238'),
      uic: values('P722'),
    };
  }
  async function details(
    {
      place_id,
      kind,
      date,
      include_flights = false,
      sources = ['google', 'ourairports', 'cirium', 'gtfs'],
    },
    { signal } = {},
  ) {
    const response = await json(
      `/api/google/place-details?place_id=${encodeURIComponent(place_id)}`,
      signal,
    );
    const place = response.place;
    if (
      response.error ||
      place?.id !== place_id ||
      !place.name ||
      !Number.isFinite(place.lat) ||
      !Number.isFinite(place.lon)
    )
      throw new ToolError(
        'unavailable',
        response.error || 'Google could not verify this facility',
      );
    const types = [place.type, ...(place.types || [])];
    const detected = types.includes('airport')
      ? 'airport'
      : types.includes('bus_station')
        ? 'bus_terminal'
        : types.some((type) =>
              [
                'train_station',
                'subway_station',
                'light_rail_station',
              ].includes(type),
            )
          ? 'railway_station'
          : null;
    kind ??= detected;
    if (
      !kind ||
      (detected && detected !== kind) ||
      (!detected && !(types.includes('transit_station') && kind !== 'airport'))
    )
      throw new ToolError(
        'invalid_arguments',
        'Google did not identify this as the requested transport facility; choose the correct place',
      );
    const results = {
      google: {
        status: 'ok',
        url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}&query_place_id=${encodeURIComponent(place.id)}`,
        place,
      },
    };
    const collect = async (id, operation) => {
      try {
        results[id] = await operation();
      } catch (error) {
        signal?.throwIfAborted();
        results[id] = {
          status:
            error.code === 'invalid_arguments' ? 'ambiguous' : 'unavailable',
          error: error.message,
        };
      }
    };
    await Promise.all([
      (sources.includes('ourairports') || sources.includes('cirium')) &&
      kind === 'airport'
        ? collect('ourairports', () => airport(place, signal))
        : null,
      sources.includes('gtfs') && kind !== 'airport'
        ? collect('gtfs', async () => {
            const data = await gtfs.details(place, kind, signal);
            const matched = data.feeds.filter(
              (feed) => feed.status === 'ok',
            ).length;
            const status = !data.covered
              ? 'not_covered'
              : matched === data.feeds.length
                ? 'ok'
                : matched
                  ? 'partial'
                  : data.feeds.some((feed) => feed.status === 'unavailable')
                    ? 'unavailable'
                    : 'not_matched';
            return { status, ...data };
          })
        : null,
    ]);
    if (sources.includes('cirium') && kind === 'airport')
      await collect('cirium', () =>
        travel.airportActivity(place, results.ourairports, date, signal),
      );
    if (results.cirium?.status === 'ok' && !include_flights)
      results.cirium = {
        ...results.cirium,
        flights: [],
        flights_included: false,
        flights_truncated: results.cirium.scheduled_movements > 0,
      };
    if (sources.includes('osm') || sources.includes('wikidata'))
      await collect('osm', () =>
        osm(place, kind, results.ourairports?.icao, signal),
      );
    if (sources.includes('wikidata') && results.osm?.tags?.wikidata)
      await collect('wikidata', () =>
        wikidata(results.osm.tags.wikidata, place, kind, signal),
      );
    else if (sources.includes('wikidata'))
      results.wikidata = {
        status: 'not_matched',
        reason: 'No identity-matched facility Wikidata link',
      };
    return {
      place,
      kind,
      fetched_at: new Date(now()).toISOString(),
      sources: results,
      unknown: [
        'current_domestic_service',
        'current_international_service',
        'aircraft_jet_approval',
        'surveyed_site_area',
        'passenger_capacity',
        'authoritative_platform_count',
      ],
      official_publications: {
        directory: AIS_DIRECTORY_URL,
        website: results.ourairports?.official_website || place.website || null,
      },
      limitation:
        'Unknown fields must not be inferred from names, map viewports, airport size categories or runway length. Use official publications for designation, declared distances, pavement strength and aircraft restrictions; aircraft acceptance requires operational assessment.',
    };
  }
  return { details, publications, gtfs, travel };
}
const AIS_DIRECTORY_URL = 'https://www.eurocontrol.int/articles/ais-online';

const shared = new Map();
export function sharedTransportDetails(fetchImpl, apiBase) {
  if (!shared.has(apiBase))
    shared.set(apiBase, createTransportDetailsService({ fetchImpl }));
  while (shared.size > 3) shared.delete(shared.keys().next().value);
  return shared.get(apiBase);
}

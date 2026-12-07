import { load } from 'cheerio';
import { ToolError } from '../../src/tools/catalog.js';
import {
  prepareArea,
  pointInPreparedArea,
} from '../../src/data/areaGeometry.js';
import { distanceKm } from '../../src/tools/area.js';
import { createTravelHttp, travelPoint, travelRows } from './travelHttp.js';

export const METEOALARM_COUNTRIES = Object.freeze({
  AD: 'andorra',
  AT: 'austria',
  BE: 'belgium',
  BA: 'bosnia-herzegovina',
  BG: 'bulgaria',
  HR: 'croatia',
  CY: 'cyprus',
  CZ: 'czechia',
  DK: 'denmark',
  EE: 'estonia',
  FI: 'finland',
  FR: 'france',
  DE: 'germany',
  GR: 'greece',
  HU: 'hungary',
  IS: 'iceland',
  IE: 'ireland',
  IL: 'israel',
  IT: 'italy',
  LV: 'latvia',
  LT: 'lithuania',
  LU: 'luxembourg',
  MT: 'malta',
  MD: 'moldova',
  NL: 'netherlands',
  MK: 'republic-of-north-macedonia',
  NO: 'norway',
  PL: 'poland',
  PT: 'portugal',
  RO: 'romania',
  RS: 'serbia',
  SK: 'slovakia',
  SI: 'slovenia',
  ES: 'spain',
  SE: 'sweden',
  CH: 'switzerland',
  UA: 'ukraine',
  GB: 'united-kingdom',
});
const children = (node, name) =>
  node.children().filter((_, child) => child.name?.split(':').at(-1) === name);
const text = (node, name) => children(node, name).first().text().trim();
const descendants = ($, name) =>
  $('*').filter((_, node) => node.name?.split(':').at(-1) === name);
function ring(value) {
  const points = value.trim().split(/\s+/);
  if (points.length < 4 || points.length > 20000)
    throw new ToolError('malformed', 'CAP polygon has an invalid vertex count');
  const coordinates = points.map((pair) => {
    const fields = pair.split(',');
    if (fields.length !== 2)
      throw new ToolError('malformed', 'CAP polygon has invalid coordinates');
    const point = travelPoint({
      lat: Number(fields[0]),
      lon: Number(fields[1]),
    });
    return [point.lon, point.lat];
  });
  if (
    coordinates[0][0] !== coordinates.at(-1)[0] ||
    coordinates[0][1] !== coordinates.at(-1)[1]
  )
    throw new ToolError('malformed', 'CAP polygon is not closed');
  return coordinates;
}
function safeLink(value, provider, country, polygon = false) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ToolError(
      'malformed',
      'Alert feed returned an invalid document URL',
    );
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  )
    throw new ToolError('malformed', 'Alert document URL is not approved');
  if (provider === 'sachet') {
    if (
      url.hostname !== 'sachet.ndma.gov.in' ||
      url.pathname !==
        `/cap_public_website/${polygon ? 'FetchPolygonXMLFile' : 'FetchXMLFile'}` ||
      !/^\d{10,30}$/.test(url.searchParams.get('identifier') || '') ||
      [...url.searchParams].length !== 1
    )
      throw new ToolError('malformed', 'SACHET document URL is not approved');
  } else if (
    url.hostname !== 'feeds.meteoalarm.org' ||
    url.search ||
    !new RegExp(
      `^/api/v1/warnings/feeds-${METEOALARM_COUNTRIES[country]}/[a-f0-9-]{36}$`,
    ).test(url.pathname)
  )
    throw new ToolError('malformed', 'MeteoAlarm document URL is not approved');
  return url.href;
}

export function createTravelAlerts(options = {}) {
  const http = options.http || createTravelHttp(options);
  const now = options.now || Date.now;
  async function cap(url, provider, args, signal) {
    const { data: body } = await http.read(provider, url, {
      signal,
      text: true,
      ttl: 300000,
    });
    const $ = load(body, { xmlMode: true });
    const alert = descendants($, 'alert').first();
    if (!alert.length || !text(alert, 'identifier'))
      throw new ToolError('malformed', 'Official source returned no CAP alert');
    if (text(alert, 'status') !== 'Actual' || text(alert, 'scope') !== 'Public')
      return null;
    const references = text(alert, 'references')
      .split(/\s+/)
      .filter(Boolean)
      .map((item) => item.split(',')[1])
      .filter(Boolean);
    if (text(alert, 'msgType') === 'Cancel')
      return { cancelled: true, references };
    if (!['Alert', 'Update'].includes(text(alert, 'msgType')))
      throw new ToolError('malformed', 'CAP message type is unsupported');
    const infos = children(alert, 'info');
    const info = infos
      .filter((_, node) => /^en\b/i.test(text($(node), 'language')))
      .first();
    const selected = info.length ? info : infos.first();
    const infoPartial =
      infos.filter(
        (_, node) => text($(node), 'language') === text(selected, 'language'),
      ).length > 1;
    const expires = text(selected, 'expires');
    if (!expires || !Number.isFinite(Date.parse(expires)))
      throw new ToolError('malformed', 'CAP alert omitted a valid expiry');
    if (Date.parse(expires) <= now())
      return { expired: true, references, info_partial: infoPartial };
    const infoNodes = (name) =>
      selected
        .find('*')
        .filter((_, node) => node.name?.split(':').at(-1) === name);
    const rings = infoNodes('polygon')
      .toArray()
      .map((node) => ring($(node).text()));
    let spatialError = null;
    if (!rings.length && provider === 'sachet') {
      const parameter = children(selected, 'parameter')
        .filter((_, node) => text($(node), 'valueName') === 'Polygon URL')
        .first();
      if (parameter.length) {
        try {
          const link = safeLink(
            text(parameter, 'value'),
            provider,
            args.country,
            true,
          );
          if (new URL(link).search !== new URL(url).search)
            throw new ToolError(
              'malformed',
              'SACHET polygon identifier mismatched',
            );
          const { data: polygonBody } = await http.read(provider, link, {
            signal,
            text: true,
            ttl: 300000,
          });
          const geometry = load(polygonBody, { xmlMode: true });
          if (
            descendants(geometry, 'identifier').first().text().trim() !==
            text(alert, 'identifier')
          )
            throw new ToolError(
              'malformed',
              'SACHET polygon document identity mismatched',
            );
          rings.push(
            ...descendants(geometry, 'polygon')
              .toArray()
              .map((node) => ring(geometry(node).text())),
          );
          if (!rings.length)
            throw new ToolError(
              'malformed',
              'SACHET polygon document omitted geometry',
            );
        } catch (error) {
          signal?.throwIfAborted();
          spatialError = {
            code: error.code || 'unavailable',
            message: 'Official polygon could not be verified',
          };
        }
      }
    }
    const circles = infoNodes('circle')
      .toArray()
      .map((node) => {
        const parts = $(node).text().trim().split(/\s+/);
        const pair = parts[0]?.split(',');
        const point = travelPoint({
          lat: Number(pair?.[0]),
          lon: Number(pair?.[1]),
        });
        const radius = Number(parts[1]);
        if (parts.length !== 2 || !Number.isFinite(radius) || radius <= 0)
          throw new ToolError('malformed', 'CAP circle is invalid');
        return { ...point, radius };
      });
    const prepared = rings.length
      ? prepareArea(rings.map((coordinates) => [coordinates]))
      : null;
    if (rings.length && !prepared)
      throw new ToolError('malformed', 'CAP polygon geometry is degenerate');
    const matched =
      (prepared && pointInPreparedArea(prepared, args.lat, args.lon)) ||
      circles.some((circle) => distanceKm(circle, args) <= circle.radius);
    if ((prepared || circles.length) && !matched)
      return { outside: true, references, info_partial: infoPartial };
    return {
      id: text(alert, 'identifier'),
      event: text(selected, 'event'),
      headline: text(selected, 'headline'),
      description: text(selected, 'description'),
      instruction: text(selected, 'instruction'),
      language: text(selected, 'language'),
      issuer: text(selected, 'senderName') || text(alert, 'sender'),
      sent: text(alert, 'sent'),
      onset: text(selected, 'onset') || null,
      expires,
      severity: text(selected, 'severity'),
      urgency: text(selected, 'urgency'),
      certainty: text(selected, 'certainty'),
      area: children(selected, 'area')
        .map((_, node) => text($(node), 'areaDesc'))
        .get(),
      area_match: matched ? 'official_geometry' : 'unresolved_country_alert',
      spatial_error: spatialError,
      source_url: url,
      references,
      info_partial: infoPartial,
    };
  }
  async function active(provider, args, { signal } = {}) {
    travelPoint(args);
    if (!/^[A-Z]{2}$/.test(args.country || ''))
      throw new ToolError(
        'invalid_arguments',
        'Provide the actual destination ISO country',
      );
    if (provider === 'auto')
      provider =
        args.country === 'US'
          ? 'nws'
          : args.country === 'IN'
            ? 'sachet'
            : METEOALARM_COUNTRIES[args.country]
              ? 'meteoalarm'
              : null;
    if (
      !provider ||
      (provider === 'nws' && args.country !== 'US') ||
      (provider === 'sachet' && args.country !== 'IN') ||
      (provider === 'meteoalarm' && !METEOALARM_COUNTRIES[args.country])
    )
      throw new ToolError(
        'unavailable',
        'No configured authoritative alert feed covers this country',
      );
    if (provider === 'nws') {
      const { data: payload, fetched_at } = await http.read(
        'NWS',
        `https://api.weather.gov/alerts/active?point=${args.lat},${args.lon}`,
        {
          signal,
          ttl: 300000,
          headers: {
            'User-Agent': 'GodsEyeView-travel-alerts/1.0',
            Accept: 'application/geo+json',
          },
        },
      );
      const features = travelRows(payload.features, 'NWS', 1000);
      return {
        provider,
        country: args.country,
        records: features.slice(0, 20).map(({ properties: p }) => ({
          id: p.id,
          event: p.event,
          headline: p.headline,
          description: p.description,
          instruction: p.instruction,
          severity: p.severity,
          urgency: p.urgency,
          certainty: p.certainty,
          sent: p.sent,
          onset: p.onset,
          expires: p.expires,
          area: p.areaDesc,
          area_match: 'provider_point_filter',
          source_url: 'https://www.weather.gov/',
        })),
        coverage_complete: features.length <= 20,
        retrieved_at: fetched_at,
        attribution: 'US National Weather Service',
        limitation:
          'Active alerts for the provider-filtered US point. Missing alerts never establish safe travel or future conditions.',
      };
    }
    if (!['sachet', 'meteoalarm'].includes(provider))
      throw new ToolError('invalid_arguments', 'Unknown alert provider');
    const input =
      provider === 'sachet'
        ? 'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml'
        : `https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-${METEOALARM_COUNTRIES[args.country]}`;
    const { data: body, fetched_at } = await http.read(provider, input, {
      signal,
      text: true,
      ttl: 300000,
    });
    const $ = load(body, {
      xmlMode: provider !== 'sachet' || !/<html[\s>]/i.test(body),
    });
    const candidates =
      provider === 'sachet'
        ? $('a[href]')
            .toArray()
            .map((node) => $(node).attr('href'))
            .filter((value) => value.includes('/FetchXMLFile?'))
            .concat(
              $('item > link')
                .toArray()
                .map((node) => $(node).text().trim()),
            )
        : descendants($, 'link')
            .toArray()
            .filter((node) => $(node).attr('type') === 'application/cap+xml')
            .map((node) => $(node).attr('href'));
    if (
      !candidates.length &&
      !descendants($, provider === 'sachet' ? 'channel' : 'feed').length
    )
      throw new ToolError(
        'malformed',
        'Official alert feed returned neither documents nor an empty RSS/Atom feed',
      );
    const links = [
      ...new Set(
        candidates.map((value) => safeLink(value, provider, args.country)),
      ),
    ];
    const results = [],
      errors = [];
    for (let index = 0; index < Math.min(links.length, 20); index += 4) {
      await Promise.all(
        links.slice(index, Math.min(index + 4, 20)).map(async (url) => {
          try {
            results.push(await cap(url, provider, args, signal));
          } catch (error) {
            signal?.throwIfAborted();
            errors.push({
              source_url: url,
              code: error.code || 'unavailable',
              message: 'Official alert document unavailable or malformed',
            });
          }
        }),
      );
    }
    if (links.length && !results.length)
      throw new ToolError(
        'unavailable',
        'No official alert documents could be read',
      );
    const superseded = new Set(results.flatMap((row) => row?.references || []));
    const records = results
      .filter((row) => row?.id && !superseded.has(row.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    return {
      provider,
      country: args.country,
      records,
      errors,
      feed_documents: links.length,
      inspected_documents: Math.min(links.length, 20),
      coverage_complete:
        links.length <= 20 &&
        !errors.length &&
        !results.some((row) => row?.info_partial) &&
        records.every(
          (row) => row.area_match === 'official_geometry' && !row.spatial_error,
        ),
      retrieved_at: fetched_at,
      attribution:
        provider === 'sachet'
          ? 'NDMA SACHET and originating Indian alert authorities'
          : 'MeteoAlarm and originating national meteorological services',
      rights: descendants($, 'rights').first().text().trim() || null,
      limitation:
        'At most 20 CAP documents are inspected. Only official polygons/circles prove point matches; unresolved country alerts may be unrelated to the destination. Geographic coverage can be incomplete. Preserve authority attribution, warning wording and redistribution terms. No alerts does not mean safe travel. These are current warnings, not future hazard probabilities.',
    };
  }
  return { active };
}

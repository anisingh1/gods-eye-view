import { parse } from 'csv-parse/sync';
import { unzipSync, strFromU8 } from 'fflate';
import { RAIL_FEED_REGISTRY } from '../../src/data/railFeeds.js';
import { distanceKm } from '../../src/tools/area.js';
import { readResponseBytesCapped } from '../../src/sources/httpBody.js';
import { ToolError } from '../../src/tools/catalog.js';

export function createTransportGtfs({
  fetchImpl,
  feeds = RAIL_FEED_REGISTRY,
  now = () => Date.now(),
}) {
  const cache = new Map();
  const registered = feeds.filter(
    (feed) => feed.defaultEnabled && feed.staticGtfsUrl,
  );
  function list() {
    return registered.map(
      ({
        id,
        name,
        operator,
        region,
        center,
        loadRadiusKm,
        staticGtfsUrl,
        terms,
      }) => ({
        id,
        name,
        operator,
        region,
        center,
        radius_km: loadRadiusKm,
        url: staticGtfsUrl,
        terms,
      }),
    );
  }
  async function load(feed, signal) {
    const old = cache.get(feed.id);
    if (old && now() - old.time < 3600000) return old;
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000);
    const response = await fetchImpl(feed.staticGtfsUrl, {
      signal: deadline,
      redirect: 'error',
      headers: feed.staticHeaders,
    });
    if (!response.ok)
      throw new ToolError(
        'unavailable',
        `${feed.name} static GTFS HTTP ${response.status}`,
      );
    const bytes = await readResponseBytesCapped(
      response,
      32 * 1024 * 1024,
      deadline,
    );
    const names = new Set([
      'stops.txt',
      'agency.txt',
      'routes.txt',
      'trips.txt',
      'stop_times.txt',
      ...(feed.staticGtfsEntry ? [feed.staticGtfsEntry] : []),
    ]);
    const unpack = (data) => {
      let total = 0;
      return unzipSync(data, {
        filter(file) {
          if (!names.has(file.name)) return false;
          total += file.originalSize;
          if (file.originalSize > 32 * 1024 * 1024 || total > 96 * 1024 * 1024)
            throw new ToolError(
              'unavailable',
              `${feed.name} GTFS exceeds the safe extraction limit`,
            );
          return true;
        },
      });
    };
    let files = unpack(bytes);
    if (feed.staticGtfsEntry) {
      if (!files[feed.staticGtfsEntry])
        throw new ToolError(
          'malformed',
          'Registered nested GTFS entry is missing',
        );
      files = unpack(files[feed.staticGtfsEntry]);
    }
    if (
      ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'].some(
        (name) => !files[name],
      )
    )
      throw new ToolError(
        'malformed',
        'GTFS is missing required station or timetable files; missing routes are not an empty service',
      );
    const csv = (name) => (files[name] ? strFromU8(files[name]) : null);
    const read = (name) => {
      let count = 0;
      return parse(csv(name) || '', {
        columns: true,
        skip_empty_lines: true,
        bom: true,
        max_record_size: 65536,
        on_record(row) {
          if (++count > 200000)
            throw new ToolError(
              'unavailable',
              'GTFS collection exceeds the safe record limit',
            );
          return row;
        },
      });
    };
    const stops = read('stops.txt');
    if (stops.length > 200000)
      throw new ToolError(
        'unavailable',
        'GTFS station collection exceeds the safe record limit',
      );
    const value = {
      time: now(),
      stops,
      agencies: read('agency.txt'),
      routes: read('routes.txt'),
      trips: csv('trips.txt'),
      times: csv('stop_times.txt'),
    };
    cache.set(feed.id, value);
    while (cache.size > 4) cache.delete(cache.keys().next().value);
    return value;
  }
  async function details(place, kind, signal) {
    const candidates = registered
      .filter(
        (feed) =>
          feed.center && distanceKm(place, feed.center) <= feed.loadRadiusKm,
      )
      .sort((a, b) => distanceKm(place, a.center) - distanceKm(place, b.center))
      .slice(0, 2);
    if (!candidates.length) return { covered: false, feeds: [] };
    const results = await Promise.all(
      candidates.map(async (feed) => {
        try {
          const data = await load(feed, signal);
          const normalize = (name) =>
            String(name || '')
              .normalize('NFKC')
              .toLowerCase()
              .replace(/\b(station|terminal|railway|bus)\b/g, '')
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim();
          const name = normalize(place.name);
          const stations = data.stops.filter((row) => {
            if (!row.stop_lat?.trim() || !row.stop_lon?.trim()) return false;
            const distance = distanceKm(place, {
              lat: Number(row.stop_lat),
              lon: Number(row.stop_lon),
            });
            const stop = normalize(row.stop_name);
            return (
              distance <= 0.5 &&
              name.length > 2 &&
              stop.length > 2 &&
              (stop === name || stop.includes(name) || name.includes(stop))
            );
          });
          if (!stations.length)
            return {
              id: feed.id,
              url: feed.staticGtfsUrl,
              status: 'not_found',
            };
          const parents = new Set(
            stations.flatMap((row) =>
              [row.stop_id, row.parent_station].filter(Boolean),
            ),
          );
          const related = data.stops.filter(
            (row) =>
              parents.has(row.stop_id) || parents.has(row.parent_station),
          );
          const stopIds = new Set(related.map((row) => row.stop_id));
          const tripIds = new Set(),
            routeIds = new Set();
          const scan = (text, onRow) => {
            if (!text) return;
            let count = 0;
            parse(text, {
              columns: true,
              skip_empty_lines: true,
              bom: true,
              max_record_size: 65536,
              on_record(row) {
                if (++count > 1500000)
                  throw new ToolError(
                    'unavailable',
                    'GTFS timetable exceeds the safe record limit',
                  );
                onRow(row);
                return null;
              },
            });
          };
          scan(data.times, (row) => {
            if (stopIds.has(row.stop_id)) tripIds.add(row.trip_id);
          });
          scan(data.trips, (row) => {
            if (tripIds.has(row.trip_id)) routeIds.add(row.route_id);
          });
          const rail = (type) =>
            [0, 1, 2, 5, 6, 7, 12].includes(type) ||
            (type >= 100 && type < 300) ||
            (type >= 900 && type < 1000);
          const routes = data.routes.filter(
            (row) =>
              routeIds.has(row.route_id) &&
              (kind === 'railway_station'
                ? rail(Number(row.route_type))
                : !rail(Number(row.route_type))),
          );
          return {
            id: feed.id,
            name: feed.name,
            url: feed.staticGtfsUrl,
            status: 'ok',
            fetched_at: new Date(data.time).toISOString(),
            stations: related.slice(0, 20).map((row) => ({
              id: row.stop_id,
              name: row.stop_name,
              code: row.stop_code || null,
              platform: row.platform_code || null,
              parent: row.parent_station || null,
              wheelchair:
                row.wheelchair_boarding === '1'
                  ? 'accessible'
                  : row.wheelchair_boarding === '2'
                    ? 'not_accessible'
                    : 'unknown',
            })),
            routes: routes.slice(0, 20).map((row) => ({
              id: row.route_id,
              name: row.route_long_name || row.route_short_name,
              type: row.route_type,
            })),
            operators: data.agencies
              .map((row) => row.agency_name)
              .filter(Boolean)
              .slice(0, 10),
            truncated: related.length > 20 || routes.length > 20,
            limitation:
              'Published static service, not live departures or passenger capacity. Stops are name-and-coordinate matches; platform identifiers do not establish the total physical platform count.',
          };
        } catch (error) {
          signal?.throwIfAborted();
          return {
            id: feed.id,
            url: feed.staticGtfsUrl,
            status: 'unavailable',
            error: error.message,
          };
        }
      }),
    );
    return { covered: true, feeds: results };
  }
  return { list, details };
}

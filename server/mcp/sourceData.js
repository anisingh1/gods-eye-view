import { ToolError } from '../../src/tools/catalog.js';
import { SOURCE_READS } from '../../src/tools/sourceCatalog.js';
import {
  readResponseJsonCapped,
  readResponseBytesCapped,
} from '../../src/sources/httpBody.js';
import { OSM_OVERLAYS } from '../../src/sources/mapOverlays.js';
import { createPanoramaxSource } from '../../src/layers/streetLevel/providers/panoramax/source.js';
import { createKartaViewSource } from '../../src/layers/streetLevel/providers/kartaview/source.js';
import { createMapillarySource } from '../../src/layers/streetLevel/providers/mapillary/source.js';
import { createLocalAirQualityFieldSource } from '../../src/layers/airQuality/fieldSource.js';
import { FIELD_IDS, sampleField } from '../../src/layers/airQuality/field.js';
import { toBase64 } from '../../src/tools/results.js';
import { areaContains } from '../../src/tools/area.js';
import { MAP_STACKS } from '../../src/maps/catalog.js';
import { createWeatherSource } from '../../src/layers/weather/source.js';
import { sharedWildlifeSource } from './wildlife.js';

const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_RESULT_BYTES = 128 * 1024;
const RECORD_LISTS = new Set([
  '',
  '.entries',
  '.rows',
  '.records',
  '.features',
  '.stations',
  '.readings',
  '.feeds',
  '.products',
  '.items',
  '.vehicles',
  '.hotspots',
]);

/** Reuse the same proxy routes, provider caches and portable street sources as the map. */
export function createSourceDataService({
  fetchImpl,
  environment = process.env,
  wildlife = sharedWildlifeSource(fetchImpl),
  transport,
  travelPlanning,
}) {
  const field = createLocalAirQualityFieldSource({ fetchImpl });
  const panorama = createPanoramaxSource({ fetchImpl });
  const karta = createKartaViewSource({ fetchImpl });
  const weather = createWeatherSource({ fetchImpl });
  async function json(url, signal) {
    const response = await fetchImpl(url, { signal, redirect: 'error' });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new ToolError(
        response.status === 429
          ? 'retry_later'
          : [400, 413, 422].includes(response.status)
            ? 'invalid_arguments'
            : 'unavailable',
        `Source request failed (HTTP ${response.status})`,
      );
    }
    let payload;
    try {
      payload = await readResponseJsonCapped(
        response,
        MAX_SOURCE_BYTES,
        signal,
      );
    } catch (error) {
      if (error?.code === 'RESPONSE_TOO_LARGE')
        throw new ToolError(
          'invalid_arguments',
          'The source response is too large; request a smaller area using provider parameters',
        );
      throw error;
    }
    if (payload?.unavailable || payload?.error)
      throw new ToolError(
        'unavailable',
        'This source is unavailable or not configured on this server',
      );
    return payload;
  }
  return {
    async read({
      source,
      operation,
      parameters,
      limit,
      offset = 0,
      area,
      signal,
    }) {
      signal?.throwIfAborted();
      let payload;
      if (source === 'travel-flights' || source === 'travel-ground') {
        if (!transport?.travel)
          throw new ToolError(
            'unavailable',
            'Travel providers are not configured on this server',
          );
        payload =
          source === 'travel-flights'
            ? await transport.travel.flightOffers(parameters, { signal })
            : await transport.travel.groundJourneys(parameters, { signal });
      } else if (source.startsWith('travel-')) {
        if (!travelPlanning)
          throw new ToolError(
            'unavailable',
            'Travel planning is not configured on this server',
          );
        payload = await travelPlanning.read(source, operation, parameters, {
          signal,
        });
      } else if (source.startsWith('transport-')) {
        if (!transport)
          throw new ToolError(
            'unavailable',
            'Transport enrichment is not configured on this server',
          );
        if (source === 'transport-details')
          payload = await transport.details(parameters, { signal });
        else if (source === 'transport-gtfs')
          payload = { feeds: transport.gtfs.list() };
        else if (operation === 'document')
          payload = await transport.publications.read(parameters, { signal });
        else {
          const rows = await transport.publications.directory(signal);
          payload = {
            records: parameters.country
              ? rows.filter((row) =>
                  row.country
                    .toLowerCase()
                    .includes(parameters.country.toLowerCase()),
                )
              : rows,
            source_url: 'https://www.eurocontrol.int/articles/ais-online',
            limitation:
              'Official provider directory, not a guarantee of publicly retrievable publications. Some providers require login, subscriptions, JavaScript or OCR.',
          };
        }
      } else if (source === 'wildlife-sightings') {
        payload = await wildlife.read({ operation, parameters, area, signal });
      } else if (source === 'basemaps') {
        payload = MAP_STACKS.map((entry) => ({
          ...entry,
          capability:
            'Rendered imagery, not queryable feature records. Use places/map-feature tools for geographic facts.',
        }));
      } else if (source === 'weather' && operation === 'image') {
        const { product, time } = parameters;
        const snapshot = await weather.getSnapshot({ product, signal });
        if (snapshot.unavailable)
          throw new ToolError(
            'unavailable',
            'This weather source is unavailable',
          );
        if (!snapshot.times.includes(time))
          throw new ToolError(
            'invalid_arguments',
            'Time is not an advertised observation; read history first',
          );
        const image = await weather.getImage({
          product,
          time,
          size: { width: 1024, height: 512 },
          signal,
        });
        if (
          !['image/png', 'image/jpeg'].includes(image.contentType) ||
          image.bytes.byteLength > 4 * 1024 * 1024
        )
          throw new ToolError(
            'malformed',
            'Weather source returned an invalid or oversized image',
          );
        return {
          summary: `${product} observation at ${time}.`,
          data: {
            source,
            product,
            time,
            bounds: snapshot.bounds,
            attribution: snapshot.attribution,
          },
          images: [
            { mimeType: image.contentType, data: toBase64(image.bytes) },
          ],
        };
      } else if (source === 'street-level') {
        const { provider, lat, lon } = parameters;
        if (provider === 'panoramax')
          payload = await panorama.nearestItems({ lat, lon }, { signal });
        else if (provider === 'kartaview')
          payload = await karta.nearestPhotos({ lat, lon }, { signal });
        else if (provider === 'mapillary') {
          if (!environment.MAPILLARY_CLIENT_TOKEN)
            throw new ToolError('unavailable', 'Mapillary is not configured');
          payload = await createMapillarySource({
            fetchImpl,
            token: environment.MAPILLARY_CLIENT_TOKEN,
          }).nearestImages({ lat, lon }, { signal });
        } else {
          const key = environment.GOOGLE_MAPS_SERVER_API_KEY;
          if (!key)
            throw new ToolError(
              'unavailable',
              'Google Street View needs a server API key',
            );
          const url = new URL(
            'https://maps.googleapis.com/maps/api/streetview/metadata',
          );
          url.search = new URLSearchParams({
            location: `${lat},${lon}`,
            key,
          }).toString();
          payload = await json(url, signal);
          if (payload.status !== 'OK')
            throw new ToolError(
              'unavailable',
              `Street View metadata status: ${payload.status}`,
            );
        }
      } else if (source === 'air-quality-field' && operation === 'sample') {
        const manifest = await field.getManifest({ signal });
        if (!manifest.global.steps.includes(parameters.step))
          throw new ToolError(
            'invalid_arguments',
            'The forecast step is not in this run; read the manifest first',
          );
        const grids = await field.getStep(parameters.step, {
          signal,
          run: manifest.run,
        });
        payload = {
          source: manifest.source,
          run: manifest.run,
          step: parameters.step,
          lat: parameters.lat,
          lon: parameters.lon,
          values: Object.fromEntries(
            FIELD_IDS.map((id) => [
              id,
              sampleField(manifest, grids, id, parameters.lon, parameters.lat),
            ]),
          ),
          units:
            'Concentrations in ug/m3, CO in mg/m3, AQI as an index; null means missing.',
        };
      } else if (source === 'map-overlays') {
        if (operation === 'catalog') payload = OSM_OVERLAYS;
        else {
          const { id, z, x, y } = parameters;
          if (x >= 2 ** z || y >= 2 ** z)
            throw new ToolError(
              'invalid_arguments',
              'Tile coordinates exceed this zoom level',
            );
          const overlay = OSM_OVERLAYS.find((entry) => entry.id === id);
          const url = overlay.urlTemplate
            .replace('{z}', z)
            .replace('{x}', x)
            .replace('{y}', y);
          const response = await fetchImpl(url, { signal, redirect: 'error' });
          if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            throw new ToolError(
              'unavailable',
              `Overlay tile HTTP ${response.status}`,
            );
          }
          const bytes = await readResponseBytesCapped(
            response,
            2 * 1024 * 1024,
            signal,
          );
          const mimeType = response.headers.get('content-type')?.split(';')[0];
          if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType))
            throw new ToolError('malformed', 'The overlay returned no image');
          return {
            summary: `${overlay.name} tile ${z}/${x}/${y}.`,
            data: { source, tile: { z, x, y }, attribution: overlay.credit },
            images: [{ mimeType, data: toBase64(bytes) }],
          };
        }
      } else {
        let route = SOURCE_READS[source][operation].path;
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(parameters)) {
          const token = `{${key}}`;
          if (route.includes(token))
            route = route.replace(token, encodeURIComponent(value));
          else query.set(key, String(value));
        }
        payload = await json(
          `${route}${query.size ? `?${query}` : ''}`,
          signal,
        );
      }
      signal?.throwIfAborted();
      const truncated = [];
      const spatiallyFilteredPaths = [];
      const unfilteredPaths = [];
      const bound = (value, path = '') => {
        if (Array.isArray(value)) {
          if (/\.(?:coordinates|bbox|bounds|center|position)$/.test(path))
            return value;
          const records = RECORD_LISTS.has(path);
          if (records && area) {
            const point = (row) => {
              const coordinates =
                row.geometry?.type === 'Point'
                  ? row.geometry.coordinates
                  : null;
              return {
                lat: row.lat ?? row.latitude ?? coordinates?.[1],
                lon: row.lon ?? row.lng ?? row.longitude ?? coordinates?.[0],
              };
            };
            if (
              value.length &&
              value.every(
                (row) =>
                  row &&
                  Number.isFinite(point(row).lat) &&
                  Number.isFinite(point(row).lon),
              )
            ) {
              spatiallyFilteredPaths.push(path);
              value = value.filter((row) => {
                const { lat, lon } = point(row);
                return areaContains(area, { lon, lat });
              });
            } else unfilteredPaths.push(path);
          }
          const start = records ? offset : 0;
          if (value.length > limit || start > 0)
            truncated.push({
              path,
              total: value.length,
              offset: start,
              returned: Math.max(0, Math.min(limit, value.length - start)),
              next_offset: start + limit < value.length ? start + limit : null,
            });
          return value
            .slice(start, start + limit)
            .map((child, index) => bound(child, `${path}[${start + index}]`));
        }
        if (value && typeof value === 'object')
          return Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => !/^(?:access_token|api_key|key)$/i.test(key))
              .map(([key, child]) => [
                key,
                key === 'geometry' && child?.type !== 'Point'
                  ? {
                      type: child?.type,
                      omitted: 'Use the source map for full geometry',
                    }
                  : bound(child, `${path}.${key}`),
              ]),
          );
        return value;
      };
      const data = {
        source,
        operation,
        retrieved_at: new Date().toISOString(),
        payload: bound(payload),
        truncated: truncated.length > 0,
        truncated_paths: truncated,
        ...(area
          ? {
              area,
              spatially_filtered:
                spatiallyFilteredPaths.length > 0 &&
                unfilteredPaths.length === 0,
              spatially_filtered_paths: spatiallyFilteredPaths,
              spatial_filter_unavailable_paths: unfilteredPaths,
            }
          : {}),
      };
      if (Buffer.byteLength(JSON.stringify(data)) > MAX_RESULT_BYTES)
        throw new ToolError(
          'invalid_arguments',
          'Result exceeds the response budget; use a smaller source query or limit',
        );
      return {
        summary: `${source}: ${operation}${truncated.length ? ' (partial result; inspect truncated_paths)' : ''}${area && !data.spatially_filtered ? ' (area filter could not be applied to all collections; inspect spatial_filter_unavailable_paths)' : ''}.`,
        data,
      };
    },
  };
}

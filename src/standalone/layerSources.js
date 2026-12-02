import { createDirectionsSource } from '../layers/directions/source.js';
import { createRecentImagerySource } from '../layers/recentImagery/source.js';
import { createOpenFreeMapSource } from '../sources/openFreeMap.js';
import { createRadioSource } from '../layers/radio/source.js';
import { createTransitSource } from '../layers/transit/source.js';
import { createRailSource } from '../layers/rail/source.js';
import { createTrafficSource } from '../layers/traffic/source.js';
import { createInstallationSource } from '../layers/installations/source.js';
import { createWeatherSource } from '../layers/weather/source.js';
import { createCycloneSource } from '../layers/cyclones/source.js';
import { createWindSource } from '../layers/wind/source.js';
import { createFirmsSource } from '../layers/firms/source.js';
import { createGhostMapsSource } from '../layers/ghostMaps/source.js';
import { createNewsSource } from '../layers/news/source.js';
import { createShipwrecksSource } from '../layers/shipwrecks/source.js';
import { createMapillarySource } from '../layers/streetLevel/providers/mapillary/source.js';
import { createReferenceSources } from '../sources/reference.js';
import { createLocalAirQualityFieldSource } from '../layers/airQuality/fieldSource.js';
export { createReferenceSources as createStandaloneReferenceSources } from '../sources/reference.js';

/** Select standalone providers without starting their acquisition. */
export function createStandaloneLayerSources(
  overrides = {},
  { createMapTiles = createOpenFreeMapSource } = {},
) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
    throw new TypeError('Source overrides must be an object');
  const trafficTiles = createMapTiles({
    selectDecoded: ({ roads }) => ({ roads }),
  });
  const installationTiles = createMapTiles({
    selectDecoded: ({ military }) => ({ military }),
  });
  const defaults = {
    ...createReferenceSources(),
    directions: createDirectionsSource(),
    'recent-imagery': createRecentImagerySource(),
    radio: createRadioSource(),
    traffic: createTrafficSource({ mapTiles: trafficTiles }),
    transit: createTransitSource(),
    rail: createRailSource(),
    installations: createInstallationSource({ mapTiles: installationTiles }),
    firms: createFirmsSource(),
    's2-ghostmaps': createGhostMapsSource(),
    // Same-origin /api/news: the local server proxies GEV_NEWS_ORIGIN and,
    // without it, answers "not configured", which the layer shows as
    // unavailable without retrying.
    news: createNewsSource(),
    shipwrecks: createShipwrecksSource(),
    wind: createWindSource(),
    weather: createWeatherSource(),
    cyclones: createCycloneSource(),
    mapillary: createMapillarySource({
      token: import.meta.env?.MAPILLARY_CLIENT_TOKEN || '',
    }),
    // Same-origin /api/air-quality/field: a local folder of baked model
    // grids when the server is given one (AIR_QUALITY_FIELD_DIR); without
    // it the server answers "not configured" and the layer shows stations
    // only, asking once.
    'air-quality-field': createLocalAirQualityFieldSource(),
  };
  for (const name of Object.keys(overrides)) {
    if (!Object.hasOwn(defaults, name))
      throw new TypeError(`Unknown source: ${name}`);
  }
  return { ...defaults, ...overrides };
}

const text = { type: 'string', minLength: 1, maxLength: 160 };
const id = { ...text, pattern: '^[a-zA-Z0-9_-]+$' };
const lat = { type: 'number', minimum: -90, maximum: 90 };
const lon = { type: 'number', minimum: -180, maximum: 180 };
const bbox = { ...text, description: 'west,south,east,north in degrees' };
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const operation = (path, properties = {}, required = []) => ({
  path,
  parameters: {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  },
});

/** Fixed, read-only acquisition routes, never caller-supplied URLs. */
export const SOURCE_READS = Object.freeze({
  'air-quality': {
    snapshot: operation(
      '/api/air-quality/openaq',
      {
        view: bbox,
        parameter: {
          type: 'string',
          enum: ['PM2.5', 'PM10', 'O3', 'NO2', 'SO2', 'CO'],
        },
        mode: { type: 'string', enum: ['aqi'] },
        at: integer(0, 8640000000000000),
      },
      ['view'],
    ),
  },
  'air-quality-field': {
    manifest: operation('/api/air-quality/field/manifest'),
    sample: operation(null, { lat, lon, step: integer(0, 1000) }, [
      'lat',
      'lon',
      'step',
    ]),
  },
  'gnss-integrity': {
    snapshot: operation('/api/gnss-integrity', { lat, lon }, ['lat', 'lon']),
  },
  'wildlife-sightings': {
    observations: operation(null, {
      days: {
        ...integer(1, 30),
        description:
          'Rolling observation window; defaults to 7 days. Requires the top-level area argument.',
      },
      taxon_id: integer(1, 2147483647),
      taxon_name: {
        ...text,
        description:
          'Scientific or common taxon name, e.g. Orcinus orca or birds.',
      },
      research_only: { type: 'boolean' },
      page: {
        ...integer(1, 50),
        description:
          'Upstream page of 200 observations. Use offset to page within it; inspect provider_next_page.',
      },
    }),
    'marine-mammals': operation(null, {
      days: {
        ...integer(1, 7),
        description:
          'Rolling observation window; defaults to 7 days. Acartia Salish Sea coverage only.',
      },
    }),
  },
  's2-ghostmaps': {
    catalog: operation('/api/ghostmaps/catalog'),
  },
  shipwrecks: { snapshot: operation('/api/shipwrecks') },
  'drone-airspace': { snapshot: operation('/api/drone-airspace') },
  news: {
    hotspots: operation('/api/news/hotspots', { hours: integer(1, 24) }),
    feed: operation('/api/news/feed', {
      hotspot: id,
      before: text,
      since: text,
      limit: integer(1, 200),
      category: text,
      relevance: text,
      at: text,
      geo: { type: 'string', enum: ['1'] },
      today: { type: 'string', enum: ['1'] },
      events: { type: 'string', enum: ['1'] },
    }),
    outline: operation(
      '/api/news/outline',
      { hotspot: id, v: { type: 'string', enum: ['4'] } },
      ['hotspot', 'v'],
    ),
  },
  rail: {
    feeds: operation('/api/rail/feeds'),
    trains: operation('/api/rail/trains/{feed}', { feed: id }, ['feed']),
    paths: operation('/api/rail/paths/{feed}', { feed: id }, ['feed']),
    schedule: operation('/api/rail/schedule/{feed}', { feed: id }, ['feed']),
    updates: operation('/api/rail/updates/{feed}', { feed: id }, ['feed']),
  },
  weather: {
    history: operation(
      '/api/weather/manifest',
      {
        product: {
          type: 'string',
          enum: [
            'radar',
            'clouds',
            'clouds-regional',
            'clouds-eumetsat',
            'lightning',
          ],
        },
      },
      ['product'],
    ),
    image: operation(
      null,
      {
        product: {
          type: 'string',
          enum: [
            'radar',
            'clouds',
            'clouds-regional',
            'clouds-eumetsat',
            'lightning',
          ],
        },
        time: { type: 'string', minLength: 24, maxLength: 24 },
      },
      ['product', 'time'],
    ),
  },
  'street-level': {
    nearest: operation(
      null,
      {
        provider: {
          type: 'string',
          enum: ['mapillary', 'panoramax', 'kartaview', 'google'],
        },
        lat,
        lon,
      },
      ['provider', 'lat', 'lon'],
    ),
  },
  library: {
    catalog: operation('/api/library/catalog'),
    data: operation('/api/library/data/{id}', { id, bbox }, ['id', 'bbox']),
    index: operation('/api/library/index/{id}', { id }, ['id']),
  },
  basemaps: { catalog: operation(null) },
  'map-overlays': {
    catalog: operation(null),
    tile: operation(
      null,
      {
        id: { type: 'string', enum: ['sea-marks', 'ski-pistes'] },
        z: integer(0, 18),
        x: integer(0, 262143),
        y: integer(0, 262143),
      },
      ['id', 'z', 'x', 'y'],
    ),
  },
});

/** Source coverage is independent of whether the corresponding layer is enabled. */
export const DATA_SOURCE_CATALOG = Object.freeze(
  [
    ['directions', ['directions'], ['plan_route']],
    ['recent-imagery', ['recent-imagery'], ['get_recent_imagery']],
    ['radio', ['radio'], ['find_radio_stations']],
    ['traffic', ['traffic'], ['get_traffic_flow']],
    [
      'installations',
      ['military-installations'],
      ['find_military_installations'],
    ],
    ['firms', ['local-firms'], ['get_active_fires']],
    ['wind', ['wind'], ['get_wind']],
    [
      'weather',
      ['weather-radar', 'weather-satellite', 'weather-lightning'],
      ['get_weather_map', 'read_data_source'],
    ],
    ['cyclones', ['weather-cyclones'], ['get_cyclones']],
    ['earthquakes', ['earthquakes'], ['get_earthquakes']],
    ['fire-perimeters', ['fire-perimeters'], ['get_fire_perimeters']],
    ['air-quality', ['air-quality'], ['read_data_source']],
    ['air-quality-field', [], ['read_data_source']],
    ['wildlife-sightings', [], ['read_data_source']],
    ['gnss-integrity', ['gnss-integrity'], ['read_data_source']],
    ['s2-ghostmaps', ['s2-ghostmaps'], ['read_data_source']],
    ['shipwrecks', ['shipwrecks'], ['read_data_source']],
    ['drone-airspace', ['drone-airspace'], ['read_data_source']],
    ['news', ['news'], ['read_data_source']],
    ['cables', ['telegeography-submarine-cables'], ['find_submarine_cables']],
    ['transit', ['transit'], ['get_transit_vehicles']],
    ['rail', ['rail'], ['read_data_source']],
    ['street-level', ['street-level'], ['read_data_source']],
    [
      'infrastructure',
      ['local-datacenters', 'local-dams'],
      ['find_infrastructure'],
    ],
    [
      'events',
      ['bhote-koshi-2026', 'bhote-koshi-locator'],
      ['get_bhote_koshi_flood'],
    ],
    [
      'places',
      ['osm-places'],
      ['search_places', 'places_nearby', 'get_map_features'],
    ],
    ['map-overlays', ['sea-marks', 'ski-pistes'], ['read_data_source']],
    ['library', [], ['read_data_source']],
    ['basemaps', [], ['read_data_source']],
    ['weather-conditions', [], ['get_weather']],
    ['regional', [], ['get_regional_brief']],
    ['terrain', [], ['get_terrain_height']],
  ].map(([id, layers, tools]) => Object.freeze({ id, layers, tools })),
);

import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCatalog, coreTools, defineTool } from '../index.js';

const conditions = {
  observedAt: '2026-10-01T19:15:00.000Z',
  temperatureC: 26.3,
  apparentTemperatureC: 32,
  precipitationMm: 0,
  cloudCoverPct: 100,
  windKph: 5.4,
  windDirectionDeg: 318,
  visibilityM: 15400,
  weatherCode: 3,
};
const weather = {
  calls: [],
  async getConditions(latitude, longitude) {
    this.calls.push([latitude, longitude]);
    return { status: 'ready', weather: conditions };
  },
};
const places = {
  resolve: async (name) =>
    name === 'Austin'
      ? {
          name: 'Austin, Texas',
          bounds: { west: -97.94, south: 30.1, east: -97.56, north: 30.52 },
        }
      : null,
};
const catalogWith = (services) =>
  composeCatalog({ tools: coreTools, services });

test('weather describes current conditions at a point or place', async () => {
  const catalog = catalogWith({ weather, places });
  const result = await catalog.call('get_weather', {
    location: { place: 'Austin' },
  });
  assert.equal(
    result.summary,
    'Weather at Austin, Texas: overcast, 26°C, wind 5 km/h.',
  );
  assert.deepEqual(result.data.weather, {
    observed_at: '2026-10-01T19:15:00.000Z',
    conditions: 'overcast',
    weather_code: 3,
    temperature_c: 26.3,
    feels_like_c: 32,
    precipitation_mm: 0,
    cloud_cover_pct: 100,
    wind_kph: 5.4,
    wind_direction_deg: 318,
    visibility_m: 15400,
  });
  const [latitude, longitude] = weather.calls.at(-1);
  assert.ok(Math.abs(latitude - 30.31) < 1e-9 && longitude === -97.75);
});

test('the regional brief returns place, weather and at most ten headlines', async () => {
  const regional = {
    async getBrief() {
      return {
        place: {
          label: 'Edwards Plateau',
          locality: null,
          region: 'Edwards Plateau',
          country: null,
          kind: 'natural',
        },
        weather: conditions,
        newsSource: 'Google News RSS',
        articles: Array.from({ length: 12 }, (_, index) => ({
          title: `Story ${index}`,
          url: `https://news.example/${index}`,
          domain: 'news.example',
          publishedAt: '2026-10-01T00:00:00Z',
        })),
      };
    },
  };
  const result = await catalogWith({ regional }).call('get_regional_brief', {
    location: { lat: 30.27, lon: -97.74 },
  });
  assert.equal(
    result.summary,
    'Edwards Plateau: overcast, 26°C, wind 5 km/h; 10 recent headlines.',
  );
  assert.equal(result.data.articles.length, 10);
  assert.deepEqual(result.data.articles[0], {
    title: 'Story 0',
    url: 'https://news.example/0',
    source: 'news.example',
    published_at: '2026-10-01T00:00:00Z',
  });
});

const storm = (id, name, latitude, longitude, windKt) => ({
  id,
  name,
  classification: 'Hurricane',
  basin: 'Atlantic',
  position: { latitude, longitude },
  positionAt: '2026-10-01T18:00:00.000Z',
  advisoryNumber: '12',
  issuedAt: '2026-10-01T15:00:00.000Z',
  windKt,
  pressureHpa: 980,
  movement: { towardDeg: 300, speedKt: 10 },
  advisoryUrl: 'https://www.nhc.noaa.gov/text/X.shtml',
});

test('cyclones are listed strongest first and can be limited to an area', async () => {
  const cyclones = {
    async getSnapshot() {
      return {
        source: 'NOAA NHC / CPHC',
        coverage: 'Atlantic and eastern/central North Pacific',
        stale: false,
        unavailable: false,
        storms: [
          storm('a', 'Alpha', 25, -70, 65),
          storm('b', 'Beta', 15, -110, 120),
        ],
      };
    },
  };
  const all = await catalogWith({ cyclones }).call('get_cyclones', {});
  assert.equal(
    all.summary,
    '2 active tropical cyclones; strongest Beta at 120 kt.',
  );
  assert.deepEqual(
    all.data.storms.map((row) => row.id),
    ['b', 'a'],
  );
  const atlantic = await catalogWith({ cyclones }).call('get_cyclones', {
    area: { bbox: [-100, 0, -10, 50] },
  });
  assert.equal(
    atlantic.summary,
    '1 active tropical cyclone in the requested box; strongest Alpha at 65 kt.',
  );
  const down = { getSnapshot: async () => ({ unavailable: true, storms: [] }) };
  await assert.rejects(
    catalogWith({ cyclones: down }).call('get_cyclones', {}),
    (error) => error.code === 'unavailable',
  );
});

test('terrain heights are returned in request order', async () => {
  const terrain = {
    async getHeights(points) {
      return points.map((point) => ({
        ...point,
        elevation: point.lat * 100,
        geoid: -30.04,
        ellipsoid: point.lat * 100 - 30.04,
      }));
    },
  };
  const one = await catalogWith({ terrain }).call('get_terrain_height', {
    points: [{ lat: 27.9881, lon: 86.925 }],
  });
  assert.equal(one.summary, 'Ground elevation is 2798.8 m at 27.9881, 86.925.');
  const many = await catalogWith({ terrain }).call('get_terrain_height', {
    points: [
      { lat: 1, lon: 1 },
      { lat: 2, lon: 2 },
    ],
  });
  assert.deepEqual(
    many.data.points.map((point) => point.elevation_m),
    [100, 200],
  );
  const short = { getHeights: async () => [] };
  await assert.rejects(
    catalogWith({ terrain: short }).call('get_terrain_height', {
      points: [{ lat: 1, lon: 1 }],
    }),
    (error) => error.code === 'malformed',
  );
  await assert.rejects(
    catalogWith({ terrain }).call('get_terrain_height', {
      points: Array(21).fill({ lat: 0, lon: 0 }),
    }),
    /at most 20 items/,
  );
});

test('map features name what is at a location and report an unconfigured server', async () => {
  const features = {
    async getAdministrativeAreas() {
      return [
        {
          id: 1,
          category: 'administrative',
          names: { primary: 'Texas' },
          level: 4,
          point: null,
        },
        {
          id: 2,
          category: 'administrative',
          names: { primary: 'Travis County', english: 'Travis County' },
          level: 6,
          point: null,
        },
        { id: 3, category: 'administrative', names: {}, level: 8, point: null },
      ];
    },
    getEnclosingAreas: async () => null,
    getMonuments: async () => ({
      unavailable: true,
      code: 'OVERPASS_NOT_CONFIGURED',
    }),
  };
  const catalog = catalogWith({ features });
  const result = await catalog.call('get_map_features', {
    location: { lat: 30.27, lon: -97.74 },
    kind: 'administrative_areas',
  });
  assert.equal(
    result.summary,
    '2 named features (administrative areas) at 30.2700, -97.7400.',
  );
  assert.deepEqual(
    result.data.rows.map((row) => [row.name, row.admin_level]),
    [
      ['Texas', 4],
      ['Travis County', 6],
    ],
  );
  await assert.rejects(
    catalog.call('get_map_features', {
      location: { lat: 30.27, lon: -97.74 },
      kind: 'monuments',
    }),
    (error) => error.code === 'unavailable' && /Overpass/.test(error.message),
  );
  await assert.rejects(
    catalog.call('get_map_features', {
      location: { lat: 30.27, lon: -97.74 },
      kind: 'named_places',
    }),
    (error) => error.code === 'retry_later',
  );
});

test('the situation brief combines available sections and marks failures', async () => {
  const services = {
    weather,
    earthquakes: {
      getSnapshot: async () => [
        {
          stableId: 'q',
          usgsId: 'us1',
          lat: 30.3,
          lon: -97.7,
          mag: 3.1,
          place: 'near Austin',
          time: 0,
          depthKm: 5,
        },
      ],
    },
    fires: { getSnapshot: async () => ({ keyRequired: true }) },
    cyclones: {
      getSnapshot: async () => {
        throw new Error('upstream down');
      },
    },
    places,
  };
  const result = await catalogWith(services).call('situation_brief', {
    area: { place: 'Austin' },
  });
  assert.equal(
    result.summary,
    'Situation in Austin, Texas: Weather at Austin, Texas: overcast, 26°C, wind 5 km/h. ' +
      '1 earthquake of M2.5+ in the last 24 hours in Austin, Texas; strongest M3.1 near Austin.',
  );
  assert.deepEqual(Object.keys(result.data.sections), [
    'weather',
    'earthquakes',
    'fires',
    'cyclones',
  ]);
  assert.deepEqual(result.data.sections.fires, {
    unavailable: true,
    reason: 'Fire detections need a NASA FIRMS key configured for this server',
  });
  assert.deepEqual(result.data.sections.cyclones, {
    unavailable: true,
    reason: 'unavailable right now',
  });
  assert.equal(result.data.sections.aircraft, undefined);
});

test('composites reach their sections through the catalog', async () => {
  const replacement = defineTool({
    name: 'get_weather',
    title: 'Weather',
    description: 'Replaced weather.',
    inputSchema: {
      type: 'object',
      properties: { location: { type: 'object' } },
    },
    run: async () => ({ summary: 'Replaced weather.', data: {} }),
  });
  const seen = [];
  const catalog = composeCatalog({
    tools: [...coreTools, replacement],
    replace: ['get_weather'],
    services: { weather, places },
    interceptors: [
      (call, next) => {
        seen.push([call.tool.name, call.parent ?? null]);
        return next(call);
      },
    ],
  });
  const result = await catalog.call('situation_brief', {
    area: { place: 'Austin' },
  });
  assert.equal(result.data.sections.weather.summary, 'Replaced weather.');
  assert.deepEqual(seen, [
    ['situation_brief', null],
    ['get_weather', 'situation_brief'],
  ]);
});

test('brief sections use a named place at its own point', async () => {
  const tokyo = {
    resolve: async () => ({
      name: 'Tokyo, Japan',
      point: { lat: 35.6769, lon: 139.7639 },
      bounds: { west: 135, south: 20, east: 155, north: 36 },
    }),
  };
  const queries = [];
  const localWeather = {
    getConditions: async (lat, lon) => {
      queries.push([lat, lon]);
      return { status: 'ready', weather: conditions };
    },
  };
  const result = await catalogWith({
    weather: localWeather,
    places: tokyo,
  }).call('situation_brief', { area: { place: 'Tokyo' } });
  assert.deepEqual(queries[0], [35.6769, 139.7639]);
  assert.match(result.data.sections.weather.summary, /at Tokyo, Japan:/);
});

test('stale weather and partial fire data reach answers', async () => {
  const staleWeather = {
    getConditions: async () => ({ status: 'stale', weather: conditions }),
  };
  const fires = {
    getSnapshot: async () => ({
      stale: false,
      fetchedAt: Date.UTC(2026, 0, 1),
      sources: [
        { source: 'VIIRS_NOAA20_NRT', ok: true },
        { source: 'VIIRS_SNPP_NRT', ok: false },
      ],
      fires: [],
    }),
  };
  const catalog = catalogWith({ weather: staleWeather, places, fires });
  const weatherResult = await catalog.call('get_weather', {
    location: { place: 'Austin' },
  });
  assert.equal(weatherResult.data.stale, true);
  assert.match(weatherResult.summary, /\(data may be stale\)\.$/);
  const fireResult = await catalog.call('get_active_fires', {
    area: { place: 'Austin' },
  });
  assert.deepEqual(fireResult.data.missing_sources, ['VIIRS_SNPP_NRT']);
  assert.match(fireResult.summary, /\(no data from VIIRS_SNPP_NRT\)\.$/);
});

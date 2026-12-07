import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalMcpServer } from '../../../server/mcp/server.js';
import { CATALOG_SOURCE_CONTRACTS } from '../../app/sourceComposition.js';
import { APPLICATION_LAYER_METADATA } from '../../app/constructCatalog.js';
import { DATA_SOURCE_CATALOG } from '../sourceCatalog.js';
import { createWildlifeSource } from '../../../server/mcp/wildlife.js';

async function client(fetchImpl) {
  const server = createLocalMcpServer({
    apiBase: 'http://127.0.0.1:4173',
    fetchImpl,
  });
  let id = 0;
  return async (method, params = {}) => {
    const response = await server.handle({
      jsonrpc: '2.0',
      id: ++id,
      method,
      params,
    });
    assert.equal(response.error, undefined);
    return response.result;
  };
}

test('every application source and layer has discoverable, callable MCP coverage', async () => {
  const rpc = await client(() =>
    assert.fail('discovery must not fetch providers'),
  );
  const definitions = (await rpc('tools/list')).tools;
  const names = new Set(definitions.map(({ name }) => name));
  const discovery = await rpc('tools/call', {
    name: 'list_data_sources',
    arguments: {},
  });
  assert.equal(discovery.isError, false);
  const sources = discovery.structuredContent.sources;
  for (const id of Object.keys(CATALOG_SOURCE_CONTRACTS))
    assert.ok(
      sources.some((source) => source.id === id),
      id,
    );
  const coveredLayers = new Set(sources.flatMap(({ layers }) => layers));
  for (const { id } of APPLICATION_LAYER_METADATA)
    assert.ok(coveredLayers.has(id), id);
  for (const source of sources) {
    assert.ok(source.tools.length, source.id);
    for (const name of source.tools) assert.ok(names.has(name), name);
  }
  assert.equal(sources.length, DATA_SOURCE_CATALOG.length);
});

test('MCP validates source operations before requests and keeps requests on fixed routes', async () => {
  const requests = [];
  const rpc = await client(async (url) => {
    requests.push(String(url));
    return Response.json({ feeds: [{ id: 'public-rail' }] });
  });

  test('MCP rejects retired regional weather products without requesting upstream', async () => {
    const rpc = await client(() => assert.fail('retired products must not fetch'));
    for (const product of ['lightning', 'clouds-regional']) {
      for (const operation of ['history', 'image']) {
        const result = await rpc('tools/call', {
          name: 'read_data_source',
          arguments: {
            source: 'weather',
            operation,
            parameters: {
              product,
              ...(operation === 'image' ? { time: '2026-11-20T00:00:00.000Z' } : {}),
            },
          },
        });
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent.error, 'invalid_arguments');
      }
    }
  });
  for (const args of [
    { source: 'rail', operation: '__proto__' },
    {
      source: 'rail',
      operation: 'trains',
      parameters: { feed: '../../secrets' },
    },
    {
      source: 'rail',
      operation: 'feeds',
      parameters: { url: 'http://localhost/private' },
    },
  ]) {
    const result = await rpc('tools/call', {
      name: 'read_data_source',
      arguments: args,
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, 'invalid_arguments');
  }
  assert.deepEqual(requests, []);
  const result = await rpc('tools/call', {
    name: 'read_data_source',
    arguments: {
      source: 'rail',
      operation: 'trains',
      parameters: { feed: 'public-rail' },
    },
  });
  assert.equal(result.isError, false);
  assert.deepEqual(requests, [
    'http://127.0.0.1:4173/api/rail/trains/public-rail',
  ]);
});

test('source results filter before pagination, retain coordinates and report truncation', async () => {
  const rpc = await client(async () =>
    Response.json({
      stale: true,
      fetchedAt: 123,
      records: Array.from({ length: 5 }, (_, i) => ({
        id: i,
        lat: 10,
        lon: i,
        geometry: { type: 'Point', coordinates: [i, 10] },
      })),
    }),
  );
  const result = await rpc('tools/call', {
    name: 'read_data_source',
    arguments: {
      source: 'shipwrecks',
      operation: 'snapshot',
      limit: 1,
      offset: 1,
      area: { bbox: [1, 0, 4, 20] },
    },
  });
  assert.equal(result.isError, false);
  const data = result.structuredContent;
  assert.equal(data.spatially_filtered, true);
  assert.equal(data.payload.stale, true);
  assert.deepEqual(data.payload.records[0].geometry.coordinates, [2, 10]);
  assert.deepEqual(data.truncated_paths, [
    { path: '.records', total: 4, offset: 1, returned: 1, next_offset: 2 },
  ]);
});

test('unavailable sources are errors, never successful empty datasets', async () => {
  const rpc = await client(async () =>
    Response.json({ unavailable: true, code: 'not_configured' }),
  );
  const result = await rpc('tools/call', {
    name: 'read_data_source',
    arguments: { source: 'news', operation: 'hotspots' },
  });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, 'unavailable');
});

test('an area flag never misrepresents a partially filterable source as fully scoped', async () => {
  const rpc = await client(async () =>
    Response.json({
      points: [{ id: 'local', lat: 10, lon: 10 }],
      records: [{ id: 'other', value: 20 }],
    }),
  );
  const result = await rpc('tools/call', {
    name: 'read_data_source',
    arguments: {
      source: 'news',
      operation: 'hotspots',
      area: { bbox: [0, 0, 20, 20] },
    },
  });
  assert.equal(result.structuredContent.spatially_filtered, false);
  assert.deepEqual(result.structuredContent.spatial_filter_unavailable_paths, [
    '.records',
  ]);
});

test('EUMETSAT image requests use only advertised observation times', async () => {
  const requests = [];
  const time = '2026-12-01T12:00:00.000Z';
  const rpc = await client(async (url) => {
    requests.push(new URL(url));
    if (new URL(url).pathname === '/api/weather/manifest')
      return Response.json({
        schemaVersion: 1,
        product: 'clouds-eumetsat',
        bounds: { west: -180, south: -60, east: 180, north: 60 },
        times: [time],
        latest: time,
        tileSize: 256,
        maxLevel: 6,
        tilingScheme: 'geographic',
      });
    return new Response(new Uint8Array([137, 80, 78, 71]), {
      headers: { 'Content-Type': 'image/png' },
    });
  });
  const read = (at) =>
    rpc('tools/call', {
      name: 'read_data_source',
      arguments: {
        source: 'weather',
        operation: 'image',
        parameters: { product: 'clouds-eumetsat', time: at },
      },
    });
  assert.equal((await read('2026-12-01T13:00:00.000Z')).isError, true);
  assert.equal(
    requests.length,
    1,
    'an unavailable time never triggers an image fetch',
  );
  const valid = await read(time);
  assert.equal(valid.isError, false);
  assert.equal(requests.at(-1).pathname, '/api/weather/image');
  assert.equal(requests.at(-1).searchParams.get('product'), 'clouds-eumetsat');
  assert.equal(requests.at(-1).searchParams.get('time'), time);
  assert.equal(valid.content.at(-1).type, 'image');
});

const wildlifeArea = { bbox: [-124, 47, -122, 49] };
const recentObservation = () => {
  const observed = new Date(Date.now() - 3_600_000).toISOString();
  return {
    id: 123,
    geojson: { type: 'Point', coordinates: [-123.12345, 48.12345] },
    observed_on: observed.slice(0, 10),
    time_observed_at: observed,
    quality_grade: 'research',
    taxon: { preferred_common_name: 'Orca', name: 'Orcinus orca' },
    user: { login: 'public-contributor' },
    license_code: 'cc-by',
    private_location: 'never expose this',
    description: 'never expose comments',
  };
};
const wildlifeCall = (parameters = {}, extra = {}) => ({
  name: 'read_data_source',
  arguments: {
    source: 'wildlife-sightings',
    operation: 'observations',
    area: wildlifeArea,
    parameters,
    ...extra,
  },
});

test('wildlife is discoverable via MCP but has no application layer', async () => {
  const rpc = await client(() => assert.fail('discovery cannot fetch'));
  const result = await rpc('tools/call', {
    name: 'list_data_sources',
    arguments: { source: 'wildlife-sightings' },
  });
  assert.equal(result.isError, false);
  const [source] = result.structuredContent.sources;
  assert.deepEqual(source.layers, []);
  assert.deepEqual(source.tools, ['read_data_source']);
  assert.deepEqual(Object.keys(source.operations), [
    'observations',
    'marine-mammals',
  ]);
  assert.equal(
    APPLICATION_LAYER_METADATA.some(({ id }) => id === source.id),
    false,
  );
  assert.equal(Object.hasOwn(CATALOG_SOURCE_CONTRACTS, source.id), false);
});

test('wildlife MCP reads fixed iNaturalist queries, protects obscured records and shares cache across compositions', async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    requests.push(new URL(input));
    assert.equal(init.redirect, 'error');
    const raw = recentObservation();
    return Response.json({
      total_results: 501,
      results: [
        raw,
        { ...raw, id: 124, geoprivacy: 'private' },
        { ...raw, id: 125, taxon_geoprivacy: 'private' },
        { ...raw, id: 126, obscured: true },
        { ...raw, id: 127, time_observed_at: '2000-01-01T00:00:00Z' },
        {
          ...raw,
          id: 128,
          obscured: true,
          time_observed_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });
  };
  const first = await client(fetchImpl);
  const second = await client(fetchImpl);
  const args = wildlifeCall({
    taxon_name: 'Orcinus orca',
    research_only: true,
    days: 7,
  });
  const [result, concurrent] = await Promise.all([
    first('tools/call', args),
    second('tools/call', args),
  ]);
  assert.equal(concurrent.isError, false);
  assert.equal(result.isError, false);
  const payload = result.structuredContent.payload;
  assert.deepEqual(
    payload.records.map(({ id }) => id),
    ['inaturalist:123', 'inaturalist:126'],
  );
  assert.equal(payload.provider_next_page, 2);
  assert.equal(payload.records[0].licence, 'cc-by');
  assert.equal(payload.records[0].attribution, 'public-contributor');
  assert.equal(payload.records[1].observed_at, null);
  assert.equal(payload.records[1].position_precision_degrees, 0.2);
  assert.equal(payload.records[1].lat, 48.1);
  assert.equal(payload.records[1].lon, -123.1);
  assert.doesNotMatch(JSON.stringify(payload), /never expose/);
  const paged = await second('tools/call', {
    ...args,
    arguments: { ...args.arguments, limit: 1, offset: 1 },
  });
  assert.equal(
    paged.structuredContent.payload.records[0].id,
    'inaturalist:126',
  );
  assert.equal(
    requests.length,
    1,
    'a new backend MCP composition reuses cached provider data',
  );
  assert.equal(requests[0].origin, 'https://api.inaturalist.org');
  assert.equal(requests[0].pathname, '/v1/observations');
  assert.equal(requests[0].searchParams.get('swlng'), '-124');
  assert.equal(requests[0].searchParams.get('taxon_name'), 'Orcinus orca');
  assert.equal(requests[0].searchParams.get('quality_grade'), 'research');
  assert.equal(requests[0].searchParams.get('per_page'), '200');
  assert.match(requests[0].searchParams.get('d1'), /^\d{4}-\d{2}-\d{2}$/);
});

test('wildlife rejects invalid queries before upstream acquisition', async () => {
  const rpc = await client(() => assert.fail('invalid query cannot fetch'));
  for (const args of [
    wildlifeCall({}, { area: undefined }),
    wildlifeCall({ days: 31 }),
    wildlifeCall({ taxon_id: -1 }),
    wildlifeCall({ url: 'https://example.com' }),
    wildlifeCall({}, { area: { bbox: [170, -10, -170, 10] } }),
    wildlifeCall({ days: 8 }, { operation: 'marine-mammals' }),
  ]) {
    const result = await rpc('tools/call', args);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, 'invalid_arguments');
  }
});

test('Acartia MCP returns regional credited records without precise coordinates or comments', async () => {
  const rpc = await client(async (input) => {
    assert.equal(String(input), 'https://acartia.io/api/v1/sightings/current');
    const raw = {
      entry_id: 1,
      created: recentObservation()
        .time_observed_at.replace('T', ' ')
        .slice(0, 19),
      latitude: '48.12345',
      longitude: '-123.12345',
      type: 'Orca',
      data_source_name: 'Reporting network',
      trusted: 1,
      comments: 'never expose comments',
      photo_url: 'https://example.com/private.jpg',
    };
    return Response.json([raw, { ...raw, entry_id: 2, latitude: '1' }]);
  });
  const result = await rpc(
    'tools/call',
    wildlifeCall({}, { operation: 'marine-mammals' }),
  );
  assert.equal(result.isError, false);
  const { records, attribution, coverage } = result.structuredContent.payload;
  assert.equal(records.length, 1);
  assert.equal(records[0].lat, 48.12);
  assert.equal(records[0].lon, -123.12);
  assert.equal(records[0].licence, 'CC BY 4.0');
  assert.equal(records[0].reporting_provider, 'Reporting network');
  assert.equal(records[0].trusted, true);
  assert.match(attribution, /Be Whale Wise/);
  assert.match(coverage, /Salish Sea/);
  assert.doesNotMatch(JSON.stringify(result), /never expose|photo_url/);
});

test('wildlife honours upstream Retry-After across queries and retries after cooldown', async () => {
  let at = Date.now();
  let requests = 0;
  const source = createWildlifeSource({
    now: () => at,
    fetchImpl: async () =>
      ++requests === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': '20' } })
        : Response.json({ results: [], total_results: 0 }),
  });
  const query = {
    operation: 'observations',
    parameters: {},
    area: { west: -124, south: 47, east: -122, north: 49 },
  };
  await assert.rejects(
    source.read(query),
    (error) => error.code === 'retry_later' && error.retryAfterSeconds === 20,
  );
  await assert.rejects(source.read({ ...query, parameters: { page: 2 } }), {
    code: 'retry_later',
  });
  assert.equal(requests, 1);
  at += 20_001;
  assert.deepEqual((await source.read(query)).records, []);
  assert.equal(requests, 2);
});

test('wildlife source failures and oversized or malformed responses are tool errors, not empty feeds', async () => {
  for (const [response, code] of [
    [() => new Response(null, { status: 503 }), 'unavailable'],
    [() => Response.json({ results: [] }), 'malformed'],
    [() => new Response('not json'), 'malformed'],
    [
      () =>
        new Response('{}', {
          headers: { 'Content-Length': String(8 * 1024 * 1024 + 1) },
        }),
      'malformed',
    ],
  ]) {
    const rpc = await client(async () => response());
    const result = await rpc('tools/call', wildlifeCall());
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, code);
  }
});

test('wildlife limits uncached upstream requests and resets the minute allowance', async () => {
  let at = Date.now();
  let requests = 0;
  const source = createWildlifeSource({
    now: () => at,
    fetchImpl: async () => {
      requests++;
      return Response.json({ results: [], total_results: 0 });
    },
  });
  const read = (page) =>
    source.read({
      operation: 'observations',
      parameters: { page },
      area: { west: -124, south: 47, east: -122, north: 49 },
    });
  for (let page = 1; page <= 30; page++) await read(page);
  await assert.rejects(
    read(31),
    (error) => error.code === 'retry_later' && error.retryAfterSeconds === 60,
  );
  assert.equal(requests, 30);
  await read(1);
  assert.equal(requests, 30, 'cache hits do not consume upstream quota');
  at += 60_001;
  await read(31);
  assert.equal(requests, 31);
});

test(
  'cancelling wildlife acquisition aborts the provider request',
  { timeout: 1000 },
  async () => {
    const owner = new AbortController();
    let started;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    const source = createWildlifeSource({
      fetchImpl: async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
          started(signal);
        }),
    });
    const pending = source.read({
      operation: 'observations',
      parameters: {},
      area: { west: -124, south: 47, east: -122, north: 49 },
      signal: owner.signal,
    });
    const requestSignal = await ready;
    owner.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(requestSignal.aborted, true);
  },
);

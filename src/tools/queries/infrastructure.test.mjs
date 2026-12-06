import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCatalog, coreTools } from '../index.js';
import { createToolServices } from '../services.js';
import { createApiFetch } from '../../../server/mcp/services.js';
import {
  createInfrastructureSource,
  featurePoint,
} from '../../sources/infrastructureData.js';

test('features are placed at their point or average outline vertex', () => {
  assert.deepEqual(
    featurePoint({ geometry: { type: 'Point', coordinates: [10, 20] } }),
    { lon: 10, lat: 20 },
  );
  assert.deepEqual(
    featurePoint({
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
          ],
        ],
      },
    }),
    { lon: 1, lat: 1 },
  );
  assert.deepEqual(
    featurePoint({
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [4, 4],
              [6, 6],
            ],
          ],
        ],
      },
    }),
    { lon: 5, lat: 5 },
  );
  assert.equal(featurePoint({ geometry: null }), null);
});

test('datacenters are listed with capacity and retired infrastructure kinds are rejected', async () => {
  const records = {
    'local-datacenters': [
      {
        id: 'a',
        name: 'Equinix DC2',
        lat: 38.9,
        lon: -77.45,
        operator: 'Equinix',
        capacity: '20 MW',
      },
      {
        id: 'b',
        name: 'Far DC',
        lat: 48.8,
        lon: 2.35,
        operator: null,
        capacity: null,
      },
    ],
  };
  const infrastructure = { getRecords: async (layerId) => records[layerId] };
  const catalog = composeCatalog({
    tools: coreTools,
    services: { infrastructure },
  });
  const dc = await catalog.call('find_infrastructure', {
    kind: 'datacenters',
    area: { lat: 38.95, lon: -77.45, radius_km: 20 },
  });
  assert.equal(
    dc.summary,
    '1 mapped datacenter in 20 km around 38.950, -77.450.',
  );
  assert.deepEqual(dc.data.rows[0], {
    name: 'Equinix DC2',
    operator: 'Equinix',
    capacity: '20 MW',
    lat: 38.9,
    lon: -77.45,
    distance_km: 5.6,
  });
  assert.match(dc.data.attribution, /OpenStreetMap contributors \(ODbL 1\.0\)/);
  await assert.rejects(
    catalog.call('find_infrastructure', {
      kind: 'dams',
      area: { lat: 36, lon: -114.7, radius_km: 20 },
    }),
    (error) => error.code === 'invalid_arguments',
  );
});

test('bundled datacenters load through the local fetch', async () => {
  const fetchImpl = createApiFetch({
    apiBase: 'http://127.0.0.1:1',
    fetchImpl: async () => assert.fail('no network'),
  });

  const source = createInfrastructureSource({ fetchImpl });
  const datacenters = await source.getRecords('local-datacenters');
  assert.ok(datacenters.length > 3000);
  assert.ok(
    datacenters.every(
      (record) => Number.isFinite(record.lat) && Number.isFinite(record.lon),
    ),
  );
  assert.equal(await source.getRecords('local-datacenters'), datacenters);
  await assert.rejects(
    source.getRecords('local-other'),
    /Unknown infrastructure layer/,
  );
});

test('retired infrastructure tools and sources are unavailable without fetching', async () => {
  const services = createToolServices({
    fetchImpl: async () => assert.fail('retired infrastructure must not fetch'),
  });
  services.sourceData = {
    read: async () => assert.fail('retired sources must not be read'),
  };
  const catalog = composeCatalog({ tools: coreTools, services });
  for (const name of ['find_military_installations', 'find_submarine_cables'])
    await assert.rejects(
      catalog.call(name, {}),
      (error) => error.code === 'unsupported',
    );
  for (const source of [
    'installations',
    'cables',
    'drone-airspace',
    'map-overlays',
  ]) {
    await assert.rejects(
      catalog.call('list_data_sources', { source }),
      (error) => error.code === 'invalid_arguments',
    );
    await assert.rejects(
      catalog.call('read_data_source', { source, operation: 'snapshot' }),
      (error) => error.code === 'invalid_arguments',
    );
  }
});

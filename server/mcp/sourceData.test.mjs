import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceDataService } from './sourceData.js';

test('retired source acquisitions are rejected without fetching', async () => {
  const service = createSourceDataService({
    fetchImpl: async () => assert.fail('retired sources must not fetch'),
  });
  for (const [source, operation, parameters] of [
    ['map-overlays', 'catalog', {}],
    ['map-overlays', 'tile', { id: 'sea-marks', z: 1, x: 0, y: 0 }],
    ['map-overlays', 'tile', { id: 'ski-pistes', z: 1, x: 0, y: 0 }],
    ['drone-airspace', 'snapshot', {}],
    ['installations', 'snapshot', {}],
    ['cables', 'snapshot', {}],
    ['shipwrecks', 'snapshot', {}],
  ]) {
    await assert.rejects(
      service.read({ source, operation, parameters, limit: 25 }),
      (error) => error.code === 'invalid_arguments',
    );
  }
});

test('remaining fixed-route source acquisitions retain their route and data', async () => {
  const requests = [];
  const service = createSourceDataService({
    fetchImpl: async (url) => {
      requests.push(String(url));
      return Response.json({ records: [{ id: 'report' }] });
    },
  });
  const result = await service.read({
    source: 'news',
    operation: 'hotspots',
    parameters: {},
    limit: 25,
  });
  assert.deepEqual(requests, ['/api/news/hotspots']);
  assert.deepEqual(result.data.payload.records, [{ id: 'report' }]);
});

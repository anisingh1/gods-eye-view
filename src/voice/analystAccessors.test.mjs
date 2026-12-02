import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls as installationControls } from '../layers/installations/controls.js';
import { createQueries as transitQueries } from '../layers/transit/queries.js';
import { createCyclonesLayer } from '../layers/cyclones/index.js';
import { ANALYST_LAYERS } from '../data/analystEngine.js';
import { fakeInput } from '../input/testDoubles.mjs';

/** Every declared analyst field must be a key the accessor actually emits. */
function assertDeclaredFields(layerId, record) {
  const layer = ANALYST_LAYERS[layerId];
  for (const field of [
    ...layer.numeric,
    ...layer.text,
    ...layer.flags,
    ...layer.time,
  ])
    assert.ok(Object.hasOwn(record, field), `${layerId} record lacks ${field}`);
  assert.equal(typeof record.lat, 'number');
  assert.equal(typeof record.lon, 'number');
}

test('mapped installations flatten latitude/longitude', () => {
  const state = {
    enabled: true,
    records: [
      {
        id: 'node/1',
        name: 'Fort Example',
        class: 'military_land',
        kind: 'installation',
        latitude: 31,
        longitude: -97,
      },
    ],
  };
  const { methods } = installationControls({ state, parts: {} });
  const [row] = methods.getAnalystRecords();
  assert.deepEqual(row, {
    id: 'node/1',
    name: 'Fort Example',
    class: 'military_land',
    kind: 'installation',
    lat: 31,
    lon: -97,
  });
  assertDeclaredFields('military-installations', row);
});

test('transit vehicles report their last fix, mode and route', () => {
  const state = {
    _enabled: true,
    _vehicles: new Map([
      [
        'cap:1',
        {
          key: 'cap:1',
          mode: 'bus',
          courseDeg: 90,
          record: {
            id: '1',
            label: '2554',
            routeId: '335',
            lat: 30.2,
            lon: -97.7,
            speedMps: 8,
            status: 'IN_TRANSIT_TO',
            occupancy: null,
          },
        },
      ],
    ]),
  };
  const { methods } = transitQueries({ state, parts: {} });
  const [row] = methods.getAnalystRecords();
  assert.equal(row.id, '2554');
  assert.equal(row.mode, 'bus');
  assertDeclaredFields('transit', row);
});

test('cyclones flatten the storm position and stay empty while off', async () => {
  const storm = {
    id: 'al052026',
    name: 'Fay',
    classification: 'TS',
    basin: 'AL',
    position: { latitude: 29.8, longitude: -40 },
    windKt: 35,
    pressureHpa: 1010,
    issuedAt: '2026-09-23T00:00:00Z',
    forecastPoints: [],
    track: null,
    cone: null,
  };
  const layer = createCyclonesLayer({
    feed: {
      getSnapshot: async () => ({
        schemaVersion: 1,
        storms: [storm],
        unavailable: false,
        stale: false,
        fetchedAt: Date.now(),
      }),
    },
    cesium: {},
    createRendering: () => ({
      setSnapshot: async () => true,
      setSelection() {},
      clear() {},
      destroy() {},
      pickStorm: () => null,
      ownsPickId: () => false,
      getDiagnostics: () => ({}),
    }),
  });
  const viewer = {
    scene: { canvas: new EventTarget(), pick: () => null },
    camera: {},
  };
  const input = fakeInput(viewer);
  layer.init(viewer);
  assert.deepEqual(layer.getAnalystRecords(), []);
  layer.enable();
  await layer.update();
  const [row] = layer.getAnalystRecords();
  assert.deepEqual(row, {
    id: 'Fay',
    name: 'Fay',
    classification: 'TS',
    basin: 'AL',
    lat: 29.8,
    lon: -40,
    windKt: 35,
    pressureHpa: 1010,
  });
  assertDeclaredFields('weather-cyclones', row);
  layer.destroy?.();
});

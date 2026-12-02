import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groundVehiclePartState } from './modelPartDrivers.js';
import { fleetPartTable } from './fleetModels.js';
import { partTableOf } from '../render/modelParts.js';
import { partsModelGlb } from '../render/conformance/partsModel.js';

const BUS = partTableOf({
  parts: [
    { name: 'body', kind: 'body' },
    {
      name: 'doors_right',
      kind: 'slide',
      pivot: [-4.75, 0.35, -1.3],
      axis: [1, 0, 0],
      limits: [0, 1.08],
    },
    { name: 'axle_1', kind: 'spin', pivot: [-3.3, 0.5, 0], axis: [0, 0, -1] },
    { name: 'axle_2', kind: 'spin', pivot: [2.6, 0.5, 0], axis: [0, 0, -1] },
  ],
});

test('a bus’s wheels roll with its speed, top forward; its doors open at a stop', () => {
  const moving = groundVehiclePartState(BUS, { speedMps: 10 });
  // 10 m/s on 0.5 m wheels: 20 rad/s, about +Z (its left), the top rolling forward.
  const rate = -(10 / 0.5) * (180 / Math.PI);
  assert.ok(Math.abs(moving.spin.axle_1 - rate) < 1e-9);
  assert.equal(moving.deploy, undefined);
  const stopped = groundVehiclePartState(BUS, { speedMps: 0, atStop: true });
  assert.deepEqual(stopped, { deploy: { doors_right: 1 } });
  assert.equal(
    groundVehiclePartState(BUS, { speedMps: 0, atStop: false }),
    undefined,
  );
  // Speeds are rounded: 10.1 m/s turns the wheels as 10 does.
  assert.deepEqual(groundVehiclePartState(BUS, { speedMps: 10.1 }), moving);
});

test('a model of a loaded set has its part table, read once', () => {
  const set = { bytes: new Map([['pod', partsModelGlb()]]) };
  const table = fleetPartTable(set, 'pod');
  assert.deepEqual(
    table.parts.map((p) => p.name),
    ['body', 'pod', 'ram', 'arm'],
  );
  assert.equal(fleetPartTable(set, 'pod'), table);
  assert.equal(fleetPartTable(set, 'missing'), null);
  assert.equal(fleetPartTable(null, 'pod'), null);
  // A model without a table has none.
  const plain = { bytes: new Map([['x', new Uint8Array(4)]]) };
  assert.equal(fleetPartTable(plain, 'x'), null);
});

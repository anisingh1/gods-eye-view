import assert from 'node:assert/strict';
import test from 'node:test';

import * as fleet from './index.js';
import * as fleetModels from '../data/fleetModels.js';
import * as policy from './policy.js';
import * as lighting from './modelLighting.js';
import * as partDrivers from '../data/modelPartDrivers.js';

test('hands out the layers’ own functions and constants, not copies', () => {
  assert.equal(fleet.loadFleetModelSet, fleetModels.loadFleetModelSet);
  assert.equal(fleet.fleetModelSet, fleetModels.fleetModelSet);
  assert.equal(fleet.resolveTransit, fleetModels.resolveTransit);
  assert.equal(fleet.transitModelSpec, fleetModels.transitModelSpec);
  assert.equal(fleet.FLEET_MODEL_POLICY, policy.FLEET_MODEL_POLICY);
  assert.equal(
    fleet.FLEET_ENVIRONMENT_MAP_OPTIONS,
    lighting.FLEET_ENVIRONMENT_MAP_OPTIONS,
  );
  assert.equal(
    fleet.groundVehiclePartState,
    partDrivers.groundVehiclePartState,
  );
});

test('the handover uses the shared fleet distances', () => {
  assert.equal(fleet.FLEET_MODEL_POLICY.addM, fleet.MODEL_ADD_M);
  assert.equal(fleet.FLEET_MODEL_POLICY.keepM, fleet.MODEL_KEEP_M);
  assert.equal(
    fleet.FLEET_MODEL_POLICY.altitudeCeilingM,
    fleet.MODEL_ALT_CEIL_M,
  );
  assert.ok(fleet.MODEL_KEEP_M > fleet.MODEL_ADD_M);
});

test('hands out the layers’ own view sheets, not copies', async () => {
  const transit = await import('../data/transitViews.js');
  assert.equal(fleet.TRANSIT_VIEWS, transit.TRANSIT_VIEWS);
  assert.equal(fleet.transitViewRef, transit.transitViewRef);
  // A port without `viewSheets` takes no sheet; one with it takes each once.
  const sheets = [];
  const port = { views: (id, sheet) => sheets.push([id, sheet.image]) };
  assert.equal(fleet.registerTransitViews(port, new Set()), false);
  const caps = new Set(['viewSheets']);
  assert.equal(fleet.registerTransitViews(port, caps), true);
  assert.equal(fleet.registerTransitViews(port, caps), true);
  assert.deepEqual(sheets, [
    [fleet.TRANSIT_VIEWS.id, fleet.TRANSIT_VIEWS.sheet.image],
  ]);
  const bus = fleet.transitViewRef('city_bus', 'data:image/svg+xml;base64,');
  assert.equal(bus.views, fleet.TRANSIT_VIEWS.id);
  assert.equal(bus.first, fleet.TRANSIT_VIEWS.subjects.city_bus);
});

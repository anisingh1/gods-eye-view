import assert from 'node:assert/strict';
import test from 'node:test';
import { sceneLayerPlan } from './scenePolicy.js';
import { SCENE_RECIPES } from './recipes.js';

const REGISTERED = new Set([
  'bhote-koshi-2026',
  'bhote-koshi-locator',
  'earthquakes',
  'traffic',
  'transit',
  'rail',
  'radio',
  'military-installations',
  'local-datacenters',
  'local-dams',
  'telegeography-submarine-cables',
  'local-firms',
]);

test('a shot reconciles only declared layers, including explicit disables', () => {
  const plan = sceneLayerPlan(
    { earthquakes: { enabled: true }, traffic: { enabled: false } },
    REGISTERED,
  );
  assert.deepEqual(plan, [
    { id: 'earthquakes', enabled: true, params: undefined },
    { id: 'traffic', enabled: false, params: undefined },
  ]);
});

test('an operator-captured shot declaring every layer reconciles in full', () => {
  const captured = Object.fromEntries(
    [...REGISTERED].map((id) => [id, { enabled: id === 'transit' }]),
  );
  const plan = sceneLayerPlan(captured, REGISTERED);
  assert.equal(plan.length, REGISTERED.size);
  assert.deepEqual(
    plan.filter((entry) => entry.enabled).map((entry) => entry.id),
    ['transit'],
  );
});

test('unregistered layers are skipped and retained layer params ride along', () => {
  const params = { density: 2 };
  assert.deepEqual(
    sceneLayerPlan(
      {
        traffic: { enabled: true, params },
        'retired-layer': { enabled: true },
      },
      REGISTERED,
    ),
    [{ id: 'traffic', enabled: true, params }],
  );
});

test('missing target maps produce an empty plan and null entries disable a layer', () => {
  assert.deepEqual(sceneLayerPlan(undefined, REGISTERED), []);
  assert.deepEqual(sceneLayerPlan({}, REGISTERED), []);
  assert.deepEqual(sceneLayerPlan({ transit: null }, REGISTERED), [
    { id: 'transit', enabled: false, params: undefined },
  ]);
});

test('shipped recipes touch only their declared retained layers', () => {
  for (const recipe of SCENE_RECIPES) {
    const declared = Object.entries(recipe.layers || {}).map(
      ([id, enabled]) => [id, { enabled }],
    );
    const plan = sceneLayerPlan(Object.fromEntries(declared), REGISTERED);
    assert.equal(plan.length, declared.length, recipe.id);
  }
});

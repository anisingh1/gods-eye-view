import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LAYER_STATE_REGISTRY,
  LAYER_STATE_TOKEN_RESERVATIONS,
  REGISTERED_LAYER_IDS,
  decodeLayerStateParams,
  normalizeLayerState,
  nextLayerStateToken,
} from './layerState.js';
import { LayerLifecycle } from './lifecycle.js';
import { LayerStateCoordinator } from './layerStateCoordinator.js';

const retired = [
  'ais-live-vessels',
  'alpr-cameras',
  'bikeshare',
  'cctv',
  'flights',
  'military',
  'military-awareness',
  'rocket-launches',
  'satellites',
  'military-installations',
  'drone-airspace',
  'local-dams',
  'telegeography-submarine-cables',
  'sea-marks',
  'ski-pistes',
];

test('retired state is discarded while its public tokens remain permanently reserved', () => {
  const state = normalizeLayerState({
    enabledLayerIds: [...retired, 'local-adsb', 'gnss-integrity', 'transit'],
    options: { flights: { models3d: true }, cctv: { coverageMode: 'on' } },
  });
  assert.deepEqual(state.enabledLayerIds, ['gnss-integrity', 'transit']);
  for (const id of retired) {
    assert.equal(REGISTERED_LAYER_IDS.includes(id), false, id);
    assert.equal(Object.hasOwn(state.options, id), false, id);
    const token = LAYER_STATE_TOKEN_RESERVATIONS[id];
    assert.equal(typeof token, 'string', id);
    assert.equal(
      decodeLayerStateParams(new URLSearchParams({ v: '2', l: token })),
      null,
      id,
    );
  }
  assert.equal(nextLayerStateToken(), '03');
});

test('retained GNSS and weather imagery keep their existing tokens', () => {
  const state = decodeLayerStateParams(
    new URLSearchParams({
      v: '2',
      l: '3.o.j.02',
      lo: 'o.i.53',
    }),
  );
  assert.deepEqual(state.enabledLayerIds, [
    'gnss-integrity',
    'rail',
    'transit',
    'weather-satellite',
  ]);
  assert.equal(state.options['weather-satellite'].infrared, 100);
});

test('a historical mixed share restores retained layers passively and persists only later explicit options', async (t) => {
  const manager = new LayerLifecycle({});
  for (const id of REGISTERED_LAYER_IDS) {
    let params = {};
    manager.register({
      id,
      name: id,
      source: 'test',
      async init() {},
      async enable() {},
      async update() {},
      async disable() {},
      setParams(next) {
        params = { ...params, ...next };
        return true;
      },
      getParams: () => ({ ...params }),
    });
  }
  manager.finalizeRegistrations(LAYER_STATE_REGISTRY);
  const writes = [];
  const coordinator = new LayerStateCoordinator(manager, null, {
    storage: { setItem: (...args) => writes.push(args) },
  });
  t.after(async () => {
    coordinator.destroy();
    await manager.destroyAll();
  });
  const results = await coordinator.start({
    shareLayerState: {
      enabledLayerIds: [...retired, 'gnss-integrity', 'radio', 'transit'],
      options: { radio: { filter: 'news', volume: 0.33 } },
    },
  });
  assert.ok(results.every((result) => result.succeeded));
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, [
    'gnss-integrity',
    'radio',
    'transit',
  ]);
  assert.deepEqual(manager.getLayerParams('radio'), {
    filter: 'news',
    volume: 0.33,
  });
  assert.equal(writes.length, 0);
  assert.equal(
    manager.setLayerParams('radio', { volume: 0.5 }, { origin: 'user' }),
    true,
  );
  assert.equal(coordinator.getDurableState().options.radio.volume, 0.5);
  assert.equal(writes.length, 1);
});

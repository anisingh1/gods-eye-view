import { encodeParams, decodeParams } from '../layers/streetLevel/params.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { DataLayerManager } from '../testSupport/dataLayerManager.mjs';
import {
  LEGACY_LAYER_STATE_TOKENS,
  LAYER_STATE_REGISTRY,
  LAYER_STATE_STORAGE_KEY,
  LAYER_STATE_TOKEN_ALPHABET,
  LAYER_STATE_TOKEN_RESERVATIONS,
  REGISTERED_LAYER_IDS,
  createDefaultLayerState,
  decodeLayerStateParams,
  encodeLayerStateParams,
  nextLayerStateToken,
  normalizeLayerState,
  parseStoredLayerState,
  serializeStoredLayerState,
  validateLayerStateAllocations,
  validateLayerStateRegistry,
} from './layerState.js';
import { LayerStateCoordinator } from './layerStateCoordinator.js';
import radioLayer from './radio.js';
import { MAX_SINCE_DAYS } from '../layers/streetLevel/policy.js';
import { SINCE_STOPS } from '../ui/streetLevelPresentation.js';
import { FIRMS_CONFIDENCE_MODES, MIN_FRP_MW_MAX } from './firmsIntensity.js';

test('retired radio filters restore to Music or All without retaining removed categories', () => {
  for (const [filter, expected] of [
    ['other', 'music'],
    ['weather', 'all'],
    ['public-safety', 'all'],
    ['aviation-marine', 'all'],
    ['traffic-transit', 'all'],
  ]) {
    const normalized = normalizeLayerState({
      enabledLayerIds: ['radio'],
      options: { radio: { filter } },
    });
    assert.equal(normalized.options.radio.filter, expected);
    const restored = parseStoredLayerState(serializeStoredLayerState(normalized));
    assert.equal(restored.options.radio.filter, expected);
  }
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function paramsForLayer(id) {
  if (id === 'radio') {
    return {
      filter: 'all',
      volume: 0.8,
      selectedStationId: 'private-station',
      audioState: 'playing',
      voiceDucked: true,
    };
  }
  return null;
}

function fakeLayer(id, hooks = {}) {
  let params = paramsForLayer(id);
  return {
    id,
    name: id,
    icon: '',
    source: 'test',
    async init() {
      return hooks.init ? hooks.init() : true;
    },
    async enable() {
      return hooks.enable ? hooks.enable() : true;
    },
    async update() {
      return hooks.update ? hooks.update() : true;
    },
    async disable() {
      return hooks.disable ? hooks.disable() : true;
    },
    ...(params
      ? {
          setParams(next = {}, options = {}) {
            if (hooks.setParams) {
              const result = hooks.setParams(next, options);
              if (result === false) return false;
            }
            params = { ...params, ...next };
            return true;
          },
          getParams() {
            return { ...params };
          },
        }
      : {}),
  };
}

function productionManager(hooksById = {}) {
  const manager = new DataLayerManager({});
  for (const id of REGISTERED_LAYER_IDS)
    manager.register(fakeLayer(id, hooksById[id] || {}));
  manager.finalizeRegistrations(LAYER_STATE_REGISTRY);
  return manager;
}

function memoryStorage(initial = null) {
  const values = new Map();
  if (initial !== null) values.set(LAYER_STATE_STORAGE_KEY, initial);
  return {
    writes: [],
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, value);
      this.writes.push([key, value]);
    },
  };
}

function shareSink() {
  return {
    provider: null,
    updates: 0,
    setLayerStateProvider(provider) {
      this.provider = provider;
    },
    onLayerStateChange() {
      this.updates += 1;
    },
  };
}

function encode(state) {
  const params = new URLSearchParams([['v', '2']]);
  encodeLayerStateParams(params, state);
  return params.toString();
}

test('production registry is exact, canonical, and rejects incomplete contracts', async () => {
  assert.equal(validateLayerStateRegistry(), true);
  assert.equal(REGISTERED_LAYER_IDS.length, 24);
  assert.equal(new Set(REGISTERED_LAYER_IDS).size, 24);
  assert.ok(REGISTERED_LAYER_IDS.includes('transit'));
  assert.deepEqual(REGISTERED_LAYER_IDS, [...REGISTERED_LAYER_IDS].sort());
  assert.deepEqual(LEGACY_LAYER_STATE_TOKENS, {
    'ais-live-vessels': 'a',
    'alpr-cameras': 'p',
    'bhote-koshi-2026': 'h',
    'bhote-koshi-locator': 'z',
    bikeshare: 'b',
    cctv: 'c',
    directions: 'n',
    earthquakes: 'e',
    'fire-perimeters': '2',
    flights: 'f',
    'local-dams': 'q',
    'local-datacenters': 'd',
    'local-firms': 'w',
    military: 'm',
    'military-awareness': 'g',
    'military-installations': 'i',
    radio: 'r',
    'recent-imagery': '1',
    'rocket-launches': 'x',
    satellites: 's',
    'telegeography-submarine-cables': 'u',
    traffic: 't',
    transit: 'j',
    'weather-cyclones': 'y',
    'weather-lightning': 'l',
    'weather-radar': 'v',
    'weather-satellite': 'o',
    wind: 'k',
  });
  for (const { id, token } of LAYER_STATE_REGISTRY) {
    assert.equal(LAYER_STATE_TOKEN_RESERVATIONS[id], token);
  }
  for (const [id, token] of Object.entries(LEGACY_LAYER_STATE_TOKENS)) {
    assert.equal(LAYER_STATE_TOKEN_RESERVATIONS[id], token);
  }
  // Retired tokens remain reserved; forecast fields take their own pairs.
  assert.equal(nextLayerStateToken(), '07');
  // The allocation rules below read the ledger before any of them took a pair.
  const beforeNews = { ...LAYER_STATE_TOKEN_RESERVATIONS };
  delete beforeNews.news;
  delete beforeNews.shipwrecks;
  delete beforeNews.rail;
  delete beforeNews.road;
  delete beforeNews.terrain;
  assert.equal(nextLayerStateToken(beforeNews), '00');
  assert.equal(
    nextLayerStateToken({
      ...beforeNews,
      alpha: '9',
      bravo: '00',
    }),
    '01',
  );
  const digitsExhausted = {
    ...beforeNews,
    ...Object.fromEntries([...'9'].map((digit) => [`prior-${digit}`, digit])),
  };
  assert.equal(nextLayerStateToken(digitsExhausted), '00');
  assert.equal(
    nextLayerStateToken({ ...digitsExhausted, retired: '00', used: '01' }),
    '02',
  );
  assert.equal(
    nextLayerStateToken({
      ...digitsExhausted,
      ...Object.fromEntries(
        [...LAYER_STATE_TOKEN_ALPHABET].map((second) => [
          `pair-0${second}`,
          `0${second}`,
        ]),
      ),
    }),
    '10',
  );
  assert.throws(
    () =>
      nextLayerStateToken(
        Object.fromEntries(
          [
            ...'0123456789',
            ...[...LAYER_STATE_TOKEN_ALPHABET].flatMap((first) =>
              [...LAYER_STATE_TOKEN_ALPHABET].map(
                (second) => `${first}${second}`,
              ),
            ),
          ].map((token, index) => [`occupied-${index}`, token]),
        ),
      ),
    /namespace exhausted/,
  );
  assert.equal(
    validateLayerStateRegistry(
      [{ id: 'future-layer', token: '0', disposition: 'enabled-only' }],
      { 'future-layer': '0' },
    ),
    true,
  );
  assert.equal(
    validateLayerStateRegistry(
      [{ id: 'future-layer', token: '01', disposition: 'enabled-only' }],
      { retired: '00', 'future-layer': '01' },
    ),
    true,
  );
  assert.equal(
    validateLayerStateAllocations(beforeNews, {
      ...beforeNews,
      future: '00',
      next: '01',
    }),
    true,
  );
  assert.throws(
    () =>
      validateLayerStateAllocations(beforeNews, {
        ...beforeNews,
        future: '01',
      }),
    /next free token 00/,
  );
  const beforeLastDigit = { ...digitsExhausted };
  delete beforeLastDigit['prior-9'];
  delete beforeLastDigit['wildlife-sightings'];
  assert.equal(
    validateLayerStateAllocations(beforeLastDigit, {
      ...beforeLastDigit,
      futurePair: '00',
      futureDigit: '9',
    }),
    true,
  );
  assert.equal(
    validateLayerStateAllocations(digitsExhausted, {
      ...digitsExhausted,
      pairB: '01',
      pairA: '00',
    }),
    true,
  );
  assert.throws(
    () =>
      validateLayerStateAllocations(
        { ...beforeNews, merged: '9' },
        { ...beforeNews, merged: '9', competing: '9' },
      ),
    /next free token 00/,
  );
  assert.throws(
    () => validateLayerStateAllocations({ future: '00' }, { future: '01' }),
    /changed or removed/,
  );
  assert.throws(
    () => validateLayerStateAllocations({ retired: '00' }, { newcomer: '00' }),
    /changed or removed/,
  );
  assert.throws(
    () =>
      validateLayerStateRegistry([
        ...LAYER_STATE_REGISTRY,
        LAYER_STATE_REGISTRY[0],
      ]),
    /Duplicate layer-state id/,
  );
  assert.throws(
    () =>
      validateLayerStateRegistry(
        [{ id: 'future-layer', token: '000', disposition: 'enabled-only' }],
        { 'future-layer': '000' },
      ),
    /Invalid layer-state token reservation/,
  );
  assert.throws(
    () =>
      validateLayerStateRegistry(
        [{ id: 'future-layer', token: 'a', disposition: 'enabled-only' }],
        { 'future-layer': 'a' },
      ),
    /Legacy layer-state token is immutable/,
  );
  assert.throws(
    () =>
      validateLayerStateRegistry(
        [{ id: 'flights', token: '0', disposition: 'enabled-only' }],
        { flights: '0' },
      ),
    /Legacy layer-state token is immutable/,
  );

  const manager = new DataLayerManager({});
  manager.register(fakeLayer('earthquakes'));
  assert.throws(
    () => manager.register(fakeLayer('earthquakes')),
    /Duplicate data-layer id/,
  );
  await assert.rejects(
    manager.restoreLayerState('earthquakes', { enabled: true }),
    /finalized/,
  );
  assert.throws(() => manager.finalizeRegistrations([]), /registry mismatch/);
  assert.throws(
    () =>
      manager.finalizeRegistrations([
        { id: 'earthquakes', disposition: 'default' },
      ]),
    /Invalid layer serialization disposition/,
  );
  assert.equal(
    manager.finalizeRegistrations([
      { id: 'earthquakes', disposition: 'enabled-only' },
    ]),
    true,
  );
  assert.throws(() => manager.register(fakeLayer('radio')), /finalized/);
  assert.throws(
    () => manager.registerForQa(fakeLayer('radio')),
    /not authorized/,
  );
  const qaManager = new DataLayerManager({}, { allowQaRegistration: true });
  qaManager.register(fakeLayer('earthquakes'));
  qaManager.finalizeRegistrations([
    { id: 'earthquakes', disposition: 'enabled-only' },
  ]);
  qaManager.registerForQa(fakeLayer('radio'));
  assert.equal(qaManager.layers.has('radio'), true);
  assert.equal(await qaManager.unregisterForQa('radio'), true);
  assert.equal(qaManager.layers.has('radio'), false);
});

test('unknown enabled-layer tokens reject the payload instead of becoming an empty set', () => {
  assert.equal(
    decodeLayerStateParams(new URLSearchParams('v=2&l=unknown')),
    null,
  );
  assert.equal(
    decodeLayerStateParams(new URLSearchParams('v=2&l=c.unknown')),
    null,
  );
});

test('Nepal event and locator have distinct enabled-only share tokens', () => {
  const decoded = decodeLayerStateParams(new URLSearchParams('v=2&l=h.z'));
  assert.deepEqual(decoded.enabledLayerIds, [
    'bhote-koshi-2026',
    'bhote-koshi-locator',
  ]);
  assert.ok(encode(decoded).includes('l=h.z'));
});

test('Radio genre ids with spaces and ampersands round-trip through v2', () => {
  for (const filter of ['genre:hip hop', 'genre:r&b']) {
    const state = normalizeLayerState({
      enabledLayerIds: ['radio'],
      options: { radio: { filter, volume: 0.5 } },
    });
    const decoded = decodeLayerStateParams(new URLSearchParams(encode(state)));
    assert.equal(decoded.options.radio.filter, filter);
  }
});

test('absent share payload restores local state without rewriting it', async () => {
  const local = createDefaultLayerState();
  local.enabledLayerIds = ['earthquakes', 'radio'];
  local.options.radio = { filter: 'talk', volume: 0.42 };
  const storage = memoryStorage(serializeStoredLayerState(local));
  const manager = productionManager();
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage,
  });
  const results = await coordinator.start();
  assert.equal(coordinator.source, 'local');
  assert.equal(manager.isEnabled('earthquakes'), true);
  assert.equal(manager.isEnabled('radio'), true);
  assert.deepEqual(manager.getLayerParams('radio'), {
    filter: 'talk',
    volume: 0.42,
    selectedStationId: 'private-station',
    audioState: 'playing',
    voiceDucked: true,
  });
  assert.equal(
    results.every((result) => result.persistenceWrite === false),
    true,
  );
  assert.deepEqual(storage.writes, []);
  coordinator.destroy();
});

test('historical share payload suppresses unrelated local layer preferences', async () => {
  const local = createDefaultLayerState();
  local.enabledLayerIds = ['traffic', 'radio'];
  const storage = memoryStorage(serializeStoredLayerState(local));
  const manager = productionManager();
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage,
  });
  await coordinator.start({ allowLocalState: false });
  assert.equal(coordinator.source, 'legacy-share');
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, []);
  assert.equal(manager.getEnabledLayerIds().size, 0);
  assert.deepEqual(storage.writes, []);
  coordinator.destroy();
});

test('later explicit visibility during delayed restore wins for that layer only', async () => {
  const gate = deferred();
  const manager = productionManager();
  const storage = memoryStorage();
  const state = createDefaultLayerState();
  state.enabledLayerIds = ['radio', 'earthquakes'];
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage,
    restoreGate: gate.promise,
  });
  const restore = coordinator.start({ shareLayerState: state });
  await manager.setEnabled('radio', false, { origin: 'user' });
  gate.resolve();
  const results = await restore;
  assert.equal(manager.isEnabled('radio'), false);
  assert.equal(manager.isEnabled('earthquakes'), true);
  assert.equal(
    results.find((result) => result.layerId === 'radio').cancellationReason,
    'superseded',
  );
  assert.equal(storage.writes.length, 1);
  coordinator.destroy();
});

test('share restore waits for a superseding same-target visibility successor', async () => {
  const firstUpdateStarted = deferred();
  const releaseFirstUpdate = deferred();
  const secondUpdateStarted = deferred();
  const releaseSecondUpdate = deferred();
  let updateCount = 0;
  const manager = productionManager({
    radio: {
      update: async () => {
        updateCount += 1;
        if (updateCount === 1) {
          firstUpdateStarted.resolve();
          await releaseFirstUpdate.promise;
        } else if (updateCount === 2) {
          secondUpdateStarted.resolve();
          await releaseSecondUpdate.promise;
        }
        return true;
      },
    },
  });
  const state = createDefaultLayerState();
  state.enabledLayerIds = ['radio'];
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage: memoryStorage(),
  });

  let restoreSettled = false;
  const restore = coordinator
    .start({ shareLayerState: state })
    .then((result) => {
      restoreSettled = true;
      return result;
    });
  await firstUpdateStarted.promise;
  let successorSettled = false;
  const explicitOn = manager
    .setEnabled('radio', true, { origin: 'user' })
    .then((result) => {
      successorSettled = true;
      return result;
    });
  releaseFirstUpdate.resolve();
  await secondUpdateStarted.promise;
  await Promise.resolve();
  assert.equal(
    restoreSettled,
    false,
    'aggregate must wait for the authoritative successor',
  );
  assert.equal(successorSettled, false);

  releaseSecondUpdate.resolve();
  assert.equal(await explicitOn, true);
  const results = await restore;
  const radio = results.find((result) => result.layerId === 'radio');
  assert.equal(radio.cancellationReason, 'superseded');
  assert.equal(radio.successorEnabled, true);
  assert.equal(radio.authoritativeIntentEpoch, radio.successorIntentEpoch);
  assert.equal(radio.authoritativeEnabled, true);
  assert.equal(radio.succeeded, true);
  assert.equal(
    manager.getLayerLifecycleState('radio').lifecycleState,
    'enabled',
  );
  coordinator.destroy();
});

test('share restore waits for a superseding opposite-target visibility successor', async () => {
  const updateStarted = deferred();
  const releaseUpdate = deferred();
  const disableStarted = deferred();
  const releaseDisable = deferred();
  const manager = productionManager({
    radio: {
      update: async () => {
        updateStarted.resolve();
        await releaseUpdate.promise;
        return true;
      },
      disable: async () => {
        disableStarted.resolve();
        await releaseDisable.promise;
        return true;
      },
    },
  });
  const state = createDefaultLayerState();
  state.enabledLayerIds = ['radio'];
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage: memoryStorage(),
  });

  let restoreSettled = false;
  const restore = coordinator
    .start({ shareLayerState: state })
    .then((result) => {
      restoreSettled = true;
      return result;
    });
  await updateStarted.promise;
  const explicitOff = manager.setEnabled('radio', false, { origin: 'user' });
  releaseUpdate.resolve();
  await disableStarted.promise;
  await Promise.resolve();
  assert.equal(
    restoreSettled,
    false,
    'aggregate must wait for the OFF successor to settle',
  );

  releaseDisable.resolve();
  assert.equal(await explicitOff, true);
  const results = await restore;
  const radio = results.find((result) => result.layerId === 'radio');
  assert.equal(radio.cancellationReason, 'superseded');
  assert.equal(radio.successorEnabled, false);
  assert.equal(radio.authoritativeIntentEpoch, radio.successorIntentEpoch);
  assert.equal(radio.authoritativeEnabled, false);
  assert.equal(
    radio.succeeded,
    false,
    'the newer OFF must not count as successful shared ON',
  );
  assert.equal(
    manager.getLayerLifecycleState('radio').lifecycleState,
    'disabled',
  );
  coordinator.destroy();
});

test('Radio durable params work before enable and never start playback', () => {
  assert.equal(radioLayer.setParams({ filter: 'news', volume: 0.33 }), true);
  assert.deepEqual(radioLayer.getParams(), { filter: 'news', volume: 0.33 });
  assert.equal(radioLayer.getUIState().audioState, 'stopped');
  assert.equal(radioLayer.getUIState().playingStationId, null);
  radioLayer.setParams({ filter: 'all', volume: 0.8 });
});

test('an oversized enabled-layer field fails closed instead of decoding a prefix', () => {
  assert.equal(
    decodeLayerStateParams(
      new URLSearchParams([
        ['v', '2'],
        ['l', 'f.'.repeat(5_000)],
      ]),
    ),
    null,
  );
});

test('wind stays on speed and independent forecast models round trip', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['wind', 'temperature', 'pressure'],
    options: {
      wind: { model: 'ifs', overlay: 'pressure', units: 'mph', paused: true },
      temperature: { model: 'ifs' },
      pressure: { model: 'gfs' },
    },
  });
  assert.deepEqual(
    decodeLayerStateParams(new URLSearchParams(encode(state))).options.wind,
    { model: 'ifs', overlay: 'speed', units: 'mph', paused: true },
  );
  assert.deepEqual(
    decodeLayerStateParams(new URLSearchParams(encode(state))),
    state,
  );
  const defaults = createDefaultLayerState().options.wind;
  assert.deepEqual(defaults, {
    model: 'gfs',
    overlay: 'speed',
    units: 'km/h',
    paused: false,
  });
  const legacy = decodeLayerStateParams(new URLSearchParams('v=2&l=k'));
  assert.equal(
    legacy.options.wind.overlay,
    'speed',
    'old links retain their authored field',
  );
  assert.equal(
    decodeLayerStateParams(
      new URLSearchParams(encode(createDefaultLayerState())),
    ).options.wind.overlay,
    'speed',
    'wind speed is always enabled',
  );
  const old = normalizeLayerState({ options: { wind: { model: 'ifs' } } });
  assert.deepEqual(old.options.wind, { ...defaults, model: 'ifs' });
  const invalid = normalizeLayerState({
    options: {
      wind: {
        model: 'unknown',
        overlay: 'clouds',
        units: '<script>',
        paused: 'yes',
      },
    },
  });
  assert.deepEqual(invalid.options.wind, defaults);
});

test('observed weather round trips product and presets without persisting historical playback', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['weather-radar', 'weather-satellite'],
    options: {
      'weather-radar': { opacity: 'light', play: true },
      'weather-satellite': {
        product: 'clouds',
        opacity: 'light',
        infrared: 'filtered',
        step: -1,
      },
    },
  });
  const params = new URLSearchParams(encode(state));
  const decoded = decodeLayerStateParams(params);
  assert.deepEqual(decoded, state);
  assert.equal(state.options['weather-satellite'].product, 'clouds');
  assert.equal(state.options['weather-satellite'].opacity, 'strong');
  assert.equal(state.options['weather-satellite'].infrared, 100);
  assert.equal(Object.hasOwn(state.options['weather-radar'], 'play'), false);
});

test('retired EUMETSAT selections migrate to NOAA locally and in long-form share links', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['weather-satellite'],
    options: { 'weather-satellite': { product: 'clouds-eumetsat' } },
  });
  assert.equal(state.options['weather-satellite'].product, 'clouds');
  assert.equal(
    parseStoredLayerState(serializeStoredLayerState(state)).options[
      'weather-satellite'
    ].product,
    'clouds',
  );
  const encoded = new URLSearchParams(encode(state));
  assert.equal(
    decodeLayerStateParams(encoded).options['weather-satellite'].product,
    'clouds',
  );
  assert.equal(
    decodeLayerStateParams(new URLSearchParams('v=2&l=o&lo=o.p.e')).options[
      'weather-satellite'
    ].product,
    'clouds',
  );
});

test('satellite filter strengths and legacy mode codes restore as Clouds only', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['weather-satellite'],
    options: { 'weather-satellite': { infrared: 53, opacity: 'light' } },
  });
  const params = encodeLayerStateParams(
    new URLSearchParams([['v', '2']]),
    state,
  );
  assert.deepEqual(decodeLayerStateParams(params), state);
  assert.equal(state.options['weather-satellite'].infrared, 100);
  assert.equal(state.options['weather-satellite'].opacity, 'strong');
  for (const [legacy, expected] of [
    ['f', 100],
    ['a', 100],
    ['0', 100],
    ['53', 100],
  ]) {
    const decoded = decodeLayerStateParams(
      new URLSearchParams(`v=2&l=o&lo=o.i.${legacy}`),
    );
    assert.equal(decoded.options['weather-satellite'].infrared, expected);
  }
  for (const [legacy, expected] of [
    ['filtered', 100],
    ['full', 100],
  ]) {
    const normalized = normalizeLayerState({
      enabledLayerIds: ['weather-satellite'],
      options: { 'weather-satellite': { infrared: legacy } },
    });
    assert.equal(normalized.options['weather-satellite'].infrared, expected);
  }
  const invalid = normalizeLayerState({
    enabledLayerIds: ['weather-satellite'],
    options: { 'weather-satellite': { infrared: 101 } },
  });
  assert.equal(invalid.options['weather-satellite'].infrared, 100);
});

test('retired satellite region and opacity selections restore as Global and Vivid', () => {
  const expected = { product: 'clouds', opacity: 'strong', infrared: 100 };
  assert.deepEqual(
    createDefaultLayerState().options['weather-satellite'],
    expected,
  );
  assert.deepEqual(
    normalizeLayerState({
      options: {
        'weather-satellite': { product: 'clouds-regional', opacity: 'light' },
      },
    }).options['weather-satellite'],
    expected,
  );
  for (const query of ['v=2&l=o', 'v=2&l=o&lo=o.p.r_o.o.l']) {
    const restored = decodeLayerStateParams(new URLSearchParams(query));
    assert.deepEqual(restored.options['weather-satellite'], expected);
    assert.deepEqual(
      decodeLayerStateParams(new URLSearchParams(encode(restored))),
      restored,
    );
  }
});

test('satellite saved filter settings migrate to Clouds only and round trip', () => {
  for (const [infrared, expected] of [
    ['full', 100],
    ['filtered', 100],
    [53, 100],
    [undefined, 100],
    ['invalid', 100],
  ]) {
    const state = normalizeLayerState({
      enabledLayerIds: ['weather-satellite'],
      options: {
        'weather-satellite': {
          infrared,
          product: 'clouds',
          step: -1,
          play: true,
        },
      },
    });
    assert.deepEqual(
      decodeLayerStateParams(new URLSearchParams(encode(state))),
      state,
    );
    assert.equal(state.options['weather-satellite'].infrared, expected);
    assert.equal(
      Object.hasOwn(state.options['weather-satellite'], 'step'),
      false,
    );
    assert.equal(
      Object.hasOwn(state.options['weather-satellite'], 'play'),
      false,
    );
  }
});

// Recent Imagery (`1`): the box travels as four integers at degrees × 100000,
// the two days as product letter + compact date, the split as a percent.
const imageryOptions = (lo) =>
  decodeLayerStateParams(
    new URLSearchParams([
      ['v', '2'],
      ['l', '1'],
      ['lo', lo],
    ]),
  ).options['recent-imagery'];

test('recent-imagery rejects impossible days and out-of-range edges instead of rolling or clamping them', () => {
  for (const bad of [
    'S20260230',
    'L20261301',
    'S20260900',
    'X20260918',
    's20260918',
    'S2026091',
    'S30:2026-09-18',
  ])
    assert.equal(imageryOptions(`1.a.${bad}`).a, null, bad);
  assert.equal(
    imageryOptions('1.b.S20240229').b,
    'S30:2024-02-29',
    'a real leap day',
  );
  assert.equal(imageryOptions('1.b.S20230229').b, null);
  const mixed = imageryOptions('1.a.S20260230_1.b.V20260921_1.p.80');
  assert.deepEqual(
    [mixed.a, mixed.b, mixed.split],
    [null, 'VIIRS:2026-09-21', 80],
  );
  for (const bad of [
    '1.w.18000001',
    '1.n.8505111',
    '1.s.-8505111',
    '1.w.1.5',
    '1.w.abc',
    '1.w.1234567890',
  ]) {
    const field = { w: 'west', s: 'south', n: 'north' }[bad.split('.')[1]];
    assert.equal(imageryOptions(bad)[field], null, bad);
  }
  assert.equal(imageryOptions('1.w.18000000').west, 18000000);
  assert.equal(imageryOptions('1.p.101').split, 50);
  assert.equal(imageryOptions('1.m.1').mode, 1);
  for (const bad of ['1.m.3', '1.m.-1', '1.m.x'])
    assert.equal(imageryOptions(bad).mode, 0, bad);
  assert.deepEqual(
    normalizeLayerState({
      enabledLayerIds: ['recent-imagery'],
      options: {
        'recent-imagery': {
          a: 'S30:2026-02-30',
          b: ' L30:2026-09-10 ',
          split: 150,
          west: 'abc',
          north: -8505110,
        },
      },
    }).options['recent-imagery'],
    {
      west: null,
      south: null,
      east: null,
      north: -8505110,
      a: null,
      b: 'L30:2026-09-10',
      mode: 0,
      split: 50,
      viirs: false,
    },
  );
  // An oversized payload fails closed at the shared 512-character cap.
  const long = '1.a.S20260918_'.repeat(40);
  assert.ok(imageryOptions(long.slice(0, 512)));
  assert.equal(
    decodeLayerStateParams(
      new URLSearchParams([
        ['v', '2'],
        ['l', '1'],
        ['lo', long.slice(0, 513)],
      ]),
    ),
    null,
  );
});

test('the recent-imagery split is share-link only: never stored locally, and a stored value reads as the default', () => {
  const state = createDefaultLayerState();
  state.enabledLayerIds = ['recent-imagery'];
  state.options['recent-imagery'] = {
    a: 'S30:2026-09-18',
    split: 8,
    viirs: true,
  };
  assert.ok(encode(state).includes('1.p.8'));
  const stored = JSON.parse(serializeStoredLayerState(state)).o[
    'recent-imagery'
  ];
  assert.deepEqual(
    [stored.split, stored.a, stored.viirs],
    [50, 'S30:2026-09-18', true],
  );
  const previous = JSON.stringify({
    v: 2,
    l: ['recent-imagery'],
    o: { 'recent-imagery': { split: 8 } },
  });
  assert.equal(
    parseStoredLayerState(previous).options['recent-imagery'].split,
    50,
  );
});

test('retired shipwreck state is discarded without reusing its published token', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['shipwrecks', 'air-quality'],
    options: { shipwrecks: { period: [1900, 1945] } },
  });
  assert.deepEqual(state.enabledLayerIds, ['air-quality']);
  assert.equal(state.options.shipwrecks, undefined);
  assert.equal(LAYER_STATE_TOKEN_RESERVATIONS.shipwrecks, '01');
  assert.equal(REGISTERED_LAYER_IDS.includes('shipwrecks'), false);
  assert.equal(decodeLayerStateParams(new URLSearchParams('v=2&l=01')), null);
});

test('retired wildlife state is discarded without reusing its published token', () => {
  const state = normalizeLayerState({
    enabledLayerIds: ['wildlife-sightings', 'weather-satellite'],
    options: { 'wildlife-sightings': { confirmed: true, taxa: 'whales' } },
  });
  assert.deepEqual(state.enabledLayerIds, ['weather-satellite']);
  assert.equal(state.options['wildlife-sightings'], undefined);
  assert.equal(LAYER_STATE_TOKEN_RESERVATIONS['wildlife-sightings'], '9');
  assert.equal(decodeLayerStateParams(new URLSearchParams('v=2&l=9')), null);
});

test('retired drone restrictions keeps digit 8 reserved and rejects old URLs', () => {
  assert.equal(LAYER_STATE_TOKEN_RESERVATIONS['drone-airspace'], '8');
  assert.equal(decodeLayerStateParams(new URLSearchParams('v=2&l=8.2')), null);
});

test('regional weather and fire layers are discarded without freeing published tokens', () => {
  const ids = ['weather-lightning', 'fire-perimeters'];
  const state = normalizeLayerState({
    enabledLayerIds: [...ids, 'weather-satellite'],
    options: { 'weather-lightning': { opacity: 'strong' } },
  });
  assert.deepEqual(state.enabledLayerIds, ['weather-satellite']);
  assert.equal(state.options['weather-lightning'], undefined);
  assert.equal(LAYER_STATE_TOKEN_RESERVATIONS['weather-lightning'], 'l');
  assert.equal(LAYER_STATE_TOKEN_RESERVATIONS['fire-perimeters'], '2');
  assert.ok(ids.every((id) => !REGISTERED_LAYER_IDS.includes(id)));
  assert.equal(decodeLayerStateParams(new URLSearchParams('v=2&l=l.2')), null);
});

test('GNSS interference uses digit 3 without colliding with other digit tokens', () => {
  const decoded = decodeLayerStateParams(new URLSearchParams('v=2&l=3.1'));
  assert.deepEqual(decoded.enabledLayerIds, [
    'gnss-integrity',
    'recent-imagery',
  ]);
  assert.equal(
    LAYER_STATE_REGISTRY.find(({ id }) => id === 'gnss-integrity').token,
    '3',
  );
  assert.deepEqual(
    decodeLayerStateParams(new URLSearchParams(encode(decoded))),
    decoded,
  );
});

/** Street Level options decoded from a v2 link with these `lo` assignments. */
function streetLevelOptions(lo) {
  const params = new URLSearchParams([
    ['v', '2'],
    ['l', '0'],
  ]);
  if (lo) params.set('lo', lo);
  return decodeLayerStateParams(params).options['street-level'];
}

test('Street Level: every option round-trips through a share link and stored state', () => {
  const state = createDefaultLayerState();
  state.enabledLayerIds = ['street-level'];
  state.options['street-level'] = {
    mapillary: false,
    providerSwitches: '',
    pano: 'flat',
    sinceDays: MAX_SINCE_DAYS,
  };
  const decoded = decodeLayerStateParams(new URLSearchParams(encode(state)));
  assert.deepEqual(decoded.options['street-level'], {
    mapillary: false,
    providerSwitches: '',
    pano: 'flat',
    sinceDays: MAX_SINCE_DAYS,
  });
  assert.deepEqual(
    parseStoredLayerState(serializeStoredLayerState(state)).options[
      'street-level'
    ],
    state.options['street-level'],
  );
});

test('Street Level: the link codec accepts exactly the windows the filter keeps', () => {
  // A window past MAX_SINCE_DAYS reads as "any date".
  assert.equal(
    streetLevelOptions(`0.s.${MAX_SINCE_DAYS}`).sinceDays,
    MAX_SINCE_DAYS,
  );
  assert.equal(streetLevelOptions(`0.s.${MAX_SINCE_DAYS + 1}`).sinceDays, 0);
  // Every SINCE slider stop survives, the LAST 10 YEARS one included.
  for (const { days } of SINCE_STOPS)
    assert.equal(streetLevelOptions(`0.s.${days}`).sinceDays, days);
  assert.equal(streetLevelOptions('0.s.3652').sinceDays, 3652);
});

test('Street Level: a link without the provider switches keeps Mapillary on and Street View off', () => {
  assert.deepEqual(streetLevelOptions(''), {
    mapillary: true,
    providerSwitches: '',
    pano: 'all',
    sinceDays: 0,
  });
  // Street View rides the shared provider-switch field, off unless lit.
  assert.equal(streetLevelOptions('0.r.google-1').providerSwitches, 'google-1');
  assert.equal(
    createDefaultLayerState().options['street-level'].providerSwitches,
    '',
  );
  assert.equal(streetLevelOptions('0.p.f').mapillary, true);
  assert.equal(streetLevelOptions('0.m.0').mapillary, false);
  assert.equal(
    createDefaultLayerState().options['street-level'].mapillary,
    true,
  );
});

test('explicit provider switches reach durable state without adopting unrelated live switches', () => {
  const manager = new DataLayerManager({});
  const providers = new Map([
    ['mapillary', true],
    ['alpha', true],
    ['beta', true],
  ]);
  const filter = { pano: 'all', sinceDays: 0 };
  for (const id of REGISTERED_LAYER_IDS) {
    manager.register(
      id === 'street-level'
        ? {
            ...fakeLayer(id),
            getParams: () => encodeParams({ providers, filter }),
            setParams(params) {
              const decoded = decodeParams(params, {
                providerIds: providers.keys(),
                filter,
              });
              for (const [id, on] of decoded.providers) providers.set(id, on);
              return true;
            },
          }
        : fakeLayer(id),
    );
  }
  manager.finalizeRegistrations(LAYER_STATE_REGISTRY);
  const storage = memoryStorage();
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage,
  });
  try {
    providers.set('beta', false); // Passive state does not belong to the next action.
    assert.equal(
      manager.setLayerParams(
        'street-level',
        { alpha: false },
        { origin: 'user' },
      ),
      true,
    );
    let saved = parseStoredLayerState(storage.getItem(LAYER_STATE_STORAGE_KEY));
    assert.equal(saved.options['street-level'].providerSwitches, 'alpha-0');
    const shared = decodeLayerStateParams(new URLSearchParams(encode(saved)));
    const restored = decodeParams(shared.options['street-level'], {
      providerIds: ['beta', 'alpha'],
      filter,
    });
    assert.deepEqual([...restored.providers], [['alpha', false]]);
    manager.setLayerParams('street-level', { beta: true }, { origin: 'user' });
    saved = parseStoredLayerState(storage.getItem(LAYER_STATE_STORAGE_KEY));
    assert.equal(
      saved.options['street-level'].providerSwitches,
      'alpha-0*beta-1',
    );
    manager.setLayerParams(
      'street-level',
      { alpha: true },
      { origin: 'local-restore' },
    );
    saved = parseStoredLayerState(storage.getItem(LAYER_STATE_STORAGE_KEY));
    assert.equal(
      saved.options['street-level'].providerSwitches,
      'alpha-0*beta-1',
    );
  } finally {
    coordinator.destroy();
  }
});

for (const view of ['aqi', 'PM2.5', 'PM10', 'O3', 'NO2', 'SO2', 'CO']) {
  test(`air-quality view round-trips through a share token: ${view}`, () => {
    const state = normalizeLayerState({
      enabledLayerIds: ['air-quality'],
      options: { 'air-quality': { view } },
    });
    assert.deepEqual(state.options['air-quality'], { view });
    assert.deepEqual(
      decodeLayerStateParams(new URLSearchParams(encode(state))),
      state,
    );
  });
}

test('the plain token 4 opens the layer on the US AQI', () => {
  const decoded = decodeLayerStateParams(new URLSearchParams('v=2&l=4'));
  assert.deepEqual(decoded.enabledLayerIds, ['air-quality']);
  assert.deepEqual(decoded.options['air-quality'], { view: 'aqi' });
  // Retired selectors and unknown views fall back to the default view.
  assert.deepEqual(
    normalizeLayerState({
      enabledLayerIds: ['air-quality'],
      options: {
        'air-quality': { provider: 'national', parameter: 'CO2', view: 'CO2' },
      },
    }).options['air-quality'],
    { view: 'aqi' },
  );
});

function enabledLayerParam(sink) {
  return new URLSearchParams(encode(sink.provider())).get('l');
}

/** Active Fires options decoded from a v2 link with these `lo` assignments. */
function firmsOptions(lo) {
  const params = new URLSearchParams([
    ['v', '2'],
    ['l', 'w'],
  ]);
  if (lo) params.set('lo', lo);
  return decodeLayerStateParams(params).options['local-firms'];
}

test('Active Fires: the codec accepts whole megawatts in bounds and the three confidence codes', () => {
  // The codec spells its bounds out (it runs in isolation in the ledger
  // tests); they must stay the layer's.
  assert.deepEqual([...FIRMS_CONFIDENCE_MODES], ['all', 'nominal', 'high']);
  assert.equal(firmsOptions('w.f.300').minFrp, 300);
  assert.equal(firmsOptions(`w.f.${MIN_FRP_MW_MAX}`).minFrp, MIN_FRP_MW_MAX);
  assert.equal(
    firmsOptions(`w.f.${MIN_FRP_MW_MAX + 1}`).minFrp,
    0,
    'out of bounds → default',
  );
  assert.equal(firmsOptions('w.f.-5').minFrp, 0);
  assert.equal(
    firmsOptions('w.f.2.5').minFrp,
    0,
    'a third segment is rejected',
  );
  assert.equal(firmsOptions('w.c.a').confidence, 'all');
  assert.equal(firmsOptions('w.c.n').confidence, 'nominal');
  assert.equal(firmsOptions('w.c.h').confidence, 'high');
  assert.equal(
    firmsOptions('w.c.x').confidence,
    'all',
    'unknown code → default',
  );
  assert.deepEqual(firmsOptions('w.c.n_w.f.5'), {
    minFrp: 5,
    confidence: 'nominal',
  });
});

// An application built without a layer (a smaller catalog) receives a link or
// saved state from a build that has it: the layer is neither restored nor
// stored nor carried into the links this application shares.
function managerWithout(withheld) {
  const manager = new DataLayerManager({});
  for (const id of REGISTERED_LAYER_IDS)
    if (!withheld.includes(id)) manager.register(fakeLayer(id));
  manager.finalizeRegistrations(
    LAYER_STATE_REGISTRY.filter(({ id }) => !withheld.includes(id)),
  );
  return manager;
}

test('an application with every layer registered keeps every requested layer', async () => {
  const coordinator = new LayerStateCoordinator(
    productionManager(),
    shareSink(),
    { storage: memoryStorage() },
  );
  const incoming = createDefaultLayerState();
  incoming.enabledLayerIds = ['earthquakes', 'traffic'];
  await coordinator.start({ shareLayerState: incoming });
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, [
    'earthquakes',
    'traffic',
  ]);
  coordinator.destroy();
});

test('start layers turn on when nothing names any, and are never written as the user choice', async () => {
  const storage = memoryStorage();
  const manager = productionManager();
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage,
  });
  const results = await coordinator.start({
    allowLocalState: false,
    startLayerIds: ['earthquakes', 'traffic', 'not-a-layer'],
  });
  assert.equal(coordinator.source, 'start');
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, [
    'earthquakes',
    'traffic',
  ]);
  assert.equal(manager.isEnabled('earthquakes'), true);
  assert.equal(manager.isEnabled('traffic'), true);
  assert.equal(
    results.every((result) => result.persistenceWrite === false),
    true,
  );
  assert.deepEqual(storage.writes, []);
  coordinator.destroy();
});

test('a shared layer payload wins over start layers', async () => {
  const manager = productionManager();
  const coordinator = new LayerStateCoordinator(manager, shareSink(), {
    storage: memoryStorage(),
  });
  const shared = createDefaultLayerState();
  shared.enabledLayerIds = ['radio'];
  await coordinator.start({
    shareLayerState: shared,
    allowLocalState: false,
    startLayerIds: ['earthquakes'],
  });
  assert.equal(coordinator.source, 'share');
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, ['radio']);
  assert.equal(manager.isEnabled('earthquakes'), false);
  coordinator.destroy();
});

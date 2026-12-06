import assert from 'node:assert/strict';
import test from 'node:test';
import { LocationNavigation } from './locationNavigation.js';
import { LayerBindings } from './layerBindings.js';
import { bindRenderer } from '../render/rendererOf.js';
import { worldClock } from '../time/worldClock.js';
import { applicationPinia } from './vueRuntime.js';
import { useLightningLegendStore } from './stores/lightningLegend.js';
import { useMapLegendsStore } from './stores/mapLegends.js';

function replaceWindow(t, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
}

function location(t, { homeView = null, geolocation = null } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  replaceWindow(t, { setTimeout });
  const calls = [];
  const flights = [];
  let hooks;
  const owner = new LocationNavigation({
    homeView,
    geolocation,
    viewer: {
      camera: {
        cancelFlight() {},
        lookAtTransform() {},
        positionCartographic: { latitude: 0, longitude: 0, height: 20000000 },
      },
    },
    services: {
      OrbitController: class {
        stop() {
          calls.push('orbit-stop');
        }
      },
      GLOBE_VIEW: { heightM: 20000000 },
      flyToGlobeView(_viewer, callbacks) {
        hooks = callbacks;
        calls.push(
          callbacks.view
            ? `fly ${callbacks.view.lat},${callbacks.view.lon}`
            : 'fly here',
        );
        return {};
      },
      flyToLandmark(_viewer, lat, lon, options) {
        flights.push({ lat, lon, options });
        return { targetPosition: { x: 1, y: 2, z: 3 } };
      },
      interruptCameraMotion() {},
      militaryAwarenessLayer: {},
      satellitesLayer: {},
      rocketLaunchesLayer: {},
      trafficLayer: {
        beginWorldJump() {
          calls.push('begin');
        },
        endWorldJump() {
          calls.push('end');
        },
      },
    },
    elements: {},
    navigation: { _navigationGeneration: 0 },
    readCockpit: () => null,
    operations: {
      _beginDeferredNavigation() {
        return ++this.navigation._navigationGeneration;
      },
      _publishLocateBusy(busy) {
        calls.push(['locating', busy]);
      },
      _showToast(message) {
        calls.push(['toast', message]);
      },
      _stampNavigation() {},
      _updateTrafficSyncChip() {},
      _runExplicitNavigation(_noun, run) {
        return run();
      },
    },
  });
  return { owner, calls, flights, readHooks: () => hooks };
}

test('My Location requests permission only on demand, ignores duplicate requests and flies to valid zero coordinates', async (t) => {
  let success;
  let requests = 0;
  const { owner, calls, flights } = location(t, {
    geolocation: {
      getCurrentPosition(onSuccess, _onError, options) {
        requests++;
        success = onSuccess;
        assert.ok(options.timeout > 0);
      },
    },
  });
  assert.equal(requests, 0);
  const pending = owner.goToCurrentLocation();
  await owner.goToCurrentLocation();
  assert.equal(requests, 1);
  assert.deepEqual(calls, [['locating', true]]);
  success({ coords: { latitude: 0, longitude: 0 } });
  await pending;
  assert.equal(flights.length, 1);
  assert.equal(flights[0].lat, 0);
  assert.equal(flights[0].lon, 0);
  assert.equal(flights[0].options.pitch, -90);
  assert.deepEqual(owner._currentTarget, { x: 1, y: 2, z: 3 });
  assert.deepEqual(calls.filter(Array.isArray), [
    ['locating', true],
    ['locating', false],
  ]);
  flights[0].options.onComplete();
  owner.destroy();
});

for (const [code, message] of [
  [
    1,
    'Location access denied. Allow location access in your browser and try again.',
  ],
  [2, 'Unable to determine your location. Please try again.'],
  [3, 'Location request timed out. Please try again.'],
]) {
  test(`My Location reports geolocation error ${code} and permits retry`, async (t) => {
    let requests = 0;
    const { owner, calls, flights } = location(t, {
      geolocation: {
        getCurrentPosition(_success, failure) {
          requests++;
          failure({ code });
        },
      },
    });
    await owner.goToCurrentLocation();
    assert.ok(calls.some((call) => call[0] === 'toast' && call[1] === message));
    assert.deepEqual(calls.at(-1), ['locating', false]);
    assert.equal(flights.length, 0);
    await owner.goToCurrentLocation();
    assert.equal(requests, 2);
    owner.destroy();
  });
}

test('My Location explains unsupported or insecure browsers without starting navigation', async (t) => {
  const { owner, calls } = location(t);
  await owner.goToCurrentLocation();
  assert.deepEqual(calls, [
    [
      'toast',
      'Location requires HTTPS or localhost and a browser that supports geolocation.',
    ],
  ]);
  assert.equal(owner._navigationGeneration, 0);
  owner.destroy();
});

for (const disposed of [false, true]) {
  test(`My Location ignores a result after ${disposed ? 'disposal' : 'newer navigation'}`, async (t) => {
    let success;
    const { owner, flights, calls } = location(t, {
      geolocation: {
        getCurrentPosition(onSuccess) {
          success = onSuccess;
        },
      },
    });
    const pending = owner.goToCurrentLocation();
    if (disposed) owner.destroy();
    else owner.navigation._navigationGeneration++;
    success({ coords: { latitude: 12, longitude: 34 } });
    await pending;
    assert.equal(flights.length, 0);
    assert.equal(
      calls.some((call) => call[0] === 'toast'),
      false,
    );
    owner.destroy();
  });
}

test('My Location rejects invalid coordinates instead of moving the camera', async (t) => {
  const { owner, flights, calls } = location(t, {
    geolocation: {
      getCurrentPosition(success) {
        success({ coords: { latitude: 91, longitude: NaN } });
      },
    },
  });
  await owner.goToCurrentLocation();
  assert.equal(flights.length, 0);
  assert.ok(calls.some((call) => call[0] === 'toast'));
  assert.deepEqual(calls.at(-1), ['locating', false]);
  owner.destroy();
});

test('shell disposal settles a pending globe reset once and revokes its timeout', async (t) => {
  const { owner, calls, readHooks } = location(t);
  const pending = owner.resetToGlobeView();
  assert.equal(owner.resetToGlobeView(), pending);
  owner.destroy();
  assert.equal((await pending).cancelled, true);
  const after = [...calls];
  readHooks().onComplete();
  t.mock.timers.tick(10000);
  owner.destroy();
  assert.deepEqual(calls, after);
  assert.equal(calls.filter((c) => c === 'end').length, 1);
  assert.equal((await owner.resetToGlobeView()).cancelled, true);
});

test('the logo goes live and flies to the home view, replacing a globe reset under way', async (t) => {
  const { owner, calls, readHooks } = location(t, {
    homeView: { lon: -82.5, lat: 35, height: 23000000 },
  });
  worldClock.seek(Date.now() - 3 * 3600 * 1000);
  assert.equal(worldClock.isLive(), false);
  const reset = owner.resetToGlobeView();
  const home = owner.returnToStart();
  assert.notEqual(home, reset);
  assert.equal((await reset).cancelled, true);
  assert.equal(worldClock.isLive(), true);
  assert.deepEqual(
    calls.filter((c) => c.startsWith('fly')),
    ['fly here', 'fly 35,-82.5'],
  );
  readHooks().onComplete();
  assert.equal((await home).cancelled, false);
  assert.equal((await home).heightKm, 23000);
  owner.destroy();
});

test('world jump completion cannot revive navigation after shell disposal', (t) => {
  const { owner, calls } = location(t);
  let complete;
  owner._flyWithTransition(true, ({ onStart, onComplete }) => {
    onStart();
    complete = onComplete;
  });
  owner.destroy();
  const after = [...calls];
  complete();
  t.mock.timers.tick(10000);
  assert.deepEqual(calls, after);
  assert.equal(calls.filter((c) => c === 'end').length, 1);
});

function bindings(t) {
  replaceWindow(t, new EventTarget());
  const events = [];
  const controls = {
    hud: { attachDataManager() {} },
    _contextControls: { connect() {} },
    _cctvControls: { connect() {} },
    _radioControls: { connect() {} },
    _streetLevelControls: {
      connects: 0,
      connect() {
        this.connects += 1;
      },
    },
  };
  const owner = new LayerBindings({
    viewer: {},
    services: {},
    readControls: () => controls,
    feedback: {},
    shareRestoration: { connect() {} },
    operations: {
      _updateTrafficSyncChip() {},
      _updateGlobalLoadingFeedback() {},
      _syncContextDataManager() {},
    },
  });
  function manager(id, directions = true) {
    return {
      layers: new Map(
        directions
          ? [
              [
                'directions',
                {
                  module: {
                    attachShellServices(value) {
                      events.push([id, value ? 'attach' : 'detach']);
                    },
                  },
                },
              ],
            ]
          : [],
      ),
      subscribe() {
        events.push([id, 'subscribe']);
        return () => events.push([id, 'unsubscribe']);
      },
    };
  }
  return { owner, manager, events, controls };
}

test('manager replacement releases Directions even when the new manager has no route layer', (t) => {
  const { owner, manager, events } = bindings(t);
  owner.attachDataManager(manager('old'));
  owner.attachDataManager(manager('new', false));
  assert.deepEqual(events, [
    ['old', 'subscribe'],
    ['old', 'attach'],
    ['old', 'unsubscribe'],
    ['new', 'subscribe'],
    ['old', 'detach'],
  ]);
  owner.stop();
  owner.disconnect();
  assert.deepEqual(events.at(-1), ['new', 'unsubscribe']);
  const count = events.length;
  owner.attachDataManager(manager('late'));
  owner.stop();
  owner.disconnect();
  assert.equal(events.length, count);
});

test('attaching the manager reconnects Street Level, so its switch-on requests reach the panel', (t) => {
  const { owner, manager, controls } = bindings(t);
  owner.attachDataManager(manager('first'));
  assert.equal(controls._streetLevelControls.connects, 1);
  owner.stop();
  owner.disconnect();
});

test('elevation map legends follow library-layer visibility, feed errors and manager replacement', (t) => {
  const { owner, manager } = bindings(t);
  const store = useMapLegendsStore(applicationPinia());
  const id = 'library:mapterhorn-terrain';
  const mapLegend = {
    kind: 'elevation',
    title: 'Terrain relief',
    stops: [{ label: 'Below 250 m', color: '#fee1d6' }],
  };
  const row = {
    id,
    name: 'Terrain relief',
    enabled: true,
    lifecycleState: 'enabled',
    stats: { count: 1 },
  };
  let notify, activity;
  const live = {
    layers: new Map([
      [
        id,
        {
          module: {
            libraryEntryId: 'mapterhorn-terrain',
            getRowControls: () => ({ mapLegend }),
          },
        },
      ],
    ]),
    getAll: () => (live.layers.has(id) ? [row] : []),
    subscribe(callback) {
      notify = callback;
      return () => {
        notify = null;
      };
    },
    subscribeActivity(callback) {
      activity = callback;
      return () => {
        activity = null;
      };
    },
  };
  t.after(() => {
    owner.stop();
    owner.disconnect();
  });
  owner.attachDataManager(live);
  assert.deepEqual(store.legends, [
    {
      ...mapLegend,
      id,
      categorical: true,
      units: '',
      unitsVerbatim: false,
      feedState: 'nominal',
    },
  ]);
  row.enabled = false;
  notify({ type: 'visibility', layerId: id });
  assert.deepEqual(store.legends, []);
  row.enabled = true;
  row.stats = { count: 0, error: 'tiles unavailable' };
  activity({ type: 'panel', layerId: id });
  assert.deepEqual(store.legends, []);
  row.stats = { count: 1 };
  activity({ type: 'panel', layerId: id });
  assert.equal(store.legends.length, 1);
  const removedLayer = live.layers.get(id);
  live.layers.delete(id);
  activity({ type: 'registrations', layerId: id });
  assert.deepEqual(store.legends, []);
  live.layers.set(id, removedLayer);
  notify({});
  assert.equal(store.legends.length, 1);
  owner.attachDataManager(manager('replacement'));
  assert.deepEqual(store.legends, []);
  assert.equal(notify, null);
  assert.equal(activity, null);
  owner.disconnect();
  assert.equal(store.legends, null);
});

test('all descriptor palettes reach the map corner and per-layer changes preserve other legends and ordering', (t) => {
  const { owner } = bindings(t);
  const store = useMapLegendsStore(applicationPinia());
  const ids = [
    'wind',
    'weather-radar',
    'air-quality',
    'weather-cyclones',
    'local-firms',
    'fire-perimeters',
    'gnss-integrity',
    'rail',
    'drone-airspace',
    'shipwrecks',
    'lib-palette',
    'future-colour-layer',
  ];
  const rows = ids.map((id) => ({
    id,
    name: id,
    enabled: true,
    lifecycleState: 'enabled',
    stats: { count: 1 },
  }));
  const controls = new Map(
    ids.map((id) => [
      id,
      {
        legend: [
          {
            label: 'Low',
            color: '#abcdef',
            count: 1,
            blurb: 'Source description',
          },
        ],
      },
    ]),
  );
  controls.set('wind', {
    summary: { label: 'Wind speed', units: 'km/h' },
    legend: [
      { label: '0', color: '#000000' },
      { label: '108+', color: '#ffffff' },
    ],
  });
  const calls = new Map();
  let activity;
  const live = {
    layers: new Map(
      ids.map((id) => [
        id,
        {
          module: {
            getRowControls() {
              calls.set(id, (calls.get(id) ?? 0) + 1);
              return controls.get(id);
            },
          },
        },
      ]),
    ),
    getAll: () => rows,
    subscribe: () => () => {},
    subscribeActivity(callback) {
      activity = callback;
      return () => {
        activity = null;
      };
    },
  };
  t.after(() => {
    owner.stop();
    owner.disconnect();
  });
  rows.find((row) => row.id === 'gnss-integrity').stats.fallback = true;
  owner.attachDataManager(live);
  assert.deepEqual(
    store.legends.map((legend) => legend.id),
    ids,
  );
  assert.equal(store.legends[0].categorical, false);
  assert.equal(store.legends[0].units, 'km/h');
  assert.equal(
    store.legends.find((legend) => legend.id === 'gnss-integrity').feedState,
    'fallback',
  );
  assert.deepEqual(
    store.legends[1].stops,
    controls.get('weather-radar').legend,
  );
  controls.set('wind', {
    summary: { label: 'Air temperature · 2 m', units: '°C' },
    legend: [
      { label: '-40', color: '#000000' },
      { label: '50+', color: '#ffffff' },
    ],
  });
  activity({ type: 'params-settled', layerId: 'wind' });
  assert.equal(store.legends[0].title, 'Air temperature · 2 m');
  assert.equal(store.legends[0].units, '°C');
  assert.deepEqual(
    store.legends.map((legend) => legend.id),
    ids,
  );
  assert.equal(calls.get('wind'), 2);
  for (const id of ids.slice(1)) assert.equal(calls.get(id), 1);
  const future = rows.at(-1);
  future.stats = { count: 1, stale: true };
  activity({ type: 'panel', layerId: future.id });
  assert.equal(store.legends.at(-1).feedState, 'stale');
  future.stats = { sourceUnavailable: true };
  activity({ type: 'panel', layerId: future.id });
  assert.equal(
    store.legends.some((legend) => legend.id === future.id),
    false,
  );
  controls.set('wind', { legend: [] });
  activity({ type: 'panel', layerId: 'wind' });
  assert.equal(
    store.legends.some((legend) => legend.id === 'wind'),
    false,
  );
});

test('lightning map legend follows enable, metadata, manager replacement and disconnect', (t) => {
  const { owner, manager } = bindings(t);
  const store = useLightningLegendStore(applicationPinia());
  let enabled = false;
  let notify;
  let activity;
  let stats = {};
  let lifecycleState = 'disabled';
  let mapLegend = { stops: [{ label: '1', color: '#ffffff' }], units: 'u' };
  const live = {
    layers: new Map([
      [
        'weather-lightning',
        { module: { getRowControls: () => ({ mapLegend }) } },
      ],
    ]),
    isEnabled: (id) => id === 'weather-lightning' && enabled,
    getAll: () => [
      {
        id: 'weather-lightning',
        name: 'Lightning density',
        enabled,
        lifecycleState,
        stats,
      },
    ],
    subscribeActivity(callback) {
      activity = callback;
      return () => {
        activity = null;
      };
    },
    subscribe(callback) {
      notify = callback;
      return () => {
        notify = null;
      };
    },
  };
  t.after(() => {
    owner.stop();
    owner.disconnect();
  });
  owner.attachDataManager(live);
  assert.equal(store.legend, null);
  enabled = true;
  lifecycleState = 'enabled';
  notify({});
  assert.deepEqual(store.legend, mapLegend);
  for (const unavailable of [
    { sourceUnavailable: true },
    { error: 'Feed unavailable', count: 0 },
    { status: 'unavailable' },
    { loading: true },
  ]) {
    stats = unavailable;
    activity({ type: 'panel', layerId: 'weather-lightning' });
    assert.equal(store.legend, null);
    stats = {};
    activity({ type: 'panel', layerId: 'weather-lightning' });
    assert.deepEqual(store.legend, mapLegend);
  }
  lifecycleState = 'disabling';
  notify({});
  assert.equal(store.legend, null);
  lifecycleState = 'enabled';
  notify({});
  mapLegend = { ...mapLegend, units: 'source units' };
  notify({});
  assert.equal(store.legend.units, 'source units');
  enabled = false;
  notify({});
  assert.equal(store.legend, null);
  enabled = true;
  notify({});
  owner.attachDataManager(manager('replacement', false));
  assert.equal(store.legend, null);
  assert.equal(notify, null);
  assert.equal(activity, null);
  owner.attachDataManager(live);
  assert.deepEqual(store.legend, mapLegend);
  owner.disconnect();
  assert.equal(store.legend, null);
  assert.equal(activity, null);
});

test('camera-entry listeners are removed before any asynchronous layer cleanup', (t) => {
  const { owner } = bindings(t);
  let changes = 0;
  let trackedCallback;
  // What the camera follows changes through its port's followChanged.
  owner.viewer = {};
  bindRenderer(owner.viewer, {
    camera: {
      followed: null,
      on(event, callback) {
        if (event !== 'followChanged') return () => {};
        trackedCallback = callback;
        return () => {
          changes += 1;
        };
      },
    },
  });
  owner._stampNavigation = () => {
    changes += 100;
  };
  owner.observeCamera();
  owner.stop();
  trackedCallback({});
  owner.stop();
  assert.equal(changes, 1);
});

test('weather shell supplies live imagery hosts to wind and observations and releases them', (t) => {
  const { owner } = bindings(t);
  let host = { collection: {}, kind: 'tileset' };
  owner.services.imageryHost = () => host;
  const attached = new Map();
  const ids = [
    'wind',
    'weather-radar',
    'weather-satellite',
    'weather-lightning',
  ];
  owner.attachDataManager({
    layers: new Map(
      ids.map((id) => [
        id,
        {
          module: {
            attachShellServices(services) {
              attached.set(id, services);
            },
          },
        },
      ]),
    ),
    subscribe: () => () => {},
  });
  for (const id of ids) assert.equal(attached.get(id).imageryHost(), host);
  host = { collection: null, kind: 'none' };
  for (const id of ids) assert.equal(attached.get(id).imageryHost(), host);
  owner.disconnect();
  for (const id of ids) assert.equal(attached.get(id), null);
});

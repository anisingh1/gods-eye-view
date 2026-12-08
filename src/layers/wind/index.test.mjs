import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindLayer, formatWindValidTime, windStats } from './index.js';
import { useWindInspectionStore } from '../../ui/stores/windInspection.js';
import { applicationPinia } from '../../ui/vueRuntime.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { bindRenderer } from '../../render/rendererOf.js';

const snapshot = (model) => ({
  model,
  grid: { nx: 2, ny: 2 },
  cycle: { runIso: '2026-09-14T12:00:00Z', validIso: '2026-09-14T18:00:00Z' },
});
function harness(feed, diagnostics = {}, options = {}) {
  const calls = [];
  const rendering = Object.fromEntries(
    ['attach', 'start', 'stop', 'clear', 'destroy', 'setField'].map((name) => [
      name,
      (...args) => calls.push([name, ...args]),
    ]),
  );
  rendering.getDiagnostics = () => diagnostics;
  const layer = createWindLayer({
    feed,
    createRendering: () => rendering,
    ...options,
  });
  layer.init({ container: {} });
  layer.enable();
  return { layer, calls };
}
test('forecast valid time and source age stay distinct', () => {
  assert.equal(formatWindValidTime('invalid'), null);
  assert.equal(
    formatWindValidTime('2026-01-05T06:30:00Z'),
    '2026-01-05 06:30 UTC',
  );
  assert.equal(
    windStats(snapshot('gfs')).lastUpdate,
    Date.parse('2026-09-14T12:00:00Z'),
  );
});
test('switching models clears old data and ignores an abort-insensitive late source', async () => {
  const pending = [];
  const { layer, calls } = harness({
    getSnapshot: (args) =>
      new Promise((resolve) => pending.push({ ...args, resolve })),
  });
  const first = layer.update();
  layer.setParams({ model: 'ifs' });
  await Promise.resolve();
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(layer.getStats().count, 0);
  assert.equal(layer.getStats().model, 'IFS');
  pending[0].resolve(snapshot('gfs'));
  await first;
  assert.equal(calls.filter(([name]) => name === 'setField').length, 0);
  pending[1].resolve(snapshot('ifs'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls.find(([name]) => name === 'setField')[1].model, 'ifs');
  assert.match(
    layer.getRowControls().info,
    /IFS forecast[\s\S]*Valid: 2026-09-14 18:00 UTC[\s\S]*Issued: 2026-09-14 12:00 UTC/,
  );
  layer.destroy();
});
test('external and owned cancellation both cancel source work; queued switches stop on disable', async () => {
  let signal;
  const { layer } = harness({
    getSnapshot: (args) => {
      signal = args.signal;
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve(snapshot('gfs')), {
          once: true,
        }),
      );
    },
  });
  const external = new AbortController();
  const update = layer.update(null, { signal: external.signal });
  layer.disable();
  assert.equal(signal.aborted, true);
  assert.equal(external.signal.aborted, false);
  assert.equal(await update, false);
  layer.enable();
  const other = layer.update(null, { signal: external.signal });
  external.abort();
  assert.equal(signal.aborted, true);
  await other;
  layer.setParams({ model: 'ifs' });
  layer.disable();
  await Promise.resolve();
  assert.equal(layer.getStats().loading, false);
  layer.destroy();
});

const complete = (model, extra = {}) => ({
  ...snapshot(model),
  grid: { nx: 2, ny: 2, lo1: 0, la1: 90, dx: 180, dy: 180 },
  u: new Float32Array(4).fill(4),
  v: new Float32Array(4).fill(3),
  ...extra,
});
test('temperature and pressure own their models, fields and point values independently of Wind', async () => {
  const requests = [];
  const options = [];
  const feed = {
    async getSnapshot(args) {
      requests.push(args);
      return complete(args.model, {
        scalar: {
          kind: args.overlay,
          units: args.overlay === 'temperature' ? '°C' : 'hPa',
          values: new Float32Array(4).fill(
            args.overlay === 'temperature' ? 23 : 1013,
          ),
        },
      });
    },
  };
  const temperature = harness(
    feed,
    {},
    {
      field: 'temperature',
      createRendering(spec) {
        options.push(spec);
        return {
          attach() {},
          setOptions() {},
          start() {},
          stop() {},
          clear() {},
          setField() {},
          destroy() {},
        };
      },
    },
  ).layer;
  const pressure = harness(feed, {}, { field: 'pressure' }).layer;
  await Promise.all([temperature.update(), pressure.update()]);
  assert.deepEqual(
    requests.map(({ overlay }) => overlay),
    ['temperature', 'pressure'],
  );
  assert.equal(options[0].flow, false);
  assert.equal(options[0].fieldKind, 'temperature');
  assert.match(temperature.getValueAt(0, 0).value, /^23\.0\s°C$/);
  assert.match(pressure.getValueAt(0, 0).value, /^1013\.0\shPa$/);
  for (const layer of [temperature, pressure]) {
    assert.deepEqual(
      layer.getRowControls().chips.map(({ label }) => label),
      ['GFS', 'ECMWF'],
    );
    assert.deepEqual(
      layer.getRowControls().summary.settings.map(({ id }) => id),
      ['model'],
    );
    assert.deepEqual(layer.getRowControls().summary.actions, []);
  }
  assert.equal(
    temperature.getRowControls().summary.label,
    'Air temperature · 2 m',
  );
  assert.equal(pressure.getRowControls().summary.label, 'Sea-level pressure');
  assert.deepEqual(temperature.getParams(), { model: 'gfs' });
  temperature.setParams({ model: 'ifs', overlay: 'pressure' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(temperature.getParams(), { model: 'ifs' });
  assert.deepEqual(pressure.getParams(), { model: 'gfs' });
  assert.equal(requests.at(-1).overlay, 'temperature');
  temperature.disable();
  assert.equal(temperature.getValueAt(0, 0), null);
  assert.match(pressure.getValueAt(0, 0).value, /^1013\.0\shPa$/);
  temperature.destroy();
  pressure.destroy();
});

test('current city readings are independent of forecast values and clear on disable', async () => {
  const pending = [];
  let current = null;
  const cityTemperatures = {
    sample: () => current,
    load: async () => {},
  };
  const layer = harness(
    {
      getSnapshot: ({ model }) =>
        new Promise((resolve) => pending.push({ model, resolve })),
    },
    {},
    { field: 'temperature', cityTemperatures },
  ).layer;
  let sample;
  const labels = {
    setTemperatureSampler(value) {
      sample = value;
    },
  };
  layer.attachMapLabels(labels);
  assert.equal(
    sample(28.6, 77.2),
    null,
    'no estimate before a forecast grid has loaded',
  );
  current = {
    temperature: 17,
    source: 'OpenWeather Current Weather',
    at: '2026-09-14T18:00:00Z',
  };
  const update = layer.update();
  pending[0].resolve(
    complete('gfs', {
      scalar: {
        kind: 'temperature',
        units: '°C',
        values: new Float32Array(4).fill(23),
      },
    }),
  );
  await update;
  current = null;
  assert.equal(sample(28.6, 77.2).forecast, true);
  assert.match(sample(28.6, 77.2).text, /23.*Forecast/);
  assert.equal(sample(28.6, 77.2).source, 'GFS forecast');
  current = {
    temperature: 17,
    source: 'OpenWeather Current Weather',
    at: '2026-09-14T18:00:00Z',
  };
  assert.match(sample(28.6, 77.2).text, /^17\s°C$/);
  assert.notEqual(sample(28.6, 77.2).forecast, true);
  assert.match(layer.getValueAt(28.6, 77.2).value, /^23\.0\s°C$/);
  assert.equal(sample(28.6, 77.2).at, current.at);
  assert.match(sample(28.6, 77.2).color, /^rgb\(/);
  layer.setParams({ model: 'ifs' });
  assert.match(
    sample(28.6, 77.2).text,
    /^17\s°C$/,
    'current city values do not depend on the forecast model',
  );
  await Promise.resolve();
  pending[1].resolve(
    complete('ifs', {
      scalar: {
        kind: 'temperature',
        units: '°C',
        values: new Float32Array(4).fill(-7),
      },
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(sample(28.6, 77.2).text, /^17\s°C$/);
  current = { ...current, temperature: -0.1 };
  const refresh = layer.update();
  pending[2].resolve(
    complete('ifs', {
      scalar: {
        kind: 'temperature',
        units: '°C',
        values: new Float32Array(4).fill(-0.1),
      },
    }),
  );
  await refresh;
  assert.match(
    sample(28.6, 77.2).text,
    /^0\s°C$/,
    'rounded readings do not display negative zero',
  );
  layer.disable();
  assert.equal(sample, null);
  layer.destroy();
});

test('permanent temperature endpoints agree with city badges without exposing editing controls', async () => {
  let requests = 0;
  let value = -40;
  const { layer, calls } = harness(
    {
      async getSnapshot() {
        requests++;
        return complete('gfs', {
          scalar: {
            kind: 'temperature',
            units: '°C',
            values: new Float32Array(4).fill(value),
          },
        });
      },
    },
    {},
    {
      field: 'temperature',
      cityTemperatures: {
        sample: () => ({
          temperature: value,
          source: 'OpenWeather Current Weather',
        }),
        load: async () => {},
      },
    },
  );
  let sampler;
  layer.attachMapLabels({
    setTemperatureSampler(value) {
      sampler = value;
    },
  });
  await layer.update();
  assert.equal(sampler(0, 0).color, 'rgb(53,23,146)');
  assert.equal(layer.getRowControls().legend[0].color, '#351792');
  assert.equal(layer.getRowControls().legend.at(-1).color, '#850a0a');
  assert.equal(layer.getRowControls().mapLegend?.endpoints, undefined);
  value = 50;
  await layer.update();
  assert.equal(sampler(0, 0).color, 'rgb(133,10,10)');
  assert.match(layer.getValueAt(0, 0).value, /^50\.0\s°C$/);
  assert.equal(requests, 2);
  assert.equal(calls.filter(([name]) => name === 'setField').length, 2);
  layer.destroy();
});

test('only a drawn temperature field suppresses the basemap; failures and disable restore it', async () => {
  const diagnostic = { imageryActive: true, imageryReady: false };
  let changed;
  let unavailable = false;
  const rendering = Object.fromEntries(
    [
      'attach',
      'start',
      'stop',
      'clear',
      'destroy',
      'setField',
      'setOptions',
    ].map((name) => [name, () => {}]),
  );
  rendering.getDiagnostics = () => diagnostic;
  const layer = createWindLayer({
    field: 'temperature',
    feed: {
      getSnapshot: async () =>
        complete('gfs', {
          scalar: {
            kind: 'temperature',
            units: '°C',
            values: new Float32Array(4).fill(22),
          },
          unavailable,
        }),
    },
    createRendering: ({ onStatusChange }) => {
      changed = onStatusChange;
      return rendering;
    },
  });
  const suppressions = [];
  layer.init({ container: {} });
  layer.attachMapStackController({
    setBasemapSuppressed: async (_owner, on) => {
      suppressions.push(on);
    },
  });
  layer.enable();
  await layer.update();
  assert.deepEqual(suppressions, []);
  diagnostic.imageryReady = true;
  changed();
  assert.deepEqual(suppressions, [true]);
  diagnostic.imageryReady = false;
  changed();
  assert.deepEqual(
    suppressions,
    [true],
    'camera/host changes do not flicker the base on',
  );
  diagnostic.imageryError = 'Globe field image unavailable';
  changed();
  assert.deepEqual(suppressions, [true, false]);
  diagnostic.imageryError = null;
  diagnostic.imageryReady = true;
  changed();
  unavailable = true;
  await layer.update();
  assert.deepEqual(suppressions, [true, false, true, false]);
  unavailable = false;
  await layer.update();
  assert.equal(suppressions.at(-1), true);
  layer.disable();
  assert.equal(suppressions.at(-1), false);
  layer.destroy();
});

test('wind always shows speed and retired field selections never download scalar data', async () => {
  const requests = [];
  const { layer } = harness({
    getSnapshot: async (args) => {
      requests.push(args);
      return complete(
        args.model,
        args.overlay === 'pressure'
          ? {
              scalar: {
                kind: 'pressure',
                units: 'hPa',
                values: new Float32Array(4).fill(1013),
              },
            }
          : {},
      );
    },
  });
  await layer.update();
  layer.setParams({ overlay: 'none' });
  layer.setParams({ overlay: 'speed', units: 'mph', paused: true });
  await Promise.resolve();
  assert.equal(requests.length, 1, 'speed/units/pause do not download weather');
  assert.deepEqual(layer.getParams(), {
    model: 'gfs',
    overlay: 'speed',
    units: 'mph',
    paused: true,
  });
  layer.setParams({ overlay: 'pressure' });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].overlay, 'none');
  assert.equal(layer.getStats().overlay, 'speed');
  assert.ok(layer.getRowControls().info.includes('(mph)'));
  layer.setParams({ overlay: 'temperature' });
  assert.equal(layer.getParams().overlay, 'speed');
  layer.destroy();
});
test('local appearance changes preserve an in-flight first load', async () => {
  const requests = [];
  const { layer } = harness({
    getSnapshot: (args) =>
      new Promise((resolve) => requests.push({ ...args, resolve })),
  });
  const first = layer.update();
  layer.setParams({ overlay: 'none' });
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  assert.equal(layer.getStats().loading, true);
  requests[0].resolve(complete('gfs'));
  await first;
  assert.equal(layer.getStats().count, 4);
  assert.equal(layer.getStats().loading, false);
  layer.destroy();
});
test('re-enable and an appearance change cannot reuse a released renderer field', async () => {
  const requests = [];
  const { layer, calls } = harness({
    getSnapshot: (args) =>
      new Promise((resolve) => requests.push({ ...args, resolve })),
  });
  const first = layer.update();
  requests[0].resolve(complete('gfs'));
  await first;
  layer.disable();
  assert.equal(layer.getStats().count, 0);
  layer.enable();
  const second = layer.update();
  layer.setParams({ overlay: 'none' });
  await Promise.resolve();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].signal.aborted, false);
  assert.equal(layer.getStats().loading, true);
  requests[1].resolve(complete('gfs'));
  await second;
  assert.equal(
    calls.filter(([name]) => name === 'setField').length,
    2,
    'new field must reach the cleared renderer',
  );
  assert.equal(layer.getStats().count, 4);
  assert.equal(layer.getStats().loading, false);
  layer.destroy();
});
test('missing pressure data labels its independent layer unavailable', async () => {
  const { layer } = harness(
    {
      getSnapshot: async () =>
        complete('gfs', {
          overlay: 'pressure',
          scalarError: 'Mean sea level pressure field unavailable',
        }),
    },
    {},
    { field: 'pressure' },
  );
  await layer.update();
  assert.equal(layer.getStats().count, 4);
  assert.match(layer.getStats().error, /pressure field unavailable/);
  assert.match(layer.getRowControls().info, /Selected field unavailable/);
  assert.doesNotMatch(layer.getRowControls().info, /wind remains visible/);
  assert.deepEqual(layer.getRowControls().legend, []);
  assert.equal(layer.getValueAt(0, 0), null);
  layer.destroy();
});

test('a pending pressure field does not claim that it is already unavailable', async () => {
  let resolve;
  const { layer } = harness(
    {
      getSnapshot: (args) =>
        args.overlay === 'none'
          ? Promise.resolve(complete('gfs'))
          : new Promise((done) => {
              resolve = done;
            }),
    },
    {},
    { field: 'pressure' },
  );
  const update = layer.update();
  assert.equal(layer.getStats().loading, true);
  assert.doesNotMatch(
    layer.getRowControls().info,
    /Selected field unavailable/,
  );
  resolve(
    complete('gfs', {
      scalarError: 'Mean sea level pressure field unavailable',
    }),
  );
  await update;
  assert.match(layer.getRowControls().info, /Selected field unavailable/);
  layer.destroy();
});
test('an imagery failure appears in status and cannot retain a misleading field legend', async () => {
  const diagnostics = { imageryError: null };
  const { layer } = harness(
    { getSnapshot: async () => complete('gfs') },
    diagnostics,
  );
  await layer.update();
  diagnostics.imageryError = 'Globe field image unavailable';
  assert.equal(layer.getStats().error, 'Globe field image unavailable');
  assert.match(layer.getRowControls().info, /Globe field image unavailable/);
  assert.deepEqual(layer.getRowControls().legend, []);
  layer.destroy();
});
test('renderer readiness pushes fresh loading stats and controls to the displayed row', async () => {
  let ready = false;
  let statusChanged;
  const rendering = {
    attach() {},
    start() {},
    stop() {},
    clear() {},
    destroy() {},
    setField() {},
    getDiagnostics: () => ({
      renderMode: 'gpu-streamlines',
      gpu: { pathCount: 10, ready },
    }),
  };
  const layer = createWindLayer({
    feed: { getSnapshot: async () => snapshot('gfs') },
    createRendering(options) {
      statusChanged = options.onStatusChange;
      return rendering;
    },
  });
  let displayed;
  layer.init(
    { container: {} },
    {
      panel: {
        invalidate() {
          displayed = {
            loading: layer.getStats().loading,
            info: layer.getRowControls().info,
          };
        },
      },
    },
  );
  layer.enable();
  const update = layer.update();
  const loadingInfo = layer.getRowControls().info;
  assert.match(loadingInfo, /Valid: [^\n]+ · loading/);
  await update;
  assert.equal(displayed.loading, true);
  assert.match(displayed.info, /Valid: [^\n]+ · preparing/);
  assert.equal(
    displayed.info.split('\n').length,
    loadingInfo.split('\n').length,
  );
  ready = true;
  statusChanged();
  assert.equal(displayed.loading, false);
  assert.doesNotMatch(displayed.info, / · preparing| · loading/);
  assert.equal(
    displayed.info.split('\n').length,
    loadingInfo.split('\n').length,
  );
  layer.destroy();
});

test('weather summary describes the selected forecast and count remains numeric', async () => {
  const { layer } = harness({ getSnapshot: async () => complete('gfs') });
  await layer.update();
  assert.equal(typeof layer.getStats().count, 'number');
  assert.equal(layer.getStats().countLabel, 'Forecast');
  const summary = layer.getRowControls().summary;
  assert.equal(summary.label, 'Wind speed');
  assert.equal(summary.units, 'km/h');
  assert.match(summary.detail, /GFS forecast.*UTC/);
  assert.equal((summary.detail.match(/UTC/g) || []).length, 1);
  assert.deepEqual(
    layer.getRowControls().chips.map(({ label }) => label),
    ['GFS', 'ECMWF'],
  );
  layer.destroy();
});

test('sample stays fixed across model, field and unit changes; dismissal and disable clear marker', async () => {
  // The marker the scene chrome renders, as the wind layer presents it.
  const marker = () => useWindInspectionStore(applicationPinia()).marker;
  let listener;
  let samples = 0;
  const container = {
    ownerDocument: {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  let center = fromDegrees(0, 0);
  const viewer = {
    container,
    get canvas() {
      return this.scene?.canvas;
    },
    scene: {
      canvas: {
        clientWidth: 800,
        clientHeight: 600,
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
      },
    },
  };
  bindRenderer(viewer, {
    query: {
      pickEllipsoid: () => {
        samples++;
        return center;
      },
      project: () => ({ x: 400, y: 300 }),
      isOccluded: () => false,
    },
    frame: {
      on(phase, fn) {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      requestRender() {},
    },
  });
  const rendering = Object.fromEntries(
    ['attach', 'start', 'stop', 'clear', 'destroy', 'setField'].map((name) => [
      name,
      () => {},
    ]),
  );
  const layer = createWindLayer({
    feed: { getSnapshot: async ({ model }) => complete(model) },
    createRendering: () => rendering,
  });
  layer.init(viewer);
  layer.enable();
  await layer.update();
  layer.setParams({ inspect: true });
  const captured = layer.getRowControls().summary.reading;
  assert.equal(samples, 1);
  const retained = marker().owner;
  layer.setParams({ units: 'mph' });
  assert.ok(marker().owner === retained);
  const changed = layer.getRowControls().summary.reading;
  assert.equal(changed.speed, captured.speed);
  assert.equal(changed.coordinates, captured.coordinates);
  assert.match(changed.wind, /mph/);
  assert.equal(samples, 1, 'units do not resample');
  assert.equal(layer.getRowControls().summary.result.id, 'reading');
  assert.deepEqual(
    layer.getRowControls().summary.settings.map(({ label }) => label),
    ['MODEL'],
  );
  assert.ok(marker());
  assert.equal(typeof listener, 'function');
  center = fromDegrees(70, 20);
  layer.setParams({ overlay: 'speed' });
  assert.equal(
    layer.getRowControls().summary.reading.coordinates,
    captured.coordinates,
  );
  layer.setParams({ model: 'ifs' });
  await new Promise((resolve) => setImmediate(resolve));
  const resampled = layer.getRowControls().summary.reading;
  assert.equal(resampled.coordinates, captured.coordinates);
  assert.equal(resampled.model, 'ECMWF');
  assert.equal(resampled.position, captured.position);
  assert.equal(
    samples,
    1,
    'model and field changes never sample the moved camera',
  );
  assert.match(
    layer.getRowControls().summary.result.lines.find(({ id }) => id === 'meta')
      .text,
    /ECMWF · valid/,
  );
  await layer.update();
  assert.equal(
    layer.getRowControls().summary.reading.coordinates,
    captured.coordinates,
  );
  layer.setParams({ inspect: true });
  assert.equal(
    layer.getRowControls().summary.reading.coordinates,
    '20.00°N · 70.00°E',
  );
  assert.equal(samples, 2, 'the next explicit read samples the new center');
  for (const change of [
    () => layer.setParams({ inspect: false }),
    () => layer.disable(),
  ]) {
    layer.setParams({ inspect: true });
    assert.ok(marker());
    change();
    assert.equal(marker(), null);
    assert.equal(layer.getRowControls().summary.reading, null);
    assert.equal(layer.getRowControls().summary.result, null);
    assert.equal(listener, null);
  }
  layer.destroy();
});

test('observed history labels wind as a forecast without changing its data or parameters', async () => {
  const { createWeatherClock } = await import('../weather/clock.js');
  const clock = createWeatherClock();
  const { world } = clock;
  const createRendering = () => ({
    attach() {},
    start() {},
    stop() {},
    clear() {},
    setField() {},
    setOptions() {},
    getDiagnostics: () => ({}),
    destroy() {},
  });
  const layer = createWindLayer({
    feed: { getSnapshot: async () => snapshot('gfs') },
    clock,
    createRendering,
  });
  let changes = 0;
  layer.init({ container: {} }, { panel: { invalidate: () => changes++ } });
  // The panel reads the row again when the time moves; the layer does not push it.
  assert.equal(layer.panelFollowsTime, true);
  const params = layer.getParams();
  world.seek(Date.parse('2026-09-14T12:00:00.000Z'));
  await Promise.resolve();
  assert.equal(
    layer.getRowControls().summary.status,
    null,
    'history does not mask source status',
  );
  assert.equal(changes, 0, 'a time step is read by the panel, not pushed');
  assert.match(
    layer.getRowControls().info,
    /Forecast · does not follow history/,
  );
  assert.deepEqual(layer.getParams(), params);
  world.goLive();
  await Promise.resolve();
  assert.equal(layer.getRowControls().summary.status, null);
  layer.destroy();
  const before = changes;
  world.seek(Date.parse('2026-09-14T12:00:00.000Z'));
  await Promise.resolve();
  assert.equal(changes, before);
  clock.destroy();
});

test('wind shows only model buttons while keeping its speed legend', async () => {
  let renderMode = 'gpu-streamlines';
  let imageryError = null;
  const layer = createWindLayer({
    feed: { getSnapshot: async () => complete('gfs') },
    createRendering: () => ({
      attach() {},
      start() {},
      clear() {},
      setField() {},
      setOptions() {},
      getDiagnostics: () => ({ renderMode, imageryError }),
      stop() {},
      destroy() {},
    }),
  });
  layer.init({ container: {} });
  layer.enable();
  await layer.update();
  const modelChips = () => layer.getRowControls().chips.map(({ id }) => id);
  assert.equal(layer.getRowControls().readout, true);
  assert.equal(layer.getRowControls().summary.coverage, 'Global · 1° grid');
  assert.deepEqual(modelChips(), ['model-gfs', 'model-ifs']);
  assert.ok(layer.getRowControls().legend.length);
  renderMode = 'canvas-fallback';
  assert.deepEqual(modelChips(), ['model-gfs', 'model-ifs']);
  assert.ok(layer.getRowControls().legend.length);
  imageryError = 'Unavailable';
  assert.deepEqual(layer.getRowControls().legend, []);
  imageryError = null;
  for (const overlay of ['pressure', 'temperature', 'none']) {
    layer.setParams({ overlay });
    assert.equal(layer.getParams().overlay, 'speed');
    assert.deepEqual(modelChips(), ['model-gfs', 'model-ifs']);
  }
  assert.deepEqual(layer.getRowControls().summary.actions, []);
  layer.destroy();
});

test('a parameter replacement during manager enable does not roll the layer back', async () => {
  const { LayerLifecycle } = await import('../../data/lifecycle.js');
  const pending = [];
  const rendering = Object.fromEntries(
    ['attach', 'start', 'stop', 'clear', 'destroy', 'setField'].map((name) => [
      name,
      () => {},
    ]),
  );
  const layer = createWindLayer({
    feed: {
      getSnapshot: (args) =>
        new Promise((resolve) => pending.push({ ...args, resolve })),
    },
    createRendering: () => rendering,
  });
  const manager = new LayerLifecycle({ container: {} });
  manager.register(layer);
  const enabled = manager.setEnabled('wind', true);
  for (let i = 0; i < 20 && !pending.length; i++) await Promise.resolve();
  layer.setParams({ model: 'ifs' });
  await Promise.resolve();
  pending[0].resolve(snapshot('gfs'));
  assert.equal(await enabled, true);
  assert.equal(manager.isEnabled('wind'), true);
  assert.equal(layer.getStats().loading, true);
  pending[1].resolve(snapshot('ifs'));
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(layer.getStats().model, 'IFS');
  assert.equal(layer.getStats().count, 4);
  await manager.destroyAll();
});

test('wind whose source follows the timeline drops the note that it does not follow the timeline', async () => {
  const { createWeatherClock } = await import('../weather/clock.js');
  const { createWorldClock } = await import('../../time/worldClock.js');
  const world = createWorldClock();
  const clock = createWeatherClock({ world });
  const layer = createWindLayer({
    feed: { getSnapshot: async () => snapshot('gfs') },
    clock,
  });
  world.follow('wind');
  world.seek(Date.parse('2026-09-14T12:00:00.000Z'));
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(clock.getState().mode, 'history');
  assert.doesNotMatch(layer.getRowControls().info, /does not follow history/);
  world.follow('wind', false);
  assert.match(
    layer.getRowControls().info,
    /Forecast · does not follow history/,
  );
  layer.destroy();
  clock.destroy();
});

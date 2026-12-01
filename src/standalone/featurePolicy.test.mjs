import '../render/cesium/input.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createStandaloneCatalog } from './catalog.js';
import { createSurfaceServices } from '../app/surfaceServices.js';
import { LayerLifecycle } from '../data/lifecycle.js';
import { coreTools, composeCatalog } from '../tools/index.js';
import { createToolServices } from '../tools/services.js';
import { standaloneVoiceTools } from '../../server/standalone/voiceTools.js';
import { createActionTools } from '../voice/actionSchemas.js';
import { AircraftDisplay } from '../ui/aircraftDisplay.js';
import {
  DISABLED_LAYER_IDS,
  disabledActionReason,
  enabledTools,
  enabledToolServices,
} from '../featurePolicy.js';

test('disabled layers cannot initialize or apply restored parameters, and are absent from discovery', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', () => {
    requests++;
    throw new Error('Disabled features must not fetch');
  });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const catalog = createStandaloneCatalog({
    signal: controller.signal,
    surface: createSurfaceServices({
      terrainSource: { getHeights: async () => [] },
      signal: controller.signal,
      eventTarget: null,
    }),
  });
  const manager = new LayerLifecycle(
    {},
    {
      getSourceAvailability: catalog.getSourceAvailability,
    },
  );
  for (const layer of catalog.layers) manager.register(layer);
  manager.finalizeRegistrations(catalog.metadata);
  const events = [];
  manager.subscribe((event) => events.push(event));
  for (const id of DISABLED_LAYER_IDS) {
    const layer = catalog.get(id);
    t.mock.method(layer, 'init', () => {
      throw new Error(`Unexpected initialization: ${id}`);
    });
    assert.equal(manager.setLayerParams(id, { enabled: true }), false, id);
    for (const origin of ['user', 'voice', 'tool', 'programmatic'])
      assert.equal(await manager.setEnabled(id, true, { origin }), false, id);
    assert.equal(manager.layers.get(id).initialized, false, id);
    assert.equal(manager.isEnabled(id), false, id);
  }
  const visible = manager.getAll().map(({ id }) => id);
  assert.ok(DISABLED_LAYER_IDS.every((id) => !visible.includes(id)));
  for (const id of [
    'street-level',
    'transit',
    'rail',
    'weather-satellite',
    'earthquakes',
  ])
    assert.ok(visible.includes(id), id);
  assert.ok(events.some((event) => event.type === 'params-failed'));
  assert.equal(requests, 0);
});

test('standalone voice excludes removed actions and layer choices without changing reusable schemas', () => {
  const original = createActionTools();
  const tools = standaloneVoiceTools();
  for (const name of [
    'control_cctv',
    'control_cockpit',
    'track_entity',
    'next_satellite_pass',
    'get_bike_share',
    'open_stories',
    'set_hud',
    'set_cyber_sonar',
    'set_post_processing',
  ])
    assert.ok(!tools.some((tool) => tool.name === name), name);
  const choices = tools.find((tool) => tool.name === 'set_layer_visibility')
    .parameters.properties.layerId.enum;
  assert.ok(DISABLED_LAYER_IDS.every((id) => !choices.includes(id)));
  assert.ok(choices.includes('transit'));
  assert.ok(choices.includes('street-level'));
  assert.deepEqual(tools.find((tool) => tool.name === 'set_visual_style')
    .parameters.properties.style.enum, ['normal']);
  for (const style of ['noir', 'retro', 'surveillance', 'thermal', 'anime', 'NVG', 'FLIR', 'Noir']) {
    assert.match(disabledActionReason('set_visual_style', { style }), /disabled/);
    assert.match(disabledActionReason('show_in_gods_eye_view', { view: { style } }), /disabled/);
  }
  assert.ok(original.some((tool) => tool.name === 'control_cctv'));
  assert.match(disabledActionReason('control_cctv', {}), /disabled/);
  assert.match(disabledActionReason('open_stories', {}), /disabled/);
  assert.match(
    disabledActionReason('analyst_query', { layers: ['flights'] }),
    /disabled/,
  );
  assert.match(
    disabledActionReason('show_in_gods_eye_view', {
      view: { follow: { kind: 'satellite', id: '25544' } },
    }),
    /disabled/,
  );
  assert.equal(
    disabledActionReason('show_street_level', { provider: 'kartaview' }),
    null,
  );
});

test('HUD actions and embedded overrides cannot change the fixed Minimal presentation', () => {
  for (const name of ['set_hud', 'set_cyber_sonar'])
    assert.match(disabledActionReason(name, {}), /disabled/);
  for (const hud of [{ variant: 'tactical' }, { variant: 'cyber' }, { visible: false }, { sonar: true }])
    assert.match(disabledActionReason('show_in_gods_eye_view', { view: { hud } }), /disabled/);
  assert.equal(
    disabledActionReason('show_in_gods_eye_view', {
      view: { hud: { variant: 'minimal', visible: true, sonar: false } },
    }),
    null,
  );
});

test('shared transit and rail model controls do not write or restore disabled aircraft settings', () => {
  let published;
  const display = new AircraftDisplay({
    elements: {},
    readDataManager: () => ({
      setLayerParams() {
        assert.fail('Aircraft settings must remain disabled');
      },
    }),
    layout: () => {},
    store: {
      publishModels3d(next) {
        published = next;
      },
    },
  });
  display._setModels3dEnabled(false);
  display._setModels3dMode('all');
  display._syncModels3dFromLayerState({
    options: { flights: { models3d: true, models3dMode: 'proximity' } },
  });
  assert.deepEqual(published, { pressed: false, mode: 'all' });
});

test('agent catalogs cannot query removed services or invoke them from composite tools', async () => {
  let requests = 0;
  const services = enabledToolServices(
    createToolServices({
      appUrl: 'http://localhost:4173',
      fetchImpl: async () => {
        requests++;
        throw new Error('Unexpected request');
      },
    }),
  );
  const catalog = composeCatalog({ tools: enabledTools(coreTools), services });
  for (const name of [
    'find_aircraft',
    'find_vessel',
    'get_recent_launches',
    'find_cctv_cameras',
    'find_alpr_cameras',
    'get_bike_share',
  ]) {
    assert.equal(catalog.get(name), undefined, name);
    await assert.rejects(catalog.call(name, {}), { code: 'unsupported' });
  }
  for (const name of [
    'get_transit_vehicles',
    'get_weather_map',
    'get_recent_imagery',
    'find_infrastructure',
    'show_in_gods_eye_view',
  ])
    assert.ok(catalog.get(name), name);
  assert.equal(
    catalog.get('show_in_gods_eye_view').inputSchema.properties.follow,
    undefined,
  );
  assert.equal(requests, 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FLEET_MODEL_BASE,
  fleetModelSet,
  fleetModelSpec,
  loadFleetModelSet,
  placeScale,
  resetFleetModelSet,
  resolveTransit,
  transitModelSpec,
} from './fleetModels.js';
import { TRANSIT_MODES } from './transitFeeds.js';
import { fleetMesh, readGlb, vertexBounds } from '../testSupport/fleetGlb.mjs';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const DIR = path.join(ROOT, 'public', 'models', 'fleet');
const json = (name) =>
  JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
const catalog = json('catalog.json');
const types = json('types.json');
const set = { catalog, types };

/**
 * Every model the type map names, defaults and fallbacks included.
 * @param {object} types Parsed `types.json`.
 * @returns {Set<string>}
 */
function namedFleetModels(types) {
  const pairs = (map) => Object.values(map).map(([model]) => model);
  const transit = types.transit;
  return new Set([
    ...pairs(transit.modes),
    ...pairs(transit.route_types),
    ...Object.values(transit.rail).flatMap(pairs),
    transit.default[0],
    ...Object.keys(transit.elevation),
  ]);
}

test('every model the type map names is in the catalog, and its file is a GLB on disk', () => {
  for (const name of namedFleetModels(types))
    assert.ok(
      catalog[name],
      `${name}: named by types.json but not in the catalog`,
    );
  assert.equal(catalog.city_bus?.category, 'transit');
  for (const [name, metres] of Object.entries(types.transit.elevation)) {
    assert.ok(catalog[name], name);
    assert.ok(metres > 0, name);
  }
  let total = 0;
  for (const [name, entry] of Object.entries(catalog)) {
    const file = path.join(DIR, entry.file);
    assert.ok(fs.existsSync(file), `${name}: ${entry.file} is missing`);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'glTF', name);
    assert.ok(entry.length > 0, name);
    assert.ok(entry.tris <= 50_000, name);
    total += bytes.length;
  }
  // The set ships with the repository and loads up front: keep it small.
  assert.ok(total < 3 * 1024 * 1024, `fleet GLBs total ${total} bytes`);
});

test('transit bodies mark the share of the route colour they take; other models mark none', () => {
  for (const [name, entry] of Object.entries(catalog)) {
    const { json: gltf } = readGlb(path.join(DIR, entry.file));
    for (const mesh of gltf.meshes)
      for (const primitive of mesh.primitives)
        assert.equal(
          '_TINT' in primitive.attributes,
          entry.category === 'transit',
          name,
        );
    assert.equal(
      fleetModelSpec(set, name, null).tinted,
      entry.category === 'transit',
    );
  }
});

test('every transit mode but unknown draws its own model, and a route type a finer one', () => {
  for (const mode of TRANSIT_MODES.filter((m) => m !== 'unknown')) {
    assert.ok(types.transit.modes[mode], `${mode} has a model`);
    assert.equal(
      resolveTransit(types, { mode }).model,
      types.transit.modes[mode][0],
    );
  }
  for (const [mode, model] of [
    ['trolleybus', 'trolleybus'],
    ['cable_tram', 'cable_tram'],
    ['aerial_lift', 'gondola'],
    ['funicular', 'funicular'],
    ['monorail', 'monorail'],
  ])
    assert.equal(resolveTransit(types, { mode }).model, model, mode);
  // A route type outranks the mode: a coach and a high-speed set are still
  // the bus and rail modes.
  for (const [routeType, mode, model] of [
    [200, 'bus', 'coach'],
    [101, 'rail', 'high_speed'],
    [106, 'rail', 'regional_dmu'],
    [710, 'bus', 'double_decker'],
  ])
    assert.equal(resolveTransit(types, { routeType, mode }).model, model);
  // A type the table lacks falls back to the mode.
  assert.equal(
    resolveTransit(types, { routeType: 300, mode: 'rail' }).model,
    'commuter_emu',
  );
});

test('transit specs: rail category and mode, then route type, then mode, then the default', () => {
  assert.deepEqual(resolveTransit(types, { railCategory: 'national' }), {
    model: 'intercity',
    length: types.transit.rail.national.rail[1],
  });
  assert.equal(
    resolveTransit(types, { railCategory: 'transit', railMode: 'metro' }).model,
    'metro',
  );
  assert.equal(
    resolveTransit(types, { railCategory: 'regional', railMode: 'tram' }).model,
    'light_rail',
  );
  assert.equal(resolveTransit(types, { routeType: 3 }).model, 'city_bus');
  assert.equal(resolveTransit(types, { routeType: '0' }).model, 'tram');
  assert.equal(resolveTransit(types, { routeType: 109 }).model, 'commuter_emu');
  assert.equal(resolveTransit(types, { mode: 'subway' }).model, 'metro');
  assert.equal(resolveTransit(types, { mode: 'ferry' }).model, 'fast_ferry');
  assert.equal(
    resolveTransit(types, { mode: 'unknown' }).model,
    types.transit.default[0],
  );
  const tram = transitModelSpec(set, { mode: 'tram' });
  assert.equal(tram.tinted, true);
  assert.equal(tram.clearanceM, 0);
  assert.ok(Math.abs(tram.length - types.transit.modes.tram[1]) < 1e-9);
  assert.equal(
    transitModelSpec(set, { routeType: 12 }).elevationM,
    types.transit.elevation.monorail,
  );
  assert.equal(
    transitModelSpec(set, { mode: 'gondola' }).elevationM,
    types.transit.elevation.gondola,
  );
  assert.equal(transitModelSpec(set, { mode: 'ferry' }).tinted, false);
});

test('catalog bounds match the GLBs they describe', async () => {
  for (const [name, entry] of Object.entries(catalog)) {
    const { min, max } = vertexBounds(
      (await fleetMesh(path.join(DIR, entry.file))).verts,
    );
    // The catalog is Z up (glTF Y), glTF Z across.
    const tolerance = 0.01 * Math.max(1, entry.length);
    assert.ok(Math.abs(min[0] - entry.min[0]) <= tolerance, `${name} min x`);
    assert.ok(Math.abs(max[0] - entry.max[0]) <= tolerance, `${name} max x`);
    assert.ok(Math.abs(min[1] - entry.min[2]) <= tolerance, `${name} min up`);
    assert.ok(
      Math.abs(-min[1] - entry.clearance) <= tolerance,
      `${name} clearance`,
    );
    assert.ok(
      Math.abs(max[2] - min[2] - (entry.max[1] - entry.min[1])) <= tolerance,
      `${name} beam`,
    );
  }
});

test('the model set loads once, every GLB up front, shared by every layer', async () => {
  resetFleetModelSet();
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    const file = path.join(ROOT, 'public', url.replace(/^\/app/, ''));
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    const bytes = fs.readFileSync(file);
    return {
      ok: true,
      json: async () => JSON.parse(bytes.toString('utf8')),
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
    };
  };
  const resolveAsset = (url) => `/app${url}`;
  const [first, second] = await Promise.all([
    loadFleetModelSet({ resolveAsset, fetchImpl }),
    loadFleetModelSet({ resolveAsset, fetchImpl }),
  ]);
  assert.equal(first, second);
  assert.equal(fleetModelSet(), first);
  assert.equal(first.bytes.size, Object.keys(catalog).length);
  assert.equal(requested.length, Object.keys(catalog).length + 2);
  assert.ok(requested.every((url) => url.startsWith('/app/models/fleet/')));
  assert.ok(first.totalBytes > 0 && Number.isFinite(first.loadMs));
  await loadFleetModelSet({ resolveAsset, fetchImpl });
  assert.equal(requested.length, Object.keys(catalog).length + 2);
  resetFleetModelSet();
});

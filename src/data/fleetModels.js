import { readPartTable } from '../render/modelParts.js';

/** Where the model set is served, relative to the application base. */
export const FLEET_MODEL_BASE = '/models/fleet/';

/**
 * The model for a public transport vehicle: a rail category and mode
 * (`transit`/`local`/`regional`/`national`/`international` × `rail`/`metro`/
 * `tram`), else a GTFS `route_type` (basic 0-12 or extended 100-1507), else a
 * mode name (`bus`, `tram`, `subway`, `rail`, `ferry`, `light_rail`, …),
 * else `transit.default`. Each comes with the length to draw it at.
 * @param {object} types Parsed `types.json`.
 * @param {{railCategory?: string, railMode?: string, routeType?: number|string,
 *   mode?: string}} vehicle
 * @returns {{model: string, length: number|null}}
 */
export function resolveTransit(
  types,
  { railCategory, railMode, routeType, mode } = {},
) {
  const transit = types.transit;
  const rail = railCategory ? transit.rail[railCategory] : null;
  const routeKey =
    routeType === undefined || routeType === null || routeType === ''
      ? null
      : String(Number(routeType));
  const [model, length] =
    (rail && (rail[railMode || 'rail'] ?? rail.rail)) ||
    (routeKey && transit.route_types[routeKey]) ||
    (mode && transit.modes[mode]) ||
    transit.default;
  return { model, length };
}

/**
 * The uniform scale of a model drawn at its vehicle's true length.
 * @param {object} model Catalog entry.
 * @param {number|null} length
 * @returns {[number, number, number]}
 */
export function placeScale(model, length) {
  if (length === null || length === undefined || !(model.length > 0))
    return [1, 1, 1];
  const sx = length / model.length;
  return [sx, sx, sx];
}

/** Half the diagonal of a model's bounds: the radius Cesium bounds it by. */
function boundingRadius(model) {
  const [x0, y0, z0] = model.min;
  const [x1, y1, z1] = model.max;
  return Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
}

/**
 * The drawing of model `name` at `length` metres: what the layers place.
 *
 * `clearanceM` lifts the vehicle's origin above its wheels.
 * `elevationM` lifts a vehicle off the route it follows (a monorail, a
 * gondola). `tinted` models carry the `_TINT` vertex attribute marking where
 * a route colour applies. `nativeRadiusM` (unscaled), `visualCenterNative`
 * and `trailAnchorNative` are raw glTF axes, unscaled.
 * @param {{catalog: object, types: object}} set
 * @param {string} name Catalog model name.
 * @param {number|null} length Metres along the body; null draws it as built.
 * @returns {object}
 */
export function fleetModelSpec(set, name, length) {
  const model = set.catalog[name];
  // Road vehicles in the "other" set are built at their true size.
  const drawnLength = model.category === 'other' ? null : length;
  const scaleXYZ = placeScale(model, drawnLength);
  const elevationM = set.types.transit?.elevation?.[name] || 0;
  return Object.freeze({
    model: name,
    url: FLEET_MODEL_BASE + model.file,
    category: model.category,
    icon: model.icon,
    length: model.length * scaleXYZ[0],
    beam: (model.beam || 0) * scaleXYZ[1],
    scale: scaleXYZ[0],
    scaleXYZ: Object.freeze(scaleXYZ),
    clearanceM: model.clearance * scaleXYZ[2],
    elevationM,
    tinted: model.category === 'transit',
    nativeRadiusM: boundingRadius(model),
    visualCenterNative: CENTRED,
    trailAnchorNative: CENTRED,
    key: `${name}@${scaleXYZ.map((s) => s.toFixed(4)).join('x')}`,
  });
}

const CENTRED = Object.freeze([0, 0, 0]);

/** `resolved` drawn from `set`, its model replaced by `fallback` when the catalog lacks it. */
function specOf(set, resolved, fallback, options) {
  const known = set.catalog[resolved.model] ? resolved : fallback(resolved);
  return fleetModelSpec(set, known.model, known.length, options);
}

/**
 * The model a transit or rail vehicle is drawn with ({@link resolveTransit}).
 * @param {{catalog: object, types: object}} set
 * @param {object} vehicle
 * @returns {object} {@link fleetModelSpec}
 */
export function transitModelSpec(set, vehicle) {
  return specOf(set, resolveTransit(set.types, vehicle), () => ({
    model: set.types.transit.default[0],
    length: set.types.transit.default[1],
  }));
}

/** Each loaded set's part tables by model name (null for a model without one). */
const partTables = new WeakMap();

/**
 * The part table of model `name` in a loaded set, read once from its GLB:
 * which moving parts it has (`render/modelParts.js`); null for a model
 * without one, or whose GLB did not load.
 * @param {{bytes?: Map<string, Uint8Array>}|null|undefined} set
 * @param {string|null|undefined} name
 * @returns {import('../render/modelParts').PartTable|null}
 */
export function fleetPartTable(set, name) {
  const bytes = name ? set?.bytes?.get(name) : undefined;
  if (!bytes) return null;
  let tables = partTables.get(set);
  if (!tables) partTables.set(set, (tables = new Map()));
  if (!tables.has(name)) {
    let table = null;
    try {
      table = readPartTable(bytes);
    } catch {
      // A malformed table: the model draws whole.
    }
    tables.set(name, table);
  }
  return tables.get(name);
}

let loading = null;
let loaded = null;

/**
 * The model set once {@link loadFleetModelSet} has loaded it, else null.
 * @returns {object|null}
 */
export function fleetModelSet() {
  return loaded;
}

/**
 * The load a layer has started (resolving to the set), or null when none
 * has: for a view that needs the set but does not fetch it itself.
 * @returns {Promise<object>|null}
 */
export function fleetModelSetLoading() {
  return loading;
}

/**
 * Fetch the model set once for every layer: `catalog.json`, `types.json` and
 * every GLB the catalog names, all up front, so no model is fetched while a
 * session runs. Resolves to `{catalog, types, bytes, loadMs, totalBytes}`,
 * `bytes` holding each model's GLB by name; a GLB that fails to load is left
 * out (that model then draws nothing and its entities stay icons).
 * @param {{resolveAsset?: (url: string) => string,
 *   fetchImpl?: typeof fetch, now?: () => number}} [options]
 * @returns {Promise<object>}
 */
export function loadFleetModelSet({
  resolveAsset = (url) => url,
  fetchImpl = globalThis.fetch,
  now = () => globalThis.performance?.now?.() ?? Date.now(),
} = {}) {
  if (loading) return loading;
  const started = now();
  const json = async (name) => {
    const response = await fetchImpl(resolveAsset(FLEET_MODEL_BASE + name));
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    return response.json();
  };
  loading = (async () => {
    const [catalog, types] = await Promise.all([
      json('catalog.json'),
      json('types.json'),
    ]);
    const bytes = new Map();
    let totalBytes = 0;
    await Promise.all(
      Object.entries(catalog).map(async ([name, model]) => {
        try {
          const response = await fetchImpl(
            resolveAsset(FLEET_MODEL_BASE + model.file),
          );
          if (!response.ok) return;
          const glb = new Uint8Array(await response.arrayBuffer());
          bytes.set(name, glb);
          totalBytes += glb.byteLength;
        } catch {
          /* that model draws nothing; its entities stay icons */
        }
      }),
    );
    loaded = Object.freeze({
      catalog,
      types,
      bytes,
      loadMs: now() - started,
      totalBytes,
    });
    console.info(
      `[Fleet] ${bytes.size}/${Object.keys(catalog).length} models ` +
        `(${(totalBytes / 1048576).toFixed(2)} MB) loaded in ${Math.round(loaded.loadMs)} ms`,
    );
    return loaded;
  })();
  // A failed catalog load may be retried by the next layer that starts.
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Forget the loaded set (tests). */
export function resetFleetModelSet() {
  loading = null;
  loaded = null;
}

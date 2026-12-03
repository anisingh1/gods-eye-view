/** Speed (m/s) under which a vehicle at a stop is stopped there. */
export const STOPPED_MPS = 0.5;
/** Speeds are rounded to this step (m/s) before they turn wheels. */
export const SPEED_STEP_MPS = 0.5;

/** A wheel's radius (m) where its axle's pivot does not say. */
const DEFAULT_WHEEL_RADIUS_M = 0.4;

const RADIANS_TO_DEGREES = 180 / Math.PI;

/** `value` rounded to `step`. */
const rounded = (value, step) => Math.round(value / step) * step;

/** Each part of `kind` whose name starts with one of `prefixes`. */
function* partsOf(table, kind, prefixes) {
  for (const part of table?.parts ?? [])
    if (part.kind === kind && prefixes.some((p) => part.name.startsWith(p)))
      yield part;
}

/** A state with only the members that name a part; undefined for none. */
function stateOf(spin, deploy) {
  const out = {};
  if (Object.keys(spin).length) out.spin = spin;
  if (Object.keys(deploy).length) out.deploy = deploy;
  return out.spin || out.deploy ? out : undefined;
}

/**
 * A road or rail vehicle's part state, by the rule in the module comment;
 * undefined when it neither moves nor stands at a stop, or its model has no
 * part the rule drives.
 * @param {import('../render/modelParts').PartTable|null|undefined} table
 * @param {{speedMps?: number|null, atStop?: boolean}} vehicle
 * @returns {import('../render/contract/draw').ModelPartState|undefined}
 */
export function groundVehiclePartState(table, { speedMps, atStop }) {
  if (!table) return undefined;
  const speed =
    typeof speedMps === 'number' && Number.isFinite(speedMps)
      ? rounded(Math.max(0, speedMps), SPEED_STEP_MPS)
      : 0;
  const spin = {};
  const deploy = {};
  if (speed > 0)
    for (const part of partsOf(table, 'spin', ['axle'])) {
      const radius =
        part.pivot[1] > 0.05 ? part.pivot[1] : DEFAULT_WHEEL_RADIUS_M;
      // Rolling forward (−X) on the ground turns a wheel about +Z (its left).
      const sign = Math.sign(part.axis?.[2] ?? 0);
      if (sign !== 0)
        spin[part.name] = (sign * speed * RADIANS_TO_DEGREES) / radius;
    }
  if (atStop && speed < STOPPED_MPS)
    for (const part of partsOf(table, 'slide', ['doors']))
      deploy[part.name] = 1;
  return stateOf(spin, deploy);
}

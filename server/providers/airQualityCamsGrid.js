import {
  FIELD_IDS,
  FIELD_MISSING,
  readFieldManifest,
} from '../../src/layers/airQuality/field.js';
import { usAqi } from '../../src/layers/airQuality/usAqi.js';

const HOUR = 3600_000;
export const CAMS_STEPS = Object.freeze(
  Array.from({ length: 9 }, (_, index) => index * 3),
);
const IDS = ['pm25', 'pm10'];
const geometryKey = (region) =>
  JSON.stringify([
    region.width,
    region.height,
    region.lon0,
    region.lat0,
    region.step,
    region.wrap,
  ]);
const usable = (value) => Number.isFinite(value) && value >= 0;

/** A 24-hour mean of three-hour forecasts, linearly interpolated in time. */
function meanDay(history, id, at, cell) {
  let total = 0;
  for (let hour = 24; hour > 0; hour -= 3) {
    const a = history.get(at - hour * HOUR)?.[id]?.[cell];
    const b = history.get(at - (hour - 3) * HOUR)?.[id]?.[cell];
    if (!usable(a) || !usable(b)) return null;
    total += (a + b) / 16;
  }
  return total;
}

/** Native surface PM concentrations in µg/m³; no spatial resampling. */
export function bakeCamsPmField(messages, run) {
  const runMs = Date.parse(run);
  if (!Number.isFinite(runMs) || !messages.length)
    throw new Error('CAMS forecast has no usable run');
  const region = messages[0].region;
  const shape = geometryKey(region);
  const count = region.width * region.height;
  const history = new Map();
  const seen = new Set();
  for (const message of messages) {
    const { id, baseMs, hour, values } = message;
    if (
      !IDS.includes(id) ||
      ![runMs, runMs - 24 * HOUR].includes(baseMs) ||
      !CAMS_STEPS.includes(hour) ||
      geometryKey(message.region) !== shape ||
      values?.length !== count
    )
      throw new Error('CAMS forecast fields do not match the requested run');
    const key = `${baseMs}:${hour}:${id}`;
    if (seen.has(key)) throw new Error('Duplicate CAMS forecast field');
    seen.add(key);
    const at = baseMs + hour * HOUR;
    let held = history.get(at);
    if (!held) history.set(at, (held = {}));
    if (!held[id] || baseMs > held[`${id}Run`]) {
      held[id] = values;
      held[`${id}Run`] = baseMs;
    }
  }
  if (seen.size !== CAMS_STEPS.length * IDS.length * 2)
    throw new Error('CAMS forecast archive is incomplete');

  const scale = { pm25: 20, pm10: 10, o3: 1, no2: 1, so2: 1, co: 1, aqi: 1 };
  for (const id of IDS) {
    let max = 0;
    for (const values of history.values())
      for (const value of values[id])
        if (usable(value)) max = Math.max(max, value);
    if (max * scale[id] >= FIELD_MISSING) scale[id] = (FIELD_MISSING - 1) / max;
  }
  const manifest = readFieldManifest({
    source: 'CAMS global PM forecast; model-derived particulate AQI',
    sourceShort: 'CAMS PM / PM-derived AQI',
    credit: `Contains modified Copernicus Atmosphere Monitoring Service information ${new Date(runMs).getUTCFullYear()}. Neither the European Commission nor ECMWF is responsible for any use that may be made of the information it contains. CC BY 4.0.`,
    run,
    scale,
    availableFields: ['pm25', 'pm10', 'aqi'],
    global: { ...region, steps: CAMS_STEPS },
  });
  const missing = new Uint16Array(count).fill(FIELD_MISSING);
  const steps = CAMS_STEPS.map((hour) => {
    const at = runMs + hour * HOUR;
    const grids = Object.fromEntries(FIELD_IDS.map((id) => [id, missing]));
    for (const id of IDS) {
      const out = new Uint16Array(count);
      const values = history.get(at)[id];
      for (let cell = 0; cell < count; cell++)
        out[cell] = usable(values[cell])
          ? Math.round(values[cell] * scale[id])
          : FIELD_MISSING;
      grids[id] = out;
    }
    const aqi = new Uint16Array(count);
    for (let cell = 0; cell < count; cell++) {
      const pm25 = meanDay(history, 'pm25', at, cell);
      const pm10 = meanDay(history, 'pm10', at, cell);
      const result =
        pm25 === null || pm10 === null ? null : usAqi({ pm25, pm10 });
      if (result && result.index >= FIELD_MISSING)
        throw new Error(
          'CAMS particulate AQI exceeds the field encoding range',
        );
      aqi[cell] = result ? result.index : FIELD_MISSING;
    }
    grids.aqi = aqi;
    return { hour, grids };
  });
  return { manifest, steps };
}

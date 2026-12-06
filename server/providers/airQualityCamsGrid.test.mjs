import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMS_STEPS, bakeCamsPmField } from './airQualityCamsGrid.js';
import { FIELD_MISSING } from '../../src/layers/airQuality/field.js';

const run = '2026-12-05T00:00:00.000Z';
const HOUR = 3600_000;
function messages() {
  return [Date.parse(run) - 24 * HOUR, Date.parse(run)].flatMap((baseMs) =>
    CAMS_STEPS.flatMap((hour) =>
      ['pm25', 'pm10'].map((id) => ({
        baseMs,
        hour,
        id,
        region: {
          width: 4,
          height: 3,
          lon0: 0,
          lat0: 90,
          step: 90,
          wrap: true,
        },
        values: new Float32Array(12).fill(
          id === 'pm10' ? 10 : baseMs === Date.parse(run) ? 16 : 8,
        ),
      })),
    ),
  );
}

test('native PM forecasts preserve the globe grid and derive AQI from a full day, not an instantaneous value', () => {
  const result = bakeCamsPmField(messages(), run);
  assert.equal(result.manifest.global.wrap, true);
  assert.equal(result.manifest.global.width, 4);
  assert.deepEqual(result.manifest.availableFields, ['pm25', 'pm10', 'aqi']);
  assert.equal(result.steps[0].grids.pm25[0] / result.manifest.scale.pm25, 16);
  assert.equal(result.steps[0].grids.aqi[0] / result.manifest.scale.aqi, 47);
  assert.equal(
    result.steps.at(-1).grids.aqi[0] / result.manifest.scale.aqi,
    64,
  );
  assert.equal(
    result.steps[0].grids.o3[0],
    FIELD_MISSING,
    'gas concentrations are never approximated',
  );
});

test('incomplete, duplicate and mismatched native archives reject instead of drawing plausible fallbacks', () => {
  const data = messages();
  assert.throws(() => bakeCamsPmField(data.slice(1), run), /incomplete/);
  assert.throws(() => bakeCamsPmField([...data, data[0]], run), /Duplicate/);
  assert.throws(
    () => bakeCamsPmField([{ ...data[0], hour: 1 }, ...data.slice(1)], run),
    /requested run/,
  );
});

test('missing PM in the averaging window produces a gap rather than a falsely low AQI', () => {
  const data = messages();
  data[0].values[0] = NaN;
  const result = bakeCamsPmField(data, run);
  assert.equal(result.steps[0].grids.aqi[0], FIELD_MISSING);
  assert.notEqual(result.steps.at(-1).grids.aqi[0], FIELD_MISSING);
});

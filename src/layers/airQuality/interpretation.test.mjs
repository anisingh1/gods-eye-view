import test from 'node:test';
import assert from 'node:assert/strict';
import { hourlyBandIndex } from './interpretation.js';

test('pollutant boundaries remain inclusive without rounding down', () => {
  for (const [parameter, limits] of Object.entries({
    'PM2.5': [5, 15, 50, 90, 140],
    PM10: [15, 45, 120, 195, 270],
    NO2: [10, 25, 60, 100, 150],
    O3: [60, 100, 120, 160, 180],
    SO2: [20, 40, 125, 190, 275],
    CO: [4, 7, 10, 35, 100],
  })) {
    for (const [band, value] of limits.entries()) {
      assert.equal(hourlyBandIndex(parameter, value), band);
      assert.equal(hourlyBandIndex(parameter, value + 0.01), band + 1);
    }
  }
});

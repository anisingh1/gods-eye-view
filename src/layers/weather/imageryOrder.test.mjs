import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHER_IMAGERY_Z } from './imageryOrder.js';
import { fakeGlobePort } from '../../testSupport/fakeGlobePort.mjs';
import { HEAT_IMAGERY_Z } from '../firms/heatImagery.js';

test('air quality, wind, infrared and precipitation stay above base imagery, whatever the enable order', () => {
  const globe = fakeGlobePort();
  const add = (name) =>
    globe.imagery.add({
      kind: 'xyz',
      url: `https://${name}.invalid/{z}/{x}/{y}`,
      zOrder: WEATHER_IMAGERY_Z[name],
    });
  const overlay = globe.imagery.add({ kind: 'xyz', url: 'https://o.invalid' });
  const radar = add('radar');
  const wind = add('wind');
  const clouds = add('clouds');
  const eumetsat = add('clouds-eumetsat');
  const field = add('air-quality');
  assert.deepEqual(globe.layers, [
    overlay,
    field,
    wind,
    clouds,
    eumetsat,
    radar,
  ]);
});

test('Active Fires heat, then the global air-quality field, then wind: never a tie', () => {
  const order = [
    HEAT_IMAGERY_Z,
    WEATHER_IMAGERY_Z['air-quality'],
    WEATHER_IMAGERY_Z.wind,
  ];
  for (let i = 1; i < order.length; i++)
    assert.ok(order[i - 1] < order[i], String(order));
  // Whatever the enable order, the port stacks them so.
  const globe = fakeGlobePort();
  const add = (zOrder) =>
    globe.imagery.add({
      kind: 'xyz',
      url: `https://${zOrder}.invalid`,
      zOrder,
    });
  const wind = add(WEATHER_IMAGERY_Z.wind);
  const field = add(WEATHER_IMAGERY_Z['air-quality']);
  const heat = add(HEAT_IMAGERY_Z);
  assert.deepEqual(globe.layers, [heat, field, wind]);
});

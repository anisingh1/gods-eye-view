import assert from 'node:assert/strict';
import test from 'node:test';
import { weatherLook } from './spotConditions.js';

test('an omitted weather code stays unknown while WMO zero means clear', () => {
  assert.equal(weatherLook(null).label, 'Conditions unknown');
  assert.equal(weatherLook(0).label, 'Clear');
});

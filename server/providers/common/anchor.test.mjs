import assert from 'node:assert/strict';
import test from 'node:test';
import { queryAnchor } from './anchor.js';

test('geographic anchors require explicit finite bounded coordinates', () => {
  for (const url of [
    '?lat=1',
    '?lon=1',
    '?lat=&lon=0',
    '?lat=0&lon=',
    '?lat=91&lon=0',
    '?lat=0&lon=-181',
    '?lat=NaN&lon=0',
  ])
    assert.equal(queryAnchor({ url }), null, url);
  assert.deepEqual(queryAnchor({ url: '?lat=0&lon=0' }), {
    latitude: 0,
    longitude: 0,
  });
  assert.deepEqual(queryAnchor({ url: '?lat=-90&lon=180' }), {
    latitude: -90,
    longitude: 180,
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trafficBucketTier } from './trafficPresetStyle.js';

test('trafficBucketTier: flow buckets map to veh_* tiers, sim to veh_nodata, keyless (null) to null', () => {
  assert.equal(trafficBucketTier('jam'), 'veh_jam');
  assert.equal(trafficBucketTier('slow'), 'veh_slow');
  assert.equal(trafficBucketTier('free'), 'veh_free');
  assert.equal(trafficBucketTier('sim'), 'veh_nodata');
  assert.equal(trafficBucketTier(null), null);
  assert.equal(trafficBucketTier(undefined), null);
  assert.equal(trafficBucketTier('garbage'), null);
});

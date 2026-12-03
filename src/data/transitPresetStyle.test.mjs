import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSIT_TIER_KEYS, transitModeTier } from './transitPresetStyle.js';
import { TRANSIT_MODES } from './transitFeeds.js';

test('every mode has its own bracket tier, unknown modes fall to transit_unknown', () => {
  const tiers = new Set();
  for (const mode of TRANSIT_MODES) tiers.add(transitModeTier(mode));
  assert.equal(tiers.size, TRANSIT_MODES.length);
  assert.equal(transitModeTier('spaceship'), 'transit_unknown');
  assert.equal(transitModeTier(undefined), 'transit_unknown');
  assert.deepEqual([...tiers].sort(), [...TRANSIT_TIER_KEYS].sort());
});

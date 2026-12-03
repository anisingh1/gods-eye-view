import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from './index.js';
import { LOCALIZED_LOCALITY } from '../hudLocalityFormat.js';

test('Japanese near-locality keeps the unit case', () => {
  try {
    setLocale('ja');
    assert.equal(
      LOCALIZED_LOCALITY.near({ poi: 'Shibuya', city: 'Tokyo', distKm: 13 }),
      'SHIBUYA（東京）付近 13 km',
    );
  } finally {
    setLocale('en');
  }
});

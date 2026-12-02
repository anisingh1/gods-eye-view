import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SDR_GAIN_DEFAULTS,
  SDR_GAIN_STORAGE_KEY,
  normalizeSdrGain,
  readSdrGainSettings,
  tunerGainValue,
  writeSdrGainSettings,
} from './gain.js';
import { memoryStorage } from '../testSupport/memoryStorage.mjs';

test('AUTO hands gain to the tuner AGC; a step passes through', () => {
  assert.equal(tunerGainValue('auto'), null, 'AUTO hands gain to tuner AGC');
  assert.equal(tunerGainValue(20.7), 20.7);
});

test('requested gains normalize to AUTO or the nearest listed step', () => {
  assert.equal(normalizeSdrGain('AUTO'), 'auto');
  assert.equal(normalizeSdrGain('36.4'), 36.4);
  assert.equal(normalizeSdrGain(21), 20.7);
  assert.equal(normalizeSdrGain(100), 49.6);
  assert.equal(normalizeSdrGain(-3), 0);
  assert.equal(normalizeSdrGain('loud'), null);
  assert.equal(normalizeSdrGain(null), null);
});

test('FM gain persists in storage and survives unavailable storage', () => {
  const storage = memoryStorage();
  assert.deepEqual(readSdrGainSettings(storage), SDR_GAIN_DEFAULTS);
  assert.equal(writeSdrGainSettings(storage, { fm: 28 }), true);
  assert.equal(storage.values.get(SDR_GAIN_STORAGE_KEY), '{"fm":28}');
  assert.deepEqual(readSdrGainSettings(storage), { fm: 28 });

  const corrupt = memoryStorage({ [SDR_GAIN_STORAGE_KEY]: '{not json' });
  assert.deepEqual(readSdrGainSettings(corrupt), SDR_GAIN_DEFAULTS);
  const throwing = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(readSdrGainSettings(throwing), SDR_GAIN_DEFAULTS);
  assert.equal(writeSdrGainSettings(throwing, SDR_GAIN_DEFAULTS), false);
  assert.deepEqual(readSdrGainSettings(null), SDR_GAIN_DEFAULTS);
});

test('stored FM gain survives migration and retired gain settings are discarded', () => {
  const storage = memoryStorage({
    [SDR_GAIN_STORAGE_KEY]: JSON.stringify({ fm: 36.4, adsb: 20.7 }),
  });
  const settings = readSdrGainSettings(storage);
  assert.deepEqual(settings, { fm: 36.4 });
  assert.equal(writeSdrGainSettings(storage, settings), true);
  assert.deepEqual(JSON.parse(storage.values.get(SDR_GAIN_STORAGE_KEY)), {
    fm: 36.4,
  });
});

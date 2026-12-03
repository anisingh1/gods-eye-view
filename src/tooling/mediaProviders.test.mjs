import assert from 'node:assert/strict';

import test from 'node:test';

import { rmSync } from 'node:fs';

import { radioBrowserProxy } from '../../server/providers/radio.js';

import { localProviderPlugins } from '../../server/providers/local.js';

import { makeFixtureRoot } from './fixtureRoot.mjs';

const nominatimStorageDir = await makeFixtureRoot('gev-media-composition-');

test.after(() => rmSync(nominatimStorageDir, { recursive: true, force: true }));

test('composition creates exactly one radio provider without acquisition', (t) => {
  t.mock.method(globalThis, 'fetch', () => {
    throw Error('composition must not fetch');
  });
  const plugins = localProviderPlugins({ nominatimStorageDir });
  for (const factory of [radioBrowserProxy]) {
    assert.equal(plugins.filter((p) => p.name === factory().name).length, 1);
  }
});

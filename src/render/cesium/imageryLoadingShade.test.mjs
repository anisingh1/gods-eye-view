import assert from 'node:assert/strict';
import test from 'node:test';
import { createImageryLoadingShade } from './imageryLoadingShade.js';

test('loading shade follows opacity without rebuilding and is released on map switches and disable', () => {
  const shade = createImageryLoadingShade(assert.fail);
  const google = {};
  const next = {};
  shade.sync(google, 0.9);
  const first = google.customShader;
  shade.sync(google, 0.85);
  assert.equal(google.customShader, first);
  assert.equal(first.uniforms.u_loadingNightOpacity.value, 0.85);
  shade.sync(next, 0.9);
  assert.equal(google.customShader, undefined);
  assert.equal(first.isDestroyed(), true);
  const second = next.customShader;
  shade.sync(next, 0);
  assert.equal(next.customShader, undefined);
  assert.equal(second.isDestroyed(), true);
  shade.destroy();
});

test('foreign shaders are preserved and conflicts are reported once', () => {
  const errors = [];
  const shade = createImageryLoadingShade((error) => errors.push(error));
  const google = {};
  shade.sync(google, 0.9);
  const owned = google.customShader;
  const other = {};
  google.customShader = other;
  shade.sync(google, 0.9);
  shade.sync(google, 0.9);
  assert.equal(owned.isDestroyed(), true);
  assert.equal(google.customShader, other);
  assert.equal(errors.length, 1);
  shade.destroy();
  assert.equal(google.customShader, other);
});

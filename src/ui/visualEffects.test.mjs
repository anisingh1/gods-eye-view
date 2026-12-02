import assert from 'node:assert/strict';
import test from 'node:test';
import { VisualEffects } from './visualEffects.js';

test('post-processing initializes once with fixed bloom off and sharpen 80%', () => {
  const calls = [];
  const effects = new VisualEffects({
    effects: {
      bloom: (options) => calls.push(['bloom', options]),
      sharpen: (options) => calls.push(['sharpen', options]),
    },
  });
  assert.deepEqual(calls, []);
  effects.initPostProcess();
  effects.initPostProcess();
  assert.deepEqual(calls, [
    ['bloom', { enabled: false }],
    ['sharpen', { enabled: true, amount: 0.8 }],
  ]);
  effects.destroy();
  effects.destroy();
  assert.deepEqual(calls.slice(2), [
    ['bloom', { enabled: false }],
    ['sharpen', { enabled: false }],
  ]);
});

test('destroying before initialization never creates effects', () => {
  const effects = new VisualEffects({
    effects: {
      bloom() {
        assert.fail('inactive owner must not change effects');
      },
      sharpen() {
        assert.fail('inactive owner must not change effects');
      },
    },
  });
  effects.destroy();
  effects.initPostProcess();
});

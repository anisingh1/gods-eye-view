// What ShellFeedback publishes for the road network chip.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= {
  getElementById: () => null,
  addEventListener() {},
  removeEventListener() {},
  // The layer panel reaches Vue, whose DOM runtime creates one element as it
  // loads.
  createElement: () => ({}),
  hidden: false,
};
const { ShellFeedback } = await import('./shellFeedback.js');

test('the road network chip clears its progress once the sync lands and keeps its label', () => {
  const published = [];
  let stats = { loading: true, phaseProgressPct: 40, phaseLabel: 'LIVE' };
  const feedback = new ShellFeedback({
    readLayers: () => [{ id: 'traffic', enabled: true, stats }],
    store: {
      publishTraffic: (view) => published.push(view),
      publishLoading() {},
    },
  });
  feedback._updateTrafficSyncChip(false, 0);
  assert.deepEqual(published.at(-1), {
    visible: true,
    label: 'LIVE',
    immediate: false,
    progress: '40%',
    stopped: false,
  });
  feedback._updateTrafficSyncChip(false, 10);
  assert.equal(published.length, 1, 'an unchanged chip is not republished');
  stats = { phaseProgressPct: 100, phaseLabel: 'LIVE · 80% cov' };
  feedback._updateTrafficSyncChip(false, 20);
  assert.deepEqual(published.at(-1), {
    visible: true,
    label: 'LIVE · 80% cov',
    immediate: true,
    progress: '',
    stopped: false,
  });
  feedback._updateTrafficSyncChip(false, 60_000);
  assert.deepEqual(published.at(-1), {
    visible: false,
    label: 'LIVE · 80% cov',
    immediate: true,
    progress: '',
    stopped: false,
  });
  feedback.destroy();
  assert.equal(published.at(-1).stopped, true, 'destroy rests the label');
});

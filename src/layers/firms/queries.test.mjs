import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueries } from './queries.js';
import { FRP_RAMP } from '../../data/firmsIntensity.js';

test('fire intensity colours have a separate map legend while the log filter remains usable', () => {
  const queries = createQueries({
    layerState: {
      _filter: { minFrp: 0, confidence: 'all' },
      _count: 1,
      _totalCount: 2,
    },
    services: {},
    components: {},
    config: { id: 'local-firms', name: 'Active Fires' },
    feed: {},
  });
  const controls = queries.methods.getRowControls();
  assert.equal(controls.slider.track, undefined);
  assert.equal(controls.mapLegend.categorical, true);
  assert.deepEqual(
    controls.mapLegend.stops.map((stop) => stop.label),
    ['≥ 0 MW', '≥ 5 MW', '≥ 20 MW', '≥ 50 MW', '≥ 100 MW', '≥ 300 MW'],
  );
  assert.deepEqual(
    controls.mapLegend.stops.map((stop) => stop.color),
    FRP_RAMP.map((stop) => stop.hex),
  );
  assert.deepEqual(controls.slider.params(1000), { minFrp: 1000 });
  assert.equal(controls.slider.ticks.length, 6);
  assert.equal(controls.segmented.options.length, 3);
});

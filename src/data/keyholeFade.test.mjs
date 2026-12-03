import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getKeyholeGeometry,
  getKeyholeFadeTuning,
  keyholeLabelAlphaFromGeometry,
  setKeyholeFadeTuning,
} from './keyholeFade.js';

test('detection fade remains tunable without a visual scope mask', () => {
  const original = getKeyholeFadeTuning();
  try {
    setKeyholeFadeTuning({ fadeRatio: 0.2, outsideOpacity: 0.1 });
    const geometry = getKeyholeGeometry(1000, 1000);
    assert.equal(keyholeLabelAlphaFromGeometry(500, 500, geometry), 1);
    assert.equal(
      keyholeLabelAlphaFromGeometry(
        500 + geometry.radius + geometry.featherPx / 2,
        500,
        geometry,
      ),
      0.55,
    );
    assert.equal(
      keyholeLabelAlphaFromGeometry(
        500 + geometry.radius + geometry.featherPx,
        500,
        geometry,
      ),
      0.1,
    );
    setKeyholeFadeTuning({ fadeRatio: 0, outsideOpacity: 0 });
    const hard = getKeyholeGeometry(1000, 1000);
    assert.equal(
      keyholeLabelAlphaFromGeometry(500 + hard.radius + 1, 500, hard),
      0,
    );
    assert.equal(
      keyholeLabelAlphaFromGeometry(0, 0, getKeyholeGeometry(0, 0)),
      0,
    );
  } finally {
    setKeyholeFadeTuning(original);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { observerSolarElevation } from './hudSun.js';

test('HUD solar elevation uses retained astronomy without tracking modules', () => {
  const noon = observerSolarElevation(0, 0, Date.UTC(2026, 2, 20, 12));
  const night = observerSolarElevation(0, 0, Date.UTC(2026, 2, 20, 0));
  assert.ok(noon > 85 && noon <= 90, String(noon));
  assert.ok(night < -85 && night >= -90, String(night));
});

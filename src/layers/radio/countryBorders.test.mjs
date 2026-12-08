import assert from 'node:assert/strict';
import test from 'node:test';
import { polygonsContain } from '../../data/adminBoundaries.js';
import { toLonLatH } from '../../geo/ellipsoid.js';
import { loadRadioCountryBorders } from './countryBorders.js';

for (const detail of ['local', 'regional', 'global'])
  test(`Radio preserves India-view Kashmir outlines at ${detail} detail without conflicting adjoining outlines`, async () => {
    const lines = await loadRadioCountryBorders(detail);
    const countries = new Map();
    for (const line of lines) {
      const [, iso, part, ring] = line.id.split(':');
      if (!countries.has(iso)) countries.set(iso, []);
      const polygons = countries.get(iso);
      polygons[part] ??= [];
      polygons[part][ring] = line.positions.map((position) => {
        const { lon, lat } = toLonLatH(position);
        return [lon, lat];
      });
    }
    for (const [iso, polygons] of countries)
      countries.set(
        iso,
        polygons.filter(Boolean).map((rings) => rings.filter(Boolean)),
      );
    for (const [place, lat, lon] of [
      ['Muzaffarabad', 34.37, 73.47],
      ['Gilgit', 35.92, 74.31],
      ['Skardu', 35.3, 75.6],
      ['Aksai Chin', 35.15, 79.1],
      ['Shaksgam Valley', 36.11126, 76.41987],
      ['Leh', 34.15, 77.58],
    ]) {
      assert.equal(
        polygonsContain(countries.get('IND'), lat, lon),
        true,
        place,
      );
      for (const iso of ['PAK', 'CHN'])
        assert.equal(
          polygonsContain(countries.get(iso), lat, lon),
          false,
          `${place}: ${iso}`,
        );
    }
    assert.equal(countries.has('KAS'), false);
    assert.equal(
      polygonsContain(countries.get('PAK'), 33.69, 73.05),
      true,
      'Islamabad remains Pakistan',
    );
    assert.equal(
      polygonsContain(countries.get('CHN'), 39.9, 116.4),
      true,
      'Beijing remains China',
    );
  });

test('zoomed-out borders remove subpixel detail, retain every country and cache each level', async () => {
  const local = await loadRadioCountryBorders('local');
  const regional = await loadRadioCountryBorders('regional');
  const global = await loadRadioCountryBorders('global');
  const vertices = (lines) =>
    lines.reduce((sum, line) => sum + line.positions.length, 0);
  assert.ok(
    vertices(global) < vertices(local) * 0.4,
    'global outlines use less than 40% of the full vertices',
  );
  assert.ok(vertices(global) < vertices(regional));
  assert.ok(vertices(regional) < vertices(local));
  assert.ok(global.length < regional.length);
  assert.ok(regional.length <= local.length);
  const countries = (lines) =>
    [...new Set(lines.map((line) => line.id.split(':')[1]))].sort();
  for (const [detail, lines] of [
    ['local', local],
    ['regional', regional],
    ['global', global],
  ]) {
    assert.deepEqual(countries(lines), countries(local));
    assert.equal(await loadRadioCountryBorders(detail), lines);
    for (const line of lines) {
      assert.ok(line.positions.length >= 4);
      assert.deepEqual(line.positions[0], line.positions.at(-1), line.id);
    }
  }
});

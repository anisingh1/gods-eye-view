import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { greatCircleKm } from '../../geoDistance.js';
import {
  BASE_VIEW_FOV_RAD,
  MEAN_EARTH_RADIUS_M,
  PREFETCH_ACROSS,
  PREFETCH_LEAD_S,
  PREFETCH_MAX_TILES,
  earthAngularRadiusRad,
  baseViewFovRad,
  footprintWidthKm,
  fovForZoom,
  groundTrackAhead,
  imageryLevelForView,
  tilesForPoints,
  centreLinesFirst,
} from './imageryLookAheadMath.js';

const RAD = Math.PI / 180;

test('each zoom step divides the tangent of the half-angle', () => {
  const base = BASE_VIEW_FOV_RAD;
  for (const zoom of [1, 2, 4, 8, 16, 32, 64, 128]) {
    const fov = fovForZoom(base, zoom);
    assert.ok(Math.abs(Math.tan(fov / 2) - Math.tan(base / 2) / zoom) < 1e-12);
  }
  assert.ok(
    Math.abs(
      Math.tan(fovForZoom(base, 4) / 2) / Math.tan(fovForZoom(base, 2) / 2) -
        0.5,
    ) < 1e-12,
  );
  assert.equal(fovForZoom(base, 1), base);
  assert.equal(fovForZoom(base, 0), base);
});

test('the reference frame is regional nearby and fits the disk at high altitude', () => {
  assert.equal(baseViewFovRad(420e3), BASE_VIEW_FOV_RAD);
  const high = baseViewFovRad(35.786e6);
  const disk = 2 * earthAngularRadiusRad(35.786e6);
  assert.ok(high > disk && high < BASE_VIEW_FOV_RAD);
  // Continuous across the crossover as the camera climbs.
  let previous = baseViewFovRad(1e6);
  for (let alt = 1e6; alt <= 40e6; alt += 50e3) {
    const fov = baseViewFovRad(alt);
    assert.ok(fov <= previous + 1e-12);
    assert.ok(previous - fov < 0.01);
    previous = fov;
  }
});

test('the footprint shrinks with zoom and stops at the limb', () => {
  const alt = 420e3;
  const widths = [1, 2, 4, 8].map((zoom) =>
    footprintWidthKm(alt, fovForZoom(baseViewFovRad(alt), zoom)),
  );
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] < widths[i - 1]);
  assert.ok(widths[0] > 400 && widths[0] < 600, `1x ${widths[0]} km`);
  assert.ok(widths[3] > 40 && widths[3] < 80, `8x ${widths[3]} km`);
  // A wider frame covers more ground across.
  assert.ok(footprintWidthKm(alt, BASE_VIEW_FOV_RAD, 16 / 9) > widths[0]);
  // At high altitude a frame wider than the disk spans the visible cap only.
  const cap =
    (2 *
      MEAN_EARTH_RADIUS_M *
      Math.acos(MEAN_EARTH_RADIUS_M / (MEAN_EARTH_RADIUS_M + 35.786e6))) /
    1000;
  assert.ok(Math.abs(footprintWidthKm(35.786e6, 40 * RAD) - cap) < 1e-6);
  assert.equal(footprintWidthKm(0, 1), null);
  assert.equal(footprintWidthKm(420e3, NaN), null);
});

// ── imagery pre-load ahead of the ground track ─────────────────────────

const TRACK = Object.freeze({
  latitude: 30,
  longitude: -97,
  groundTrackDeg: 45,
  velocityMps: 7_600,
  altitudeM: 500_000,
});

test('the points ahead run along the ground track at ground speed', () => {
  const points = groundTrackAhead(TRACK, 20);
  const across = PREFETCH_ACROSS.length;
  assert.equal(points.length, PREFETCH_LEAD_S.length * across);
  // Camera speed is scaled to the surface: ~7.0 km/s.
  const groundKmPerS = (7.6 * 6371) / (6371 + 500);
  const start = { lat: TRACK.latitude, lon: TRACK.longitude };
  PREFETCH_LEAD_S.forEach((seconds, i) => {
    const centre = points[i * across];
    const km = greatCircleKm(start, centre);
    assert.ok(Math.abs(km - groundKmPerS * seconds) < 0.5, `${seconds} s`);
    // North-east of the start, on a 45° track.
    assert.ok(centre.lat > TRACK.latitude && centre.lon > TRACK.longitude);
    // The side points sit their fraction of the view off the centre line.
    points.slice(i * across + 1, (i + 1) * across).forEach((side, k) => {
      const offKm = 20 * Math.abs(PREFETCH_ACROSS[k + 1]);
      assert.ok(Math.abs(greatCircleKm(centre, side) - offKm) < 0.05);
    });
  });
  assert.deepEqual(
    groundTrackAhead({ ...TRACK, groundTrackDeg: null }, 20),
    [],
  );
  assert.deepEqual(groundTrackAhead(TRACK, null), []);
});

test('the points ahead wrap across the antimeridian', () => {
  const points = groundTrackAhead(
    {
      latitude: 0,
      longitude: 179.9,
      groundTrackDeg: 90,
      velocityMps: 7_600,
      altitudeM: 500_000,
    },
    20,
  );
  const across = PREFETCH_ACROSS.length;
  assert.equal(points.length, PREFETCH_LEAD_S.length * across);
  for (const p of points) assert.ok(p.lon >= -180 && p.lon <= 180, `${p.lon}`);
  const groundKmPerS = (7.6 * 6371) / (6371 + 500);
  const start = { lat: 0, lon: 179.9 };
  PREFETCH_LEAD_S.forEach((seconds, i) => {
    const centre = points[i * across];
    assert.ok(centre.lon < 0, `${seconds} s crosses to the west side`);
    const km = greatCircleKm(start, centre);
    assert.ok(Math.abs(km - groundKmPerS * seconds) < 0.5, `${seconds} s`);
  });
});

test('the tile level is the one Cesium draws for the view', () => {
  const mercator = new Cesium.WebMercatorTilingScheme();
  // Worked case: 10 m per CSS pixel at the equator. Cesium refines the
  // ellipsoid terrain until a tile's error is at most 2 px, 20 m: level 12,
  // 78,271.5 m / 2^12 = 19.11 m. The Web Mercator texel nearest that is
  // level 13's (156,543 m / 2^13 = 19.11 m), about 1.9 px each, where a
  // one-pixel texel would have asked for level 14.
  assert.equal(
    imageryLevelForView(mercator, { metresPerPixel: 10, latitudeDeg: 0 }),
    13,
  );
  // 5 m/px: terrain level 13 (9.55 m), imagery level 14.
  assert.equal(
    imageryLevelForView(mercator, { metresPerPixel: 5, latitudeDeg: 0 }),
    14,
  );
  // 7 m/px still takes terrain level 13 (9.55 m <= 14 m): level 14, so a
  // texel spans 1.4 px.
  assert.equal(
    imageryLevelForView(mercator, { metresPerPixel: 7, latitudeDeg: 0 }),
    14,
  );
  // At 60° a Mercator texel covers half the ground: one level coarser.
  assert.equal(
    imageryLevelForView(mercator, { metresPerPixel: 10, latitudeDeg: 60 }),
    12,
  );
  // A geographic scheme starts from two root tiles and keeps its texels at
  // every latitude.
  const geographic = new Cesium.GeographicTilingScheme();
  for (const latitudeDeg of [0, 60])
    assert.equal(
      imageryLevelForView(geographic, {
        metresPerPixel: 10,
        latitudeDeg,
        geographic: true,
      }),
      12,
      `${latitudeDeg}°`,
    );
  // A terrain provider's own errors (Cesium World Terrain: 65-sample tiles)
  // and a looser screen-space error are honoured.
  const worldTerrain = (level) =>
    (6378137 * 2 * Math.PI * 0.25) / (65 * 2) / 2 ** level;
  assert.equal(
    imageryLevelForView(mercator, {
      metresPerPixel: 10,
      latitudeDeg: 0,
      terrainLevelErrorM: worldTerrain,
    }),
    13,
  );
  assert.equal(
    imageryLevelForView(mercator, {
      metresPerPixel: 10,
      latitudeDeg: 0,
      maximumScreenSpaceError: 4,
    }),
    12,
  );
  // Clamped to the provider's levels.
  assert.equal(
    imageryLevelForView(mercator, {
      metresPerPixel: 5,
      latitudeDeg: 0,
      maximumLevel: 12,
    }),
    12,
  );
  assert.equal(
    imageryLevelForView(mercator, { metresPerPixel: 0, latitudeDeg: 0 }),
    null,
  );
});

test('the tiles ahead are the ones the points fall in, bounded and new', () => {
  const mercator = new Cesium.WebMercatorTilingScheme();
  const points = groundTrackAhead(TRACK, 20);
  const tiles = tilesForPoints(mercator, points, 13);
  assert.ok(tiles.length > 0 && tiles.length <= PREFETCH_MAX_TILES);
  assert.equal(new Set(tiles.map((tile) => tile.key)).size, tiles.length);
  // Each tile holds its point: the first is the centre line 5 s ahead.
  const first = mercator.tileXYToRectangle(tiles[0].x, tiles[0].y, 13);
  assert.ok(
    Cesium.Rectangle.contains(
      first,
      Cesium.Cartographic.fromDegrees(points[0].lon, points[0].lat),
    ),
  );
  // Ahead along a north-east track: rows north (smaller y), columns east.
  const here = mercator.positionToTileXY(
    Cesium.Cartographic.fromDegrees(TRACK.longitude, TRACK.latitude),
    13,
  );
  assert.ok(tiles.every((tile) => tile.x >= here.x && tile.y <= here.y));
  // Bounded, and a tile already asked for is skipped.
  assert.equal(tilesForPoints(mercator, points, 15, { maxTiles: 3 }).length, 3);
  const asked = new Set(
    tilesForPoints(mercator, points, 13, { maxTiles: Infinity }).map(
      (tile) => tile.key,
    ),
  );
  assert.deepEqual(
    tilesForPoints(mercator, points, 13, { skip: (key) => asked.has(key) }),
    [],
  );
  assert.deepEqual(tilesForPoints({}, points, 13), []);
});

test('the centre line of every lead comes before the frame edges', () => {
  const points = groundTrackAhead(TRACK, 20);
  const across = PREFETCH_ACROSS.length;
  const ordered = centreLinesFirst(points);
  assert.equal(ordered.length, points.length);
  const leads = PREFETCH_LEAD_S.length;
  assert.deepEqual(
    ordered.slice(0, leads),
    points.filter((_, i) => i % across === 0),
  );
  // The 12-tile cap at a level of small tiles still reaches the far lead.
  const mercator = new Cesium.WebMercatorTilingScheme();
  const tiles = tilesForPoints(mercator, ordered, 17);
  const far = mercator.positionToTileXY(
    Cesium.Cartographic.fromDegrees(
      ordered[leads - 1].lon,
      ordered[leads - 1].lat,
    ),
    17,
  );
  assert.ok(tiles.some((tile) => tile.x === far.x && tile.y === far.y));
});

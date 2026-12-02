// The Rail layer's read API: the selected
// train as a snapshot (where it is along its line and which way it runs, its
// speed and how that is known, its feed's credit, and its stops).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIL_POLL_MS, STOP_REFRESH_MS, railTrainKey } from './policy.js';
import {
  BOSTON,
  railLayerHarness as harness,
  railTrain as train,
} from '../../testSupport/railLayerHarness.mjs';
import { publicRailCatalog } from '../../data/railFeeds.js';
import { pointAtS } from '../../data/railPaths.js';
import { fleetModelFakes } from '../../testSupport/fleetModelFakes.mjs';
import { PLACED_WAKE_MS } from '../../data/transitMovement.js';

const M_PER_DEG = 111_320;
const LAT = 42.36;
const KX = M_PER_DEG * Math.cos((LAT * Math.PI) / 180);
const LON0 = -71.08;

/** A flat [lat, lon, ...] line due east from LON0, one vertex per 100 m. */
function eastLine(lengthM) {
  const out = [];
  for (let d = 0; d <= lengthM; d += 100) out.push(LAT, LON0 + d / KX);
  return out;
}

const PACK = Object.freeze({
  version: 1,
  feedId: 'mbta-rail',
  builtAt: '2026-09-09T00:00:00.000Z',
  shapes: [eastLine(6000)],
  dist: [[]],
  shapeSources: ['operator'],
  trips: { 'trip-T1': 0, 'trip-T2': 0 },
  routes: { R1: [0] },
});

/** A floor service that knows the ground everywhere, at 12 m. */
const WARM_GROUND = Object.freeze({
  GROUND_FLOOR_LIFT_M: 1.5,
  cachedGroundFloor: () => 12,
  warmGroundFloor() {},
});

/** Two trains on the line, T1 running east and T2 west, a step a poll. */
async function onTheLine(t, options = {}) {
  const app = harness(t, {
    paths: { 'mbta-rail': PACK },
    at: BOSTON,
    ...options,
  });
  let step = 0;
  app.feeds.set('mbta-rail', () => [
    train('T1', LAT, LON0 + (1000 + step * 150) / KX, { speedMps: 15 }),
    train('T2', LAT, LON0 + (5000 - step * 150) / KX),
  ]);
  await app.enable();
  for (let i = 0; i < 4; i += 1) {
    step += 1;
    app.run(RAIL_POLL_MS);
    await app.poll();
  }
  return app;
}

const T1 = railTrainKey('mbta-rail', 'T1');
const T2 = railTrainKey('mbta-rail', 'T2');

test('the selected train reads as a snapshot of its place, motion and sources', async (t) => {
  const app = await onTheLine(t, { ground: WARM_GROUND });
  assert.equal(app.layer.getSelectedTrain(), null, 'nothing selected');
  app.parts().selection.selectTrain(T1);
  const view = app.layer.getSelectedTrain();
  assert.ok(Object.isFrozen(view));
  assert.equal(view.key, T1);
  assert.equal(view.feedId, 'mbta-rail');
  assert.equal(view.id, 'T1');
  assert.equal(view.tripId, 'trip-T1');
  assert.equal(view.routeId, 'R1');
  assert.equal(view.category, 'regional');
  assert.equal(view.mode, 'rail');
  const listed = publicRailCatalog().find((feed) => feed.id === 'mbta-rail');
  assert.equal(view.feed.attribution, listed.attribution);
  assert.equal(view.feed.license, listed.license);
  assert.equal(view.feed.licenseUrl, listed.licenseUrl);
  assert.equal(view.feed.positions, 'gps');
  assert.equal(view.path.shapeIndex, 0);
  assert.equal(view.path.builtAt, PACK.builtAt);
  assert.equal(view.path.via, 'trip');
  assert.ok(Math.abs(view.path.lengthM - 6000) < 1);
  assert.ok(view.path.s > 1000 && view.path.s < 2000, `s ${view.path.s}`);
  assert.equal(view.path.direction, 1, 'runs along the shape');
  assert.equal(typeof view.path.line.length, 'number');
  assert.equal(view.motion.reportedSpeedMps, 15);
  assert.equal(view.motion.speedSource, 'reported');
  assert.equal(view.provenance.positionSource, 'gps');
  assert.equal(view.provenance.timestampSource, 'vehicle');
  const drawn = app.entry(T1).drawnHeight;
  assert.ok(view.position.heightQuality > 0, 'on a known floor');
  assert.equal(view.position.railHeightM, drawn.h - 1.5);
  assert.ok(Number.isFinite(view.position.latitude));
  assert.ok(Array.isArray(view.stops));

  app.parts().selection.selectTrain(T2);
  const west = app.layer.getSelectedTrain();
  assert.equal(west.path.direction, -1, 'runs against the shape');
  assert.equal(west.motion.reportedSpeedMps, null);
  assert.equal(
    west.motion.speedSource,
    west.motion.derivedSpeedMps === null ? null : 'derived',
  );
});

/** A trip's stops as a stops provider lists them. */
const stopList = (...names) =>
  names.map((name, i) => ({
    stopId: name,
    name,
    lat: LAT,
    lon: LON0 + (i * 2000) / KX,
    state: 'upcoming',
  }));

test('a train drawn on an unknown floor reports no rail height', async (t) => {
  // The harness's floor service is always cold: the train is drawn on the
  // ellipsoid, which is no floor for a view to stand on.
  const app = await onTheLine(t);
  app.parts().selection.selectTrain(T1);
  const view = app.layer.getSelectedTrain();
  assert.equal(view.position.heightQuality, 0, 'no floor is known');
  assert.equal(
    view.position.railHeightM,
    null,
    'an unknown floor is no height',
  );
});

test('a train on a known floor at sea level reports a rail height of 0 m', async (t) => {
  const app = await onTheLine(t, {
    ground: { ...WARM_GROUND, cachedGroundFloor: () => 0 },
  });
  app.parts().selection.selectTrain(T1);
  const { position } = app.layer.getSelectedTrain();
  assert.ok(position.heightQuality > 0, 'the floor is known');
  assert.equal(position.railHeightM, 0, 'a height, not none');
});

test('a train first seen standing takes no direction from its GPS jitter', async (t) => {
  // Reports 13 m apart, and the course drawn between them, do not tell which
  // way it runs; an operator's bearing does.
  const app = harness(t, { paths: { 'mbta-rail': PACK }, at: BOSTON });
  let jitterM = 0;
  app.feeds.set('mbta-rail', () => [
    train('T1', LAT, LON0 + (1000 + jitterM) / KX),
    train('T2', LAT, LON0 + (3000 + jitterM) / KX, { bearing: 270 }),
  ]);
  await app.enable();
  const seen = [];
  for (const next of [13, 0, 13, 0, 13, 0]) {
    jitterM = next;
    app.run(RAIL_POLL_MS);
    await app.poll();
    app.parts().selection.selectTrain(T1);
    const standing = app.layer.getSelectedTrain().path.direction;
    app.parts().selection.selectTrain(T2);
    seen.push([standing, app.layer.getSelectedTrain().path.direction]);
  }
  assert.deepEqual(seen, Array(6).fill([0, -1]));
});

test('a standing train keeps its operator’s bearing through reports that leave it out', async (t) => {
  const app = harness(t, { paths: { 'mbta-rail': PACK }, at: BOSTON });
  let bearing = 270;
  app.feeds.set('mbta-rail', () => [
    train('T1', LAT, LON0 + 1000 / KX, { bearing }),
  ]);
  await app.enable();
  const seen = [];
  for (const next of [270, 270, 270, null, null, null]) {
    bearing = next;
    app.run(RAIL_POLL_MS);
    await app.poll();
    app.parts().selection.selectTrain(T1);
    seen.push(app.layer.getSelectedTrain().path.direction);
  }
  assert.deepEqual(seen, Array(6).fill(-1));
});

test('a snapshot read again while nothing changed is the one read before', async (t) => {
  let list = stopList('Alpha', 'Bravo', 'Charlie');
  const app = await onTheLine(t, {
    stops: { stopsFor: () => ({ stops: list, headsign: 'Charlie' }) },
  });
  app.parts().selection.selectTrain(T1);
  const first = app.layer.getSelectedTrain();
  assert.equal(app.layer.getSelectedTrain(), first, 'the same snapshot');
  // Its stops are frozen copies of the provider's.
  assert.equal(first.stops.length, 3);
  assert.ok(Object.isFrozen(first.stops));
  assert.ok(Object.isFrozen(first.stops[0]));
  assert.notEqual(first.stops[0], list[0]);
  assert.equal(first.stops[0].name, 'Alpha');

  // It moves on: a new snapshot at its new place, what did not change kept.
  app.run(RAIL_POLL_MS);
  await app.poll();
  app.run(RAIL_POLL_MS);
  const moved = app.layer.getSelectedTrain();
  assert.notEqual(moved, first, 'a new snapshot');
  assert.ok(Object.isFrozen(moved) && Object.isFrozen(moved.path));
  assert.ok(moved.path.s > first.path.s, 'at its new place');
  assert.equal(moved.stops, first.stops, 'the same stops');
  assert.equal(moved.feed, first.feed);
  assert.equal(moved.provenance, first.provenance);
  assert.equal(moved.path.line, first.path.line);
  assert.equal(app.layer.getSelectedTrain(), moved);

  // The provider lists other stops: new ones.
  list = stopList('Delta', 'Echo');
  app.run(STOP_REFRESH_MS);
  const later = app.layer.getSelectedTrain();
  assert.notEqual(later.stops, first.stops);
  assert.deepEqual(
    later.stops.map((stop) => stop.name),
    ['Delta', 'Echo'],
  );
  // A provider that updates its list in place: the stops are copied again.
  list[0].state = 'passed';
  app.run(STOP_REFRESH_MS);
  const updated = app.layer.getSelectedTrain();
  assert.notEqual(updated.stops, later.stops);
  assert.equal(updated.stops[0].state, 'passed');
  assert.equal(app.layer.getSelectedTrain().stops, updated.stops);
});

test('a snapshot’s line is a frozen copy: writing to it leaves the layer’s line', async (t) => {
  const app = await onTheLine(t);
  app.parts().selection.selectTrain(T1);
  const { line, s } = app.layer.getSelectedTrain().path;
  const own = app.entry(T1).path.path;
  assert.notEqual(line, own, 'not the layer’s own');
  assert.ok(Object.isFrozen(line));
  for (const name of ['lat', 'lon', 'x', 'y', 's', 'box'])
    assert.ok(Object.isFrozen(line[name]), name);
  const lat = own.lat[1];
  assert.throws(() => {
    line.lat[1] = 0;
  }, TypeError);
  assert.equal(own.lat[1], lat, 'the layer’s line is as it was');
  assert.deepEqual(pointAtS(line, s), pointAtS(own, s), 'it reads the same');
  // Copied once per line: T2 runs on the same one.
  app.parts().selection.selectTrain(T2);
  assert.equal(app.layer.getSelectedTrain().path.line, line);
});

test('a selected train keeps its 3D model', async (t) => {
  const models = await fleetModelFakes();
  const app = await onTheLine(t, { fleet: models.fleet, altitude: 1_000 });
  models.watch(app.draw);
  // A model's load answers off the frame; the next frames place it.
  const frames = async () => {
    app.run(500);
    models.load();
    await app.settle();
    app.run(500);
  };
  await frames();
  assert.equal(models.drawn(T1).length, 1, 'near the camera: its model');
  assert.equal(app.entry(T1).modelOwnsVisual, true);
  assert.equal(app.entry(T1).marker.show, false, 'its icon hands over');

  assert.equal(app.layer.focusTrain(T1), true);
  await frames();
  assert.equal(models.drawn(T1).length, 1, 'selection keeps its model');
  assert.equal(app.layer.getSelectedTrain().key, T1);
});

test('focus rejects a hidden category and selects it when shown again', async (t) => {
  const app = await onTheLine(t);
  app.parts().selection.selectTrain(T1);
  app.layer.setParams({ regional: false });
  assert.equal(app.layer.focusTrain(T1), false, 'not drawn');
  assert.equal(app.state()._selectedKey, null, 'not selected');
  assert.equal(app.camera.followed, null, 'not followed');
  assert.equal(app.viewer.trackedEntity, undefined);
  assert.equal(app.focusRequests.length, 0, 'not flown to');
  assert.equal(app.entry(T1).marker.show, false);

  // Shown again, it focuses as before.
  app.layer.setParams({ regional: true });
  assert.equal(app.layer.focusTrain(T1), true);
  assert.equal(app.state()._selectedKey, T1);
  assert.equal(app.focusRequests.at(-1)?.id, T1, 'the camera centres it');
  assert.equal(app.camera.followed, null, 'and does not follow it');
});

test('a removed selected train clears its snapshot; focus selects another train', async (t) => {
  const app = await onTheLine(t);
  app.layer.focusTrain(T1);
  app.feeds.set('mbta-rail', () => [train('T2', LAT, LON0 + 4000 / KX)]);
  for (let i = 0; i < 3; i += 1) {
    app.run(RAIL_POLL_MS);
    await app.poll();
  }
  assert.equal(app.entry(T1), undefined, 'the train is gone');
  assert.equal(app.layer.getSelectedTrain(), null);
  assert.equal(app.layer.focusTrain(T1), false);
  assert.equal(app.layer.focusTrain(T2), true);
  assert.equal(app.state()._selectedKey, T2);
});

test('selectedAtMs records reselection and clears on deselection', async (t) => {
  const app = await onTheLine(t);
  assert.equal(app.layer.focusTrain(T1), true);
  const first = app.layer.getSelectedTrain().selectedAtMs;
  assert.ok(Number.isFinite(first), 'a click or focusTrain stamps it');
  // Selected again: a later stamp.
  app.run(1000);
  app.layer.focusTrain(T1);
  assert.ok(app.layer.getSelectedTrain().selectedAtMs > first);
  app.run(1000);
  app.layer.focusTrain(T2);
  assert.equal(app.layer.getSelectedTrain().key, T2);
  assert.ok(app.layer.getSelectedTrain().selectedAtMs > first);
  globalThis.document.dispatchEvent(
    Object.assign(new Event('keydown'), { key: 'Escape' }),
  );
  assert.equal(app.state()._selectedKey, null);
  assert.equal(app.state()._selectedAtMs, null, 'deselection clears it');
  assert.equal(app.layer.getSelectedTrain(), null);
  app.layer.focusTrain(T2);
  app.layer.disable(app.viewer);
  assert.equal(app.layer.getSelectedTrain(), null);
  assert.equal(app.state()._selectedAtMs, null);
});

test('a train a placement holds still stops animating, and moves on when the placement does', async (t) => {
  let spot = { lat: LAT, lon: LON0 + 3000 / KX };
  const app = await onTheLine(t, {
    placement: {
      layer: () => ({
        place: (id) => (id === T1 ? { ...spot, speedMps: 0 } : null),
      }),
    },
  });
  app.run(1_000);
  const entry = app.entry(T1);
  assert.equal(entry.placed, true);
  assert.equal(app.state()._moving.has(entry), false, 'parked: not animating');
  assert.notEqual(entry.wakeTimer, null, 'a wake asks the placement again');
  assert.ok(app.state()._moving.has(app.entry(T2)), 'its own motion runs on');

  spot = { lat: LAT, lon: spot.lon + 10 / KX };
  t.mock.timers.tick(PLACED_WAKE_MS);
  assert.ok(app.state()._moving.has(entry), 'moving again');
  for (let i = 0; i < 3; i += 1) {
    spot = { lat: LAT, lon: spot.lon + 1 / KX };
    app.run(250);
    assert.ok(app.state()._moving.has(entry), 'while it moves');
  }
  app.run(250);
  assert.equal(app.state()._moving.has(entry), false, 'stopped again');
});

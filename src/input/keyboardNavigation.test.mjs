import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installKeyboardNavigation } from './keyboardNavigation.js';
import { claimPointer, releasePointer } from '../data/inputOwnership.js';
import { greatCircleMeters } from '../geoDistance.js';
import { createStubCamera } from '../render/stub/camera.js';
import {
  add,
  distance,
  dot,
  eastNorthUp,
  inverseFramePoint,
  magnitude,
  normalize,
  rayEllipsoid,
  scale,
  sub,
  WGS84,
} from '../geo/index.js';

function fixture(t, { mac = false } = {}) {
  document.body.replaceChildren();
  const canvas = document.body.appendChild(document.createElement('canvas'));
  Object.defineProperties(canvas, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  });
  const moves = [];
  const active = [];
  const handoffs = [];
  let pose = {
    lat: 0,
    lon: 0,
    height: 1000,
    heading: 0,
    pitch: -Math.PI / 2,
    roll: 0,
  };
  let callback = null;
  let time = 0;
  let exactPose = null;
  const stub = createStubCamera({
    viewport: () => ({ width: 800, height: 600 }),
    now: () => time,
    sceneTime: () => time,
    requestRender: () => {},
    report: (error) => {
      throw error;
    },
  });
  const camera = {
    controls: {
      enabled: true,
      enableRotate: true,
      enableTilt: true,
      pitchRange: [-Math.PI / 2, 0],
      minDistance: 1,
    },
    pose() {
      if (exactPose) return exactPose;
      stub.port.setView({
        destination: { lat: pose.lat, lon: pose.lon, height: pose.height },
        orientation: {
          heading: pose.heading,
          pitch: pose.pitch,
          roll: pose.roll,
        },
      });
      return { ...stub.port.pose(), ...pose };
    },
    setView(view) {
      moves.push(view);
      if ('x' in view.destination) {
        stub.port.setView(view);
        const next = stub.port.pose();
        exactPose = next;
        pose = {
          lat: next.lat,
          lon: next.lon,
          height: next.height,
          heading: next.heading,
          pitch: next.pitch,
          roll: next.roll,
        };
      } else {
        exactPose = null;
        pose = { ...view.destination, ...view.orientation };
      }

      test('drawing selection owns arrows without letting map navigation consume them', (t) => {
        const f = fixture(t);
        const lease = claimPointer('mcp-drawings');
        t.after(() => releasePointer(lease));
        assert.equal(f.key('keydown', 'ArrowRight').defaultPrevented, false);
        assert.deepEqual(f.handoffs, []);
        releasePointer(lease);
        assert.equal(f.key('keydown', 'ArrowRight').defaultPrevented, true);
      });
    },
    cancelFlight: () => handoffs.push('cancel'),
    follow: (target) => handoffs.push(target),
    release: () => handoffs.push('release'),
  };
  const picks = [];
  let picked = null;
  const query = {
    pickPosition(x, y) {
      picks.push([x, y]);
      const { position, direction } = camera.pose();
      picked = rayEllipsoid({ origin: position, direction }, WGS84);
      return picked;
    },
    pickRay: () => {
      const { position, direction } = camera.pose();
      return { origin: position, direction };
    },
    pickGlobe: () => null,
    pickEllipsoid: (x, y) => query.pickPosition(x, y),
  };
  const dispose = installKeyboardNavigation({
    camera,
    canvas,
    query,
    documentRef: document,
    windowRef: window,
    mac,
    now: () => time,
    requestFrame: (fn) => {
      callback = fn;
      return 1;
    },
    cancelFrame: () => {
      callback = null;
    },
    onActive: (value) => active.push(value),
  });
  t.after(dispose);
  const key = (type, key, options = {}, target = document.body) => {
    const event = new KeyboardEvent(type, {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  };
  return {
    canvas,
    camera,
    moves,
    active,
    handoffs,
    dispose,
    key,
    query,
    picks,
    picked: () => picked,
    setPose: (next) => {
      pose = { ...pose, ...next };
      exactPose = null;
    },
    tick: (ms = 16) => {
      time += ms;
      const fn = callback;
      callback = null;
      fn?.(time);
    },
    pending: () => callback !== null,
  };
}

function pivotPose(h) {
  const local = inverseFramePoint(
    eastNorthUp(h.picked()),
    h.camera.pose().position,
  );
  return {
    heading: Math.atan2(-local.x, -local.y),
    pitch: -Math.atan2(local.z, Math.hypot(local.x, local.y)),
    range: magnitude(local),
  };
}

function assertCentered(h, target, range) {
  const pose = h.camera.pose();
  const alignment = dot(normalize(sub(target, pose.position)), pose.direction);
  assert.ok(
    alignment > 1 - 1e-12,
    `center alignment ${alignment} at ${pose.lat}, ${pose.lon}, ${pose.height}m`,
  );
  assert.ok(Math.abs(distance(target, pose.position) - range) < 1e-5);
}

test('held arrows pan all four directions, preserve orientation and stop on release', (t) => {
  const h = fixture(t);
  for (const [key, axis, sign] of [
    ['ArrowUp', 'lat', 1],
    ['ArrowDown', 'lat', -1],
    ['ArrowRight', 'lon', 1],
    ['ArrowLeft', 'lon', -1],
  ]) {
    h.setPose({ lat: 0, lon: 0 });
    assert.equal(h.key('keydown', key).defaultPrevented, true);
    h.tick();
    h.tick();
    const view = h.moves.at(-1);
    assert.ok(view.destination[axis] * sign > 0);
    assert.equal(view.destination.height, 1000);
    assert.deepEqual(view.orientation, {
      heading: 0,
      pitch: -Math.PI / 2,
      roll: 0,
    });
    h.key('keyup', key);
    assert.equal(h.pending(), false);
  }
  assert.deepEqual(h.active, [
    true,
    false,
    true,
    false,
    true,
    false,
    true,
    false,
  ]);
  assert.deepEqual(h.handoffs.slice(0, 3), ['cancel', null, 'release']);
});

test('diagonals are normalized, repeat does not accelerate, heading and zoom set travel', (t) => {
  const h = fixture(t);
  const origin = { lat: 0, lon: 0 };
  h.key('keydown', 'ArrowUp');
  h.tick(100);
  const straight = greatCircleMeters(origin, h.moves.at(-1).destination);
  h.key('keyup', 'ArrowUp');
  h.setPose(origin);
  h.key('keydown', 'ArrowUp');
  h.key('keydown', 'ArrowRight');
  h.key('keydown', 'ArrowRight', { repeat: true });
  h.tick(100);
  assert.ok(
    Math.abs(greatCircleMeters(origin, h.moves.at(-1).destination) - straight) <
      0.001,
  );
  h.key('keyup', 'ArrowUp');
  h.key('keyup', 'ArrowRight');
  h.setPose({ ...origin, height: 2000, heading: Math.PI / 2 });
  h.key('keydown', 'ArrowUp');
  h.tick(100);
  const next = h.moves.at(-1).destination;
  assert.ok(next.lon > 0);
  assert.ok(Math.abs(next.lat) < 1e-8);
  assert.ok(Math.abs(greatCircleMeters(origin, next) - 2 * straight) < 0.001);
});

test('arrows pan from focused widgets and dialogs without triggering their keyboard actions', (t) => {
  const h = fixture(t);
  let widgetActions = 0;
  for (const tag of ['input', 'textarea', 'select', 'button', 'div']) {
    const control = document.body.appendChild(document.createElement(tag));
    control.tabIndex = 0;
    control.addEventListener('keydown', () => widgetActions++, true);
    control.addEventListener('keyup', () => widgetActions++, true);
    control.focus();
    assert.equal(
      h.key('keydown', 'ArrowUp', {}, control).defaultPrevented,
      true,
    );
    const before = h.moves.length;
    h.tick();
    assert.equal(h.moves.length, before + 1);
    h.key('keyup', 'ArrowUp', {}, control);
  }
  const modal = document.body.appendChild(document.createElement('div'));
  modal.setAttribute('aria-modal', 'true');
  modal.tabIndex = 0;
  modal.focus();
  assert.equal(h.key('keydown', 'ArrowUp', {}, modal).defaultPrevented, true);
  h.tick();
  h.key('keyup', 'ArrowUp', {}, modal);
  assert.equal(h.moves.length, 6);
  assert.equal(widgetActions, 0);
});

test('unsupported modifiers, composition and suspended input remain unchanged', (t) => {
  const h = fixture(t);
  document.activeElement.blur();
  for (const modifier of ['altKey', 'metaKey', 'shiftKey', 'isComposing'])
    assert.equal(
      h.key('keydown', 'ArrowUp', { [modifier]: true }).defaultPrevented,
      false,
    );
  h.camera.controls.enabled = false;
  assert.equal(h.key('keydown', 'ArrowUp').defaultPrevented, false);
  h.camera.controls.enabled = true;
  assert.equal(h.moves.length, 0);
  assert.equal(h.pending(), false);
  assert.equal(h.key('keydown', 'ArrowUp').defaultPrevented, true);
  h.key('keyup', 'ArrowUp');
});

for (const [platform, mac, modifier] of [
  ['macOS', true, 'metaKey'],
  ['Windows/Linux', false, 'ctrlKey'],
]) {
  test(`${platform} modifier arrows tilt and rotate even with a widget focused`, (t) => {
    const h = fixture(t, { mac });
    const control = document.body.appendChild(document.createElement('input'));
    control.focus();
    let widgetActions = 0;
    control.addEventListener('keydown', () => widgetActions++);
    control.addEventListener('keyup', () => widgetActions++);
    const radians = Math.PI / 180;
    for (const [key, headingDelta, pitchDelta] of [
      ['ArrowUp', 0, 3.75 * radians],
      ['ArrowDown', 0, -3.75 * radians],
      ['ArrowRight', 5.625 * radians, 0],
      ['ArrowLeft', -5.625 * radians, 0],
    ]) {
      h.setPose({
        lat: 10,
        lon: 20,
        heading: 1,
        pitch: -Math.PI / 4,
        roll: 0,
      });
      const before = h.camera.pose();
      assert.equal(
        h.key('keydown', key, { [modifier]: true }, control).defaultPrevented,
        true,
      );
      const start = pivotPose(h);
      h.tick(100);
      const after = pivotPose(h);
      assert.ok(distance(before.position, h.camera.pose().position) > 1);
      assert.ok(Math.abs(after.heading - start.heading - headingDelta) < 1e-9);
      assert.ok(Math.abs(after.pitch - start.pitch - pitchDelta) < 1e-9);
      assertCentered(h, h.picked(), start.range);
      h.key('keyup', key, { [modifier]: true }, control);
      assert.equal(h.pending(), false);
    }
    assert.equal(widgetActions, 0);
    const wrongModifier = mac ? 'ctrlKey' : 'metaKey';
    assert.equal(
      h.key('keydown', 'ArrowUp', { [wrongModifier]: true }).defaultPrevented,
      false,
    );
    assert.equal(
      h.key('keydown', 'ArrowUp', { [modifier]: true, shiftKey: true })
        .defaultPrevented,
      false,
    );
  });
}

test('modified diagonal arrows normalize angular speed and key repeat does not accelerate', (t) => {
  const h = fixture(t);
  h.setPose({ heading: 1, pitch: -Math.PI / 4 });
  h.key('keydown', 'ArrowRight', { ctrlKey: true });
  h.key('keydown', 'ArrowUp', { ctrlKey: true });
  h.key('keydown', 'ArrowUp', { ctrlKey: true, repeat: true });
  const start = pivotPose(h);
  h.tick(100);
  const { heading, pitch } = pivotPose(h);
  assert.ok(
    Math.abs(heading - start.heading - Math.PI / 32 / Math.SQRT2) < 1e-9,
  );
  assert.ok(Math.abs(pitch - start.pitch - Math.PI / 48 / Math.SQRT2) < 1e-9);
  assertCentered(h, h.picked(), start.range);
});

test('one center-depth pivot is held through a gesture and refreshed for the next', (t) => {
  const h = fixture(t);
  h.setPose({ pitch: -Math.PI / 4 });
  const eye = h.camera.pose();
  const target = add(eye.position, scale(eye.direction, 800));
  h.query.pickPosition = (x, y) => {
    h.picks.push([x, y]);
    return target;
  };
  h.query.pickGlobe = () => {
    throw new Error('Depth pick must take priority');
  };
  h.query.pickEllipsoid = () => {
    throw new Error('Depth pick must take priority');
  };
  h.key('keydown', 'ArrowRight', { ctrlKey: true });
  h.tick(100);
  h.key('keydown', 'ArrowUp', { ctrlKey: true });
  h.tick(100);
  assert.deepEqual(h.picks, [[400, 300]]);
  assertCentered(h, target, 800);
  h.key('keyup', 'Control');
  h.key('keydown', 'ArrowLeft', { ctrlKey: true });
  assert.deepEqual(h.picks, [
    [400, 300],
    [400, 300],
  ]);
});

test('terrain and ellipsoid picks support a center without a depth sample', (t) => {
  const h = fixture(t);
  h.setPose({ pitch: -Math.PI / 4 });
  const eye = h.camera.pose();
  const target = rayEllipsoid(
    { origin: eye.position, direction: eye.direction },
    WGS84,
  );
  h.query.pickPosition = () => null;
  h.query.pickGlobe = () => target;
  h.query.pickEllipsoid = () => {
    throw new Error('Terrain must precede ellipsoid');
  };
  h.key('keydown', 'ArrowUp', { ctrlKey: true });
  h.tick(100);
  assertCentered(h, target, distance(eye.position, target));
  h.key('keyup', 'Control');
  h.query.pickGlobe = () => null;
  h.query.pickEllipsoid = () => target;
  h.key('keydown', 'ArrowDown', { ctrlKey: true });
  h.tick(100);
  assertCentered(h, target, distance(eye.position, target));
});

test('a center over sky does not turn in place or acquire camera movement', (t) => {
  const h = fixture(t);
  const warning = t.mock.method(console, 'warn', () => {});
  h.query.pickPosition = () => null;
  h.query.pickGlobe = () => null;
  h.query.pickEllipsoid = () => null;
  assert.equal(
    h.key('keydown', 'ArrowUp', { ctrlKey: true }).defaultPrevented,
    true,
  );
  h.key('keydown', 'ArrowUp', { ctrlKey: true, repeat: true });
  h.tick();
  assert.equal(h.moves.length, 0);
  assert.equal(h.pending(), false);
  assert.deepEqual(h.handoffs, []);
  assert.deepEqual(h.active, []);
  assert.equal(warning.mock.callCount(), 1);
});

test('center-pivot tilt keeps its range and stops above the ground pivot', (t) => {
  const h = fixture(t);
  h.setPose({ pitch: -Math.PI / 4 });
  h.camera.controls.minDistance = 200;
  h.key('keydown', 'ArrowUp', { ctrlKey: true });
  const target = h.picked();
  const range = distance(h.camera.pose().position, target);
  for (let i = 0; i < 50; i++) h.tick(100);
  assertCentered(h, target, range);
  assert.ok(h.camera.pose().height >= 199.9);
  assert.ok(pivotPose(h).pitch < 0);
});

test('centered turns remain stable from straight down, near a pole and at globe range', (t) => {
  const h = fixture(t);
  for (const [lat, lon, height, pitch] of [
    [30.3, -97.7, 1000, -Math.PI / 2],
    [89.9, 179.9, 1000, -Math.PI / 4],
    [0, 0, 18_000_000, -Math.PI / 2],
  ]) {
    h.setPose({ lat, lon, height, pitch, heading: 0 });
    h.key('keydown', 'ArrowUp', { ctrlKey: true });
    h.key('keydown', 'ArrowRight', { ctrlKey: true });
    const target = h.picked();
    const range = distance(h.camera.pose().position, target);
    for (let i = 0; i < 10; i++) h.tick(100);
    assertCentered(h, target, range);
    assert.ok(h.camera.pose().height > 0);
    h.key('keyup', 'Control');
  }
});

test('keyboard tilt respects pitch limits and rotation wraps the compass', (t) => {
  const h = fixture(t);
  h.camera.controls.pitchRange = [-1.4, -0.2];
  for (const [pitch, key, expected] of [
    [-0.201, 'ArrowUp', -0.2],
    [-1.399, 'ArrowDown', -1.4],
    [-Math.PI / 2, 'ArrowUp', -Math.PI / 2 + Math.PI / 48],
  ]) {
    h.setPose({ pitch });
    h.key('keydown', key, { ctrlKey: true });
    h.tick(100);
    assert.ok(Math.abs(h.camera.pose().pitch - expected) < 0.002);
    h.key('keyup', key, { ctrlKey: true });
  }
  h.setPose({ heading: 2 * Math.PI - 0.01, pitch: -Math.PI / 2 });
  h.key('keydown', 'ArrowRight', { ctrlKey: true });
  h.tick(100);
  assert.ok(Math.abs(h.camera.pose().heading - (Math.PI / 32 - 0.01)) < 1e-9);
  assert.ok(Math.abs(h.camera.pose().pitch + Math.PI / 2) < 1e-9);
});

test('tilt keeps its screen direction after reaching straight down and reversing', (t) => {
  const h = fixture(t);
  for (const [lat, lon, heading] of [
    [0, 0, 0],
    [30.3, -97.7, 1],
    [51.5, 0, 2.4],
    [89.9, 179.9, 5],
  ]) {
    h.setPose({
      lat,
      lon,
      height: 1000,
      heading,
      pitch: -Math.PI / 4,
      roll: 0,
    });
    const initialRight = h.camera.pose().right;
    h.key('keydown', 'ArrowDown', { ctrlKey: true });
    for (let frame = 0; frame < 40; frame++) {
      const before = h.camera.pose();
      h.tick(100);
      assert.ok(
        dot(sub(h.camera.pose().direction, before.direction), before.up) <=
          1e-10,
      );
      assert.ok(dot(h.camera.pose().right, initialRight) > 0.999);
    }
    h.key('keyup', 'Control');
    const start = h.camera.pose();
    h.key('keydown', 'ArrowUp', { ctrlKey: true });
    const target = h.picked();
    const range = distance(start.position, target);
    for (let frame = 0; frame < 10; frame++) {
      const before = h.camera.pose();
      h.tick(100);
      const direction = dot(
        sub(h.camera.pose().direction, before.direction),
        before.up,
      );
      assert.ok(
        direction > 0,
        `tilt reversed at ${lat}, ${lon}, heading ${heading}, frame ${frame}: ${direction}`,
      );
      assertCentered(h, target, range);
    }
    h.key('keyup', 'Control');
  }
});

test('tilt and rotation honor their independent input controls', (t) => {
  const h = fixture(t);
  h.camera.controls.enableTilt = false;
  assert.equal(
    h.key('keydown', 'ArrowUp', { ctrlKey: true }).defaultPrevented,
    false,
  );
  assert.equal(
    h.key('keydown', 'ArrowRight', { ctrlKey: true }).defaultPrevented,
    true,
  );
  h.camera.controls.enableRotate = false;
  h.tick();
  assert.equal(h.moves.length, 0);
  assert.equal(h.pending(), false);
  h.camera.controls.enableTilt = true;
  assert.equal(
    h.key('keydown', 'ArrowUp', { ctrlKey: true }).defaultPrevented,
    true,
  );
  h.tick();
  assert.equal(h.moves.length, 1);
});

test('mode changes and modifier release cannot leave modified arrow movement stuck', (t) => {
  const h = fixture(t, { mac: true });
  h.key('keydown', 'ArrowUp');
  h.key('keydown', 'Meta', { metaKey: true });
  assert.equal(h.pending(), false);
  h.key('keydown', 'ArrowRight', { metaKey: true });
  h.tick();
  assert.ok(h.camera.pose().heading > 0);
  // Browsers can omit arrow keyup while Command is held.
  h.key('keyup', 'Meta');
  assert.equal(h.pending(), false);
  const before = h.moves.length;
  h.tick();
  assert.equal(h.moves.length, before);
  h.key('keydown', 'ArrowRight');
  h.tick();
  assert.ok(h.camera.pose().lon > 0);
  h.key('keydown', 'ArrowUp', { metaKey: true });
  window.dispatchEvent(new Event('blur'));
  assert.equal(h.pending(), false);
  assert.equal(h.active.at(-1), false);
});

test('panning wraps the dateline and caps elapsed time after a delayed frame', (t) => {
  const h = fixture(t);
  h.setPose({ lon: 179.99999, height: 10000 });
  h.key('keydown', 'ArrowRight');
  h.tick(5000);
  const point = h.moves.at(-1).destination;
  assert.ok(point.lon >= -180 && point.lon < 0);
  assert.ok(
    Math.abs(greatCircleMeters({ lat: 0, lon: 179.99999 }, point) - 1200) <
      0.001,
  );
  h.key('keydown', 'Control', { ctrlKey: true });
  assert.equal(h.pending(), false);
  assert.equal(h.active.at(-1), false);
});

test('focus changes keep movement running; blur, suspended controls and disposal stop it', (t) => {
  const h = fixture(t);
  h.key('keydown', 'ArrowUp');
  window.dispatchEvent(new Event('blur'));
  assert.equal(h.pending(), false);
  h.key('keydown', 'ArrowUp');
  document.body.appendChild(document.createElement('input')).focus();
  assert.equal(h.pending(), true);
  h.tick();
  assert.equal(h.moves.length, 1);
  h.key('keyup', 'ArrowUp', {}, document.activeElement);
  assert.equal(h.pending(), false);
  document.activeElement.blur();
  h.key('keydown', 'ArrowUp');
  h.camera.controls.enabled = false;
  h.tick();
  assert.equal(h.pending(), false);
  h.camera.controls.enabled = true;
  h.key('keydown', 'ArrowUp');
  h.dispose();
  h.dispose();
  assert.equal(h.pending(), false);
  assert.equal(h.key('keydown', 'ArrowUp').defaultPrevented, false);
  assert.deepEqual(h.active, [
    true,
    false,
    true,
    false,
    true,
    false,
    true,
    false,
  ]);
});

test('keyboard ground speed is doubled at close, ordinary and maximum zoom distances', (t) => {
  const h = fixture(t);
  for (const [height, distance] of [
    [1, 2],
    [1000, 120],
    [10_000_000, 400_000],
  ]) {
    h.setPose({ lat: 0, lon: 0, height });
    h.key('keydown', 'ArrowRight');
    h.tick(100);
    assert.ok(
      Math.abs(
        greatCircleMeters({ lat: 0, lon: 0 }, h.moves.at(-1).destination) -
          distance,
      ) < 0.001,
    );
    h.key('keyup', 'ArrowRight');
  }
});

test('tilted panning compensates for ground distance and forward foreshortening', (t) => {
  const h = fixture(t);
  for (const [pitch, keys, distance] of [
    [-Math.PI / 4, ['ArrowRight'], 120 * Math.SQRT2],
    [-Math.PI / 4, ['ArrowUp'], 240],
    [-Math.PI / 4, ['ArrowUp', 'ArrowRight'], 120 * Math.sqrt(3)],
    [-Math.PI / 6, ['ArrowLeft'], 240],
    [-Math.PI / 6, ['ArrowDown'], 480],
  ]) {
    h.setPose({ lat: 0, lon: 0, pitch, heading: Math.PI / 2, roll: 0.1 });
    for (const key of keys) h.key('keydown', key);
    h.tick(100);
    const view = h.moves.at(-1);
    assert.ok(
      Math.abs(
        greatCircleMeters({ lat: 0, lon: 0 }, view.destination) - distance,
      ) < 0.001,
      `travel at pitch ${pitch} with ${keys}`,
    );
    assert.equal(view.destination.height, 1000);
    assert.deepEqual(view.orientation, {
      heading: Math.PI / 2,
      pitch,
      roll: 0.1,
    });
    for (const key of keys) h.key('keyup', key);
  }
});

test('tilt compensation stays bounded at and above the horizon', (t) => {
  const h = fixture(t);
  for (const pitch of [-0.001, 0, 0.001]) {
    for (const [key, distance] of [
      ['ArrowRight', 240],
      ['ArrowUp', 480],
    ]) {
      h.setPose({ lat: 0, lon: 0, pitch });
      h.key('keydown', key);
      h.tick(100);
      assert.ok(
        Math.abs(
          greatCircleMeters({ lat: 0, lon: 0 }, h.moves.at(-1).destination) -
            distance,
        ) < 0.001,
      );
      h.key('keyup', key);
    }
  }
});

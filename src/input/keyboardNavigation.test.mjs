import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installKeyboardNavigation } from './keyboardNavigation.js';
import { greatCircleMeters } from '../geoDistance.js';

function fixture(t) {
  document.body.replaceChildren();
  const canvas = document.body.appendChild(document.createElement('canvas'));
  const moves = [];
  const active = [];
  const handoffs = [];
  let pose = { lat: 0, lon: 0, height: 1000, heading: 0, pitch: -1, roll: 0 };
  let callback = null;
  let time = 0;
  const camera = {
    controls: { enabled: true, enableRotate: true },
    pose: () => pose,
    setView(view) {
      moves.push(view);
      pose = { ...view.destination, ...view.orientation };
    },
    cancelFlight: () => handoffs.push('cancel'),
    follow: (target) => handoffs.push(target),
    release: () => handoffs.push('release'),
  };
  const dispose = installKeyboardNavigation({
    camera,
    canvas,
    documentRef: document,
    windowRef: window,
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
    setPose: (next) => {
      pose = { ...pose, ...next };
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
    assert.deepEqual(view.orientation, { heading: 0, pitch: -1, roll: 0 });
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

test('modified keys, composition and suspended input remain unchanged', (t) => {
  const h = fixture(t);
  document.activeElement.blur();
  for (const modifier of [
    'altKey',
    'ctrlKey',
    'metaKey',
    'shiftKey',
    'isComposing',
  ])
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

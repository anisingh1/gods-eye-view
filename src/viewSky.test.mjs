import assert from 'node:assert/strict';
import test from 'node:test';
import { bindRenderer } from './render/rendererOf.js';
import { createStubRenderer } from './render/stub/index.js';
import { createViewSky } from './viewSky.js';

function setup(saved = new Map(), maps = null, initialSky = {}) {
  const renderer = createStubRenderer();
  renderer.globe.sky.set(initialSky);
  const host = {};
  const unbind = bindRenderer(host, renderer);
  let published;
  let actions;
  const sky = createViewSky(host, {
    maps,
    store: {
      publishSky: (value) => {
        published = value;
      },
      connect: (value) => {
        actions = value;
        return value;
      },
      detach: () => {
        actions = null;
      },
    },
    storage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
    },
  });
  return {
    renderer,
    saved,
    get published() {
      return published;
    },
    get actions() {
      return actions;
    },
    destroy() {
      sky.destroy();
      unbind();
      renderer.destroy();
    },
  };
}

test('sky is fixed independently of retired saved preferences', () => {
  const fixture = setup(
    new Map([
      [
        'godsEyeView.viewSky',
        JSON.stringify({
          atmosphere: false,
          stars: false,
          sun: true,
          moon: true,
          milkyWay: 1,
          lighting: false,
        }),
      ],
    ]),
  );
  try {
    const sky = fixture.renderer.globe.sky.get();
    assert.equal(sky.atmosphere, true);
    assert.equal(sky.stars, true);
    assert.equal(sky.sun, false);
    assert.equal(sky.moon, false);
    assert.equal(sky.milkyWay, 0);
    assert.deepEqual(fixture.published, { switches: { lighting: false } });
    assert.throws(
      () => fixture.actions.setSkySwitch('stars', false),
      /Unknown sky control/,
    );
    assert.throws(
      () => fixture.actions.setSkySwitch('lighting', 'false'),
      /must be boolean/,
    );
    fixture.actions.setSkySwitch('lighting', true);
    assert.equal(fixture.renderer.globe.sky.get().lighting, true);
    const restored = setup(fixture.saved);
    assert.equal(restored.renderer.globe.sky.get().lighting, true);
    restored.destroy();
  } finally {
    fixture.destroy();
  }
  assert.equal(fixture.actions, null);
  assert.equal(fixture.published, null);
});

test('day/night lighting defaults on', () => {
  const fixture = setup();
  assert.equal(fixture.renderer.globe.sky.get().lighting, true);
  fixture.destroy();
});

test('opaque data maps keep scale colors unshaded and restore the latest lighting preference', (t) => {
  let state = { basemapSuppressed: false };
  const listeners = new Set();
  const maps = {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const fixture = setup(new Map(), maps, { fog: true });
  const sky = fixture.renderer.globe.sky;
  const set = t.mock.method(sky, 'set');
  const suppress = (value) => {
    state = { basemapSuppressed: value };
    for (const listener of listeners) listener(state);
  };
  try {
    suppress(true);
    for (const key of ['atmosphere', 'fog', 'lighting'])
      assert.equal(sky.get()[key], false);
    assert.equal(
      fixture.published.switches.lighting,
      true,
      'the switch retains the user preference',
    );
    assert.equal(
      fixture.saved.size,
      0,
      'a temporary display override is not persisted',
    );
    fixture.actions.setSkySwitch('lighting', false);
    suppress(false);
    assert.equal(sky.get().lighting, false);
    assert.equal(sky.get().atmosphere, true);
    assert.equal(sky.get().fog, true);
    sky.set({ fog: false });
    fixture.actions.setSkySwitch('lighting', true);
    assert.equal(
      sky.get().fog,
      false,
      'ordinary lighting changes leave fog untouched',
    );
    suppress(true);
    fixture.actions.setSkySwitch('lighting', true);
    assert.equal(
      sky.get().lighting,
      false,
      'data colors ignore lighting changes until the basemap returns',
    );
    assert.equal(
      JSON.parse(fixture.saved.get('godsEyeView.viewSky')).lighting,
      true,
    );
    suppress(false);
    assert.equal(sky.get().lighting, true);
    assert.equal(
      sky.get().fog,
      false,
      'each data-only visit restores the latest normal fog state',
    );
    sky.set({ fog: true });
    suppress(true);
  } finally {
    fixture.destroy();
  }
  assert.equal(listeners.size, 0);
  assert.deepEqual(set.mock.calls.at(-1).arguments[0], {
    atmosphere: true,
    lighting: true,
    fog: true,
  });
});

test('restoring an already active data-only map starts without atmospheric washout', () => {
  const fixture = setup(new Map(), {
    getState: () => ({ basemapSuppressed: true }),
    subscribe: () => () => {},
  });
  try {
    const sky = fixture.renderer.globe.sky.get();
    assert.equal(sky.atmosphere, false);
    assert.equal(sky.lighting, false);
    assert.equal(sky.fog, false);
  } finally {
    fixture.destroy();
  }
});

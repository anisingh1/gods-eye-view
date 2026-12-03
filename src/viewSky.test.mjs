import assert from 'node:assert/strict';
import test from 'node:test';
import { bindRenderer } from './render/rendererOf.js';
import { createStubRenderer } from './render/stub/index.js';
import { createViewSky } from './viewSky.js';

function setup(saved = new Map()) {
  const renderer = createStubRenderer();
  const host = {};
  const unbind = bindRenderer(host, renderer);
  let published;
  let actions;
  const sky = createViewSky(host, {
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

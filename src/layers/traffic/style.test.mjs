// src/layers/traffic/style.test.mjs — the traffic layer keeps its dot
// colours as renderer colours and paints them onto the points' items as the
// colours they always were.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { createStyle } from './style.js';
import { FLOW_BUCKET_COLORS, JAM_DOT_FAR_SCALE } from './policy.js';
import { createState } from './state.js';
import { createAnimation } from './animation.js';
import { createModel } from './model.js';
import { createLifecycle } from './lifecycle.js';
import { createControls } from './controls.js';
import { bindRenderer } from '../../render/rendererOf.js';
import { fakeDrawPort } from '../../testSupport/fakeDrawPort.mjs';

/** A renderer colour (`[r, g, b, a]`) as Cesium draws it. */
const asColor = (rgba) => new Cesium.Color(...rgba);

function style() {
  const state = createState({ services: {} });
  const parts = {};
  parts.style = createStyle({ state, services: {}, parts, source: {} });
  return { state, style: parts.style };
}

test('traffic uses the shipped bucket colours, one per bucket', () => {
  const { style: s } = style();
  for (const bucket of ['free', 'slow', 'jam'])
    assert.equal(s.dotColor(bucket), FLOW_BUCKET_COLORS[bucket]);
  assert.ok(
    Cesium.Color.equals(
      asColor(s.dotColor(null)),
      Cesium.Color.WHITE.withAlpha(0.85),
    ),
  );
  assert.equal(s.dotColor('jam'), s.dotColor('jam'), 'one colour per bucket');
});

test('a dot is painted, shown and emphasised on its point', () => {
  const { state, style: s } = style();
  state._fadeScaleFar = 9000;
  const dot = { point: { show: true, color: null } };
  s.paintDot(dot, 'slow');
  assert.equal(dot.point.color, s.dotColor('slow'));
  s.showDot(dot, false);
  assert.equal(dot.point.show, false);
  s.emphasizeJamDot(dot);
  assert.deepEqual(dot.point.scaleByDistance, {
    near: 100,
    nearValue: 1.5,
    far: 9000,
    farValue: JAM_DOT_FAR_SCALE,
  });
});

test('traffic spawn and late-flow recoloring preserve normal sizes, alpha and distance fades', (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  t.mock.method(Date, 'now', () => 10_000);
  const state = createState({ source: {} });
  const parts = {
    rendering: {
      rebuildHeatLines() {},
      visibleRoadsForAltitude: (roads) => roads,
    },
  };
  const context = {
    state,
    parts,
    services: {
      render: { holdContinuousRender() {}, releaseContinuousRender() {} },
    },
  };
  parts.style = createStyle(context);
  parts.model = createModel(context);
  parts.animation = createAnimation(context);
  state._enabled = true;
  state._liveMode = true;
  for (const [type, base] of [
    ['motorway', 6],
    ['primary', 5],
    ['residential', 4],
  ]) {
    for (const [level, bucket] of [
      [null, null],
      [0.9, 'free'],
      [0.6, 'slow'],
      [0.2, 'jam'],
    ]) {
      const road = {
        type,
        flow: level === null ? null : { level },
        waypoints: [
          { x: 6378137, y: 0, z: 3 },
          { x: 6378137, y: 100, z: 3 },
        ],
        segmentDist: [100],
        oneway: 1,
      };
      state._roads.push(road);
      parts.animation.spawnDotsForRoad(road, 1000, 1);
      const dot = state._dots.at(-1);
      assert.equal(dot.point.color, parts.style.dotColor(bucket));
      assert.equal(dot.point.color[3], bucket ? 0.9 : 0.85);
      assert.equal(dot.point.pixelSize, base + (bucket === 'jam' ? 1 : 0));
      assert.equal(dot.point.outlineWidth, undefined);
      assert.deepEqual(dot.point.fadeByDistance, {
        near: 100,
        nearValue: 1,
        far: 10000,
        farValue: 0,
      });
      assert.deepEqual(dot.point.scaleByDistance, {
        near: 100,
        nearValue: 1.5,
        far: 8000,
        farValue: bucket === 'jam' ? 0.55 : 0.3,
      });
      road.flow = { level: bucket === 'jam' ? 0.9 : 0.2 };
    }
  }
  const points = state._dots.map((dot) => dot.point);
  parts.model.recolorDotsInPlace('normal styling');
  for (const [i, dot] of state._dots.entries()) {
    assert.equal(dot.point, points[i], 'late flow preserves point identity');
    assert.equal(dot.point.color, FLOW_BUCKET_COLORS[dot.bucket]);
    assert.equal(
      dot.nominalSize,
      parts.style.baseDotSize(dot.road.type) + (dot.bucket === 'jam' ? 1 : 0),
    );
    assert.equal(dot.point.outlineWidth, undefined);
  }
});

test('traffic init and restored parameters do not acquire retired visual state', (t) => {
  const state = createState({ source: {} });
  const draw = fakeDrawPort();
  const viewer = {};
  bindRenderer(viewer, { draw });
  const window = globalThis.window;
  const document = globalThis.document;
  const events = new EventTarget();
  const listeners = [];
  t.mock.method(events, 'addEventListener', (name) => listeners.push(name));
  globalThis.window = events;
  globalThis.document = {
    documentElement: { dataset: { gevStyle: 'surveillance' } },
  };
  t.after(() => {
    globalThis.window = window;
    globalThis.document = document;
  });
  const context = { state, parts: {}, source: {} };
  createLifecycle(context).methods.init(viewer);
  assert.deepEqual(listeners, [], 'no retired style-event subscription');
  const controls = createControls(context).methods;
  controls.setParams({ presetDots: 'on', densityScale: 1.4, speedScale: 1.2 });
  assert.deepEqual(controls.getParams(), {
    roadMode: null,
    lines: false,
    dots: true,
    densityScale: 1.4,
    speedScale: 1.2,
    uncoveredRoads: 'sim',
    jamViz: 'density',
  });
  assert.equal(state._stylePreset, undefined);
  assert.equal(state._activeBucketColors, undefined);
});

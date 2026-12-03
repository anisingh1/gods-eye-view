import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as Cesium from 'cesium';

const engineUrl = import.meta.resolve('cesium');
const fakeUrl = `data:text/javascript,${encodeURIComponent(`
  export * from ${JSON.stringify(engineUrl)};
  export const controls = {};
  export class CesiumWidget {
    constructor(container, options) {
      return controls.createWidget(container, options);
    }
  }
  export const Model = {
    fromGltfAsync(options) { return controls.loadModel(options); },
  };
`)}`;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === 'cesium' &&
      context.parentURL === new URL('./cardPreviews.js', import.meta.url).href
    )
      return { url: fakeUrl, shortCircuit: true };
    return next(specifier, context);
  },
});
const { controls } = await import(fakeUrl);
const { cesiumCardPreviews } = await import('./cardPreviews.js');
hook.deregister();

function harness(t) {
  let resolveModel;
  let rejectModel;
  const pending = new Promise((resolve, reject) => {
    resolveModel = resolve;
    rejectModel = reject;
  });
  const calls = {
    renders: 0,
    resizes: 0,
    destroyed: 0,
    released: 0,
    added: [],
    poses: [],
  };
  const widget = {
    useDefaultRenderLoop: true,
    scene: {
      screenSpaceCameraController: { enableInputs: true },
      preRender: new Cesium.Event(),
      context: {
        _gl: {
          getExtension: (name) => {
            assert.equal(name, 'WEBGL_lose_context');
            return { loseContext: () => calls.released++ };
          },
        },
      },
      primitives: {
        add: (model) => {
          calls.added.push(model);
          return model;
        },
      },
    },
    camera: { lookAt: (...args) => calls.poses.push(args) },
    resize: () => calls.resizes++,
    render: () => calls.renders++,
    isDestroyed: () => calls.destroyed > 0,
    destroy: () => calls.destroyed++,
  };
  const document = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  t.after(() => {
    globalThis.document = document;
  });
  controls.createWidget = (container, options) => {
    calls.container = container;
    calls.widgetOptions = options;
    return widget;
  };
  controls.loadModel = (options) => {
    calls.modelOptions = options;
    return pending;
  };
  const model = {
    readyEvent: new Cesium.Event(),
    errorEvent: new Cesium.Event(),
    boundingSphere: new Cesium.BoundingSphere(
      Cesium.Cartesian3.fromDegrees(0, 0),
      20,
    ),
    destroy: () => calls.destroyed++,
  };
  return { calls, widget, model, resolveModel, rejectModel };
}

test('model previews retain glTF options, rendering suspension and owned cleanup', async (t) => {
  const h = harness(t);
  const container = {};
  const gltf = new Uint8Array([1, 2, 3]);
  const phases = [];
  let failures = 0;
  const preview = cesiumCardPreviews.model(
    container,
    { gltf, basePath: '/models/', heading: 30, viewRange: 2.5 },
    { onPhase: (phase) => phases.push(phase), onFailed: () => failures++ },
  );
  assert.equal(h.calls.container, container);
  assert.equal(h.calls.modelOptions.gltf, gltf);
  assert.equal(h.calls.modelOptions.basePath, '/models/');
  assert.ok(h.calls.modelOptions.customShader instanceof Cesium.CustomShader);
  assert.equal(h.calls.widgetOptions.globe, false);
  assert.equal(h.widget.scene.screenSpaceCameraController.enableInputs, false);
  preview.setActive(false);
  assert.equal(
    h.widget.useDefaultRenderLoop,
    true,
    'load a resting frame first',
  );
  h.resolveModel(h.model);
  await Promise.resolve();
  h.model.readyEvent.raiseEvent();
  assert.deepEqual(h.calls.added, [h.model]);
  assert.equal(h.widget.useDefaultRenderLoop, false);
  assert.equal(h.calls.poses[0][1].range, 50);
  assert.equal(h.widget.scene.preRender.numberOfListeners, 1);
  const before = h.calls.renders;
  preview.setActive(true);
  assert.equal(h.widget.useDefaultRenderLoop, true);
  assert.equal(h.calls.renders, before + 1, 'resume draws immediately');
  assert.equal(h.calls.resizes, 1);
  h.widget.scene.preRender.raiseEvent();
  assert.ok(h.calls.poses.length > 1, 'frame hook continues model animation');
  assert.deepEqual(phases, []);
  preview.update();
  assert.equal(failures, 0);
  preview.destroy();
  preview.destroy();
  assert.equal(h.widget.scene.preRender.numberOfListeners, 0);
  assert.equal(h.calls.destroyed, 1);
  assert.equal(h.calls.released, 1);
});

test('a late model is destroyed instead of attached after preview teardown', async (t) => {
  const h = harness(t);
  const preview = cesiumCardPreviews.model({}, { gltf: new ArrayBuffer(4) });
  preview.destroy();
  h.resolveModel(h.model);
  await Promise.resolve();
  assert.deepEqual(h.calls.added, []);
  assert.equal(h.calls.destroyed, 2, 'widget and late model both released');
  assert.equal(h.calls.released, 1);
  assert.equal(h.widget.scene.preRender.numberOfListeners, 0);
});

test('model acquisition failure notifies its owner and remains disposable', async (t) => {
  const h = harness(t);
  let failures = 0;
  const preview = cesiumCardPreviews.model(
    {},
    { gltf: new Uint8Array() },
    { onFailed: () => failures++ },
  );
  h.rejectModel(new Error('invalid glTF'));
  await Promise.resolve();
  assert.equal(failures, 1);
  assert.deepEqual(h.calls.added, []);
  preview.destroy();
  assert.equal(h.calls.destroyed, 1);
  assert.equal(h.calls.released, 1);
});

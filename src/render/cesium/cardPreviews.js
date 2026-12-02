/**
 * @module render/cesium/cardPreviews
 * @description Generic glTF model previews on the Cesium renderer. Each
 * draws in a small Cesium scene of its own inside the element it is given,
 * and is torn down with its owner. The
 * application reaches them through the `cardPreviews` application hook
 * (`render/applicationHooks.js`); the card's words, figures and HUD stay
 * the application's.
 *
 * Every preview is `{setActive(active), update(values), destroy()}`: a
 * hidden one stops drawing and rests on its last frame, and shown again it
 * draws once straight away so there is no gap. A preview that cannot be
 * made calls its `onFailed`.
 */
import * as Cesium from 'cesium';
import { webglContext } from './internals.js';

/**
 * Destroy a preview's widget and free its WebGL context. A browser keeps
 * only a handful of contexts open and drops the oldest, the main globe's,
 * when there are too many; a destroyed widget's context is otherwise freed
 * only when garbage is collected, so flicking through cards could push the
 * globe's out.
 * @param {Cesium.CesiumWidget|null} widget
 */
function destroyWidget(widget) {
  if (!widget || widget.isDestroyed()) return;
  let gl = null;
  try {
    gl = webglContext(widget.scene) ?? null;
  } catch {
    gl = null;
  }
  widget.destroy();
  try {
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext();
  } catch {
    // Nothing more can be done; the context goes when it is collected.
  }
}

/** A small widget with no input, credits or render-loop error panel. */
function createWidget(container, options) {
  const widget = new Cesium.CesiumWidget(container, {
    skyBox: false,
    scene3DOnly: true,
    shadows: false,
    showRenderLoopErrors: false,
    // The globe's own credits already show; a preview's go in its corner.
    creditContainer: document.createElement('div'),
    ...options,
  });
  widget.scene.screenSpaceCameraController.enableInputs = false;
  return widget;
}

/**
 * Stops a hidden widget's render loop once `ready()` says it has something
 * to rest on; shown again, it draws once at once.
 */
function renderLoopSwitch(widget, ready = () => true) {
  let active = true;
  const sync = () => {
    if (widget.isDestroyed()) return;
    const run = active || !ready();
    if (run && !widget.useDefaultRenderLoop) {
      widget.resize();
      widget.render();
    }
    widget.useDefaultRenderLoop = run;
  };
  return {
    sync,
    set(next) {
      active = Boolean(next);
      sync();
    },
  };
}

const reducedMotion = () =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

// ── The turning model ──────────────────────────────────────────────────

/** How long each look lasts, and each reveal between them, in turns. */
const PLAIN_TURNS = 1;
const SCAN_TURNS = 0.3;
const REVEAL_TURNS = 0.07;
/** How long (ms) the plain model holds after the reveal before a cycle ends. */
const HOLD_MS = 700;
/** How fast the model turns, in radians a millisecond (about 0.3 a second). */
const TURN_PER_MS = 0.0003;

// Model space, normalised so the model reaches about 1.7 from its centre.
// u_reveal runs 0 to 2: from 0 to 1 the edge grows from the centre and
// leaves wire inside it; at 1 it is all wire; from 1 to 2 it grows again and
// leaves the model inside it. Outside that range the model draws as it is.
const LOOK_SHADER = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  if (u_reveal <= 0.0 || u_reveal >= 2.0) return;
  vec3 p = fsInput.attributes.positionMC / u_half;
  bool entering = u_reveal < 1.0;
  float r = length(p);
  float front = mix(0.0, 1.8, entering ? u_reveal : u_reveal - 1.0);
  float edge = 1.0 - smoothstep(0.0, 0.05, abs(r - front));
  vec3 white = vec3(0.9, 0.96, 1.0);
  bool wire = entering ? r < front : r > front;
  if (!wire) {
    material.emissive += white * edge * 1.4;
    return;
  }
  // A fine grid: many small cells, hairline lines.
  vec3 q = p * 18.0;
  vec3 g = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec3(1e-4));
  float line = (1.0 - clamp(min(min(g.x, g.y), g.z) * 2.4, 0.0, 1.0)) * 0.7;
  vec3 base = material.diffuse;
  // Opaque: a near-black body with white lines on it and its own colour
  // faintly through, which reads as a wireframe against the dark card (a
  // translucent model does not blend onto this scene's transparent canvas).
  material.diffuse = base * 0.12 + vec3(0.015, 0.02, 0.03);
  material.specular = vec3(0.0);
  material.emissive = white * line + base * 0.35 + white * edge * 1.4;
}`;

/**
 * A glTF model turning slowly, with no globe, sky or imagery. Its
 * look changes as it turns: a whole rotation as it is, then a short
 * wireframe scan (under a third of a turn), then round again; each change is
 * a reveal, a bright ring growing from the model's centre to its edges. One
 * custom shader does it, driven by a uniform, because a shader set on a
 * model after it is ready does nothing in this Cesium. Under reduced motion
 * there is no scan.
 *
 * `onPhase('plain'|'scan')` says when the look changes; `onCycle(ms)` when a
 * look and its scan end, with the drawing time they took, so the card can
 * give another view the same time.
 * @param {HTMLElement} container
 * @param {{gltf: Uint8Array|ArrayBuffer, basePath?: string, heading?: number,
 *   viewRange?: number}} model The GLB's bytes; the heading (degrees) it
 *   starts facing; how far the camera stands, in bounding radii.
 * @param {{onPhase?: (phase: string) => void, onCycle?: (ms: number) => void,
 *   onFailed?: () => void}} [events]
 */
function modelPreview(
  container,
  { gltf, basePath, heading = 0, viewRange = 1.9 },
  { onPhase = () => {}, onCycle = () => {}, onFailed = () => {} } = {},
) {
  let widget = null;
  let model = null;
  let loaded = false;
  let removeTick = null;
  let loop = null;
  const fail = () => {
    if (!widget) return;
    onFailed();
  };
  try {
    widget = createWidget(container, {
      globe: false,
      skyAtmosphere: false,
      baseLayer: false,
      contextOptions: { webgl: { alpha: true, antialias: true } },
    });
    const { scene } = widget;
    scene.backgroundColor = Cesium.Color.TRANSPARENT;
    scene.light = new Cesium.DirectionalLight({
      direction: Cesium.Cartesian3.normalize(
        new Cesium.Cartesian3(-0.4, -0.6, -0.7),
        new Cesium.Cartesian3(),
      ),
      intensity: 2.4,
    });
    loop = renderLoopSwitch(widget, () => loaded);
  } catch {
    onFailed();
    return { setActive() {}, update() {}, destroy() {} };
  }

  const shader = new Cesium.CustomShader({
    uniforms: {
      u_reveal: { type: Cesium.UniformType.FLOAT, value: 0 },
      u_half: { type: Cesium.UniformType.FLOAT, value: 20 },
    },
    fragmentShaderText: LOOK_SHADER,
  });
  const origin = Cesium.Cartesian3.fromDegrees(0, 0, 0);

  const start = (sphere) => {
    // The model reaches about 0.6 of its bounding radius from the centre.
    shader.setUniform('u_half', sphere.radius * 0.6);
    const first = Cesium.Math.toRadians(heading + 140);
    let turn = first;
    let phase = 'plain';
    let cycleMs = 0;
    let lastFrame = performance.now();
    let holdMs = null;
    const still = reducedMotion();
    const range = sphere.radius * viewRange;
    const pitch = Cesium.Math.toRadians(-18);
    const ease = (x) => x * x * (3 - 2 * x);
    const frame = () => {
      // Only time spent drawing counts: a hidden preview stops drawing.
      const now = performance.now();
      const drawn = now - lastFrame < 250 ? now - lastFrame : 0;
      lastFrame = now;
      // A steady turn whatever the display's refresh rate; still under
      // reduced motion.
      if (!still) turn += TURN_PER_MS * drawn;
      const turns = (turn - first) / (2 * Math.PI);
      // Where in the scan it is, and from that how far each reveal has gone.
      const into = (turns % (PLAIN_TURNS + SCAN_TURNS)) - PLAIN_TURNS;
      let reveal = 0;
      if (!still && into >= 0) {
        if (into < REVEAL_TURNS) reveal = ease(into / REVEAL_TURNS);
        else if (into > SCAN_TURNS - REVEAL_TURNS)
          reveal =
            1 + ease((into - (SCAN_TURNS - REVEAL_TURNS)) / REVEAL_TURNS);
        else reveal = 1;
      }
      const next = reveal > 0 && reveal < 2 ? 'scan' : 'plain';
      cycleMs += drawn;
      // The cycle ends once the reveal back to the model has finished and
      // the plain model has held a moment, never mid-reveal.
      if (phase === 'scan' && next === 'plain') holdMs = 0;
      if (holdMs !== null && next === 'plain') {
        holdMs += drawn;
        if (holdMs >= HOLD_MS) {
          onCycle(cycleMs);
          cycleMs = 0;
          holdMs = null;
        }
      }
      if (next !== phase) {
        phase = next;
        onPhase(phase);
      }
      shader.setUniform('u_reveal', reveal);
      widget.camera.lookAt(
        sphere.center,
        new Cesium.HeadingPitchRange(turn, pitch, range),
      );
    };
    frame();
    removeTick = widget.scene.preRender.addEventListener(frame);
    widget.render();
    loaded = true;
    loop.sync();
  };

  Cesium.Model.fromGltfAsync({
    gltf,
    basePath,
    customShader: shader,
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(origin),
    // A light rim so the mesh reads against the dark card.
    silhouetteColor: Cesium.Color.WHITE.withAlpha(0.3),
    silhouetteSize: 1,
  }).then((made) => {
    if (!widget) {
      made.destroy();
      return;
    }
    model = widget.scene.primitives.add(made);
    model.readyEvent.addEventListener(() => {
      if (widget) start(model.boundingSphere);
    });
    model.errorEvent?.addEventListener?.(fail);
  }, fail);

  return {
    setActive: (active) => loop.set(active),
    update() {},
    destroy() {
      removeTick?.();
      removeTick = null;
      const gone = widget;
      widget = null;
      model = null;
      destroyWidget(gone);
    },
  };
}

/**
 * The card previews, as the `cardPreviews` application hook hands them.
 * @type {Readonly<{model: typeof modelPreview}>}
 */
export const cesiumCardPreviews = Object.freeze({
  model: modelPreview,
});

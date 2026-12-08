/**
 * Fixed sky presentation with persisted Day & Night lighting.
 * Opaque data-only maps temporarily bypass atmospheric and solar shading.
 */
import { findGlobe } from './render/rendererOf.js';

const STORAGE_KEY = 'godsEyeView.viewSky';
/** The switches the panel lists, in its order. */
const SKY_SWITCHES = Object.freeze(['lighting']);

/** The saved choice: only the settings the user set, each checked. */
function readSaved(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return {};
    const choice = {};
    for (const key of SKY_SWITCHES)
      if (typeof saved[key] === 'boolean') choice[key] = saved[key];
    return choice;
  } catch {
    return {};
  }
}

/**
 * @param {object} viewer The scene host a renderer is bound to.
 * @param {object} options
 * @param {{publishSky: Function, connect: Function, detach: Function}} options.store
 *   The Display store: sky state and its controls.
 * @param {Storage} [options.storage]
 * @param {{getState: Function, subscribe: Function}} [options.maps]
 *   Data-only map state; display overrides never replace saved preferences.
 * @returns {{destroy: () => void}}
 */
export function createViewSky(
  viewer,
  { store, storage = globalThis.localStorage, maps = null },
) {
  const sky = findGlobe(viewer)?.sky ?? null;
  if (!sky) {
    store.publishSky(null);
    return { destroy() {} };
  }
  const saved = readSaved(storage);
  const choice = { lighting: saved.lighting ?? true };
  let normalFog = sky.get().fog;
  let dataOnly = Boolean(maps?.getState().basemapSuppressed);
  sky.set({
    stars: true,
    sun: false,
    moon: false,
    milkyWay: 0,
  });
  function draw(restoreFog = false) {
    sky.set({
      atmosphere: !dataOnly,
      lighting: !dataOnly && choice.lighting,
      ...(dataOnly || restoreFog ? { fog: dataOnly ? false : normalFog } : {}),
    });
  }
  draw();
  const offMaps = maps?.subscribe((state) => {
    const next = Boolean(state.basemapSuppressed);
    if (next === dataOnly) return;
    if (next) normalFog = sky.get().fog;
    dataOnly = next;
    draw(true);
  });

  function publish() {
    store.publishSky({
      switches: Object.fromEntries(
        SKY_SWITCHES.map((key) => [key, choice[key]]),
      ),
    });
  }

  function save() {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(choice));
    } catch {
      // Private mode: the choice lasts the visit.
    }
  }

  function apply(change) {
    Object.assign(choice, change);
    draw();
    save();
    publish();
  }

  const token = store.connect({
    setSkySwitch(key, on) {
      if (!SKY_SWITCHES.includes(key))
        throw new TypeError(`Unknown sky control: ${key}`);
      if (typeof on !== 'boolean')
        throw new TypeError('Day/night lighting must be boolean');
      apply({ [key]: Boolean(on) });
    },
  });

  publish();

  return {
    destroy() {
      offMaps?.();
      if (dataOnly) {
        dataOnly = false;
        draw(true);
      }
      if (token) store.detach(token);
      store.publishSky(null);
    },
  };
}

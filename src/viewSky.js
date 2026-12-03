/**
 * Fixed sky presentation with persisted Day & Night lighting.
 * Atmosphere and stars remain on; Sun, Moon and Milky Way remain off.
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
 * @returns {{destroy: () => void}}
 */
export function createViewSky(
  viewer,
  { store, storage = globalThis.localStorage },
) {
  const sky = findGlobe(viewer)?.sky ?? null;
  if (!sky) {
    store.publishSky(null);
    return { destroy() {} };
  }
  const saved = readSaved(storage);
  const choice = { lighting: saved.lighting ?? true };
  sky.set({
    atmosphere: true,
    lighting: choice.lighting,
    stars: true,
    sun: false,
    moon: false,
    milkyWay: 0,
  });

  function publish() {
    const shown = sky.get();
    store.publishSky({
      switches: Object.fromEntries(
        SKY_SWITCHES.map((key) => [key, Boolean(shown[key])]),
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
    sky.set(change);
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
      if (token) store.detach(token);
      store.publishSky(null);
    },
  };
}

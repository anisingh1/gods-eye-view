import { findGlobe, findFrame } from '../../render/rendererOf.js';
import { t } from '../../i18n/index.js';

/** Satellite congestion tiles stay active at every camera height; dots remain local. */
export function createRaster({ state, parts, source }) {
  let layer = null;
  let timer = null;
  let generation = 0;
  let loaded = 0;
  let lastUpdate = null;
  const errors = new Map();
  const stale = new Set();
  const globe = () => findGlobe(state._viewer);
  const clear = () => {
    generation++;
    clearInterval(timer);
    timer = null;
    layer?.remove();
    layer = null;
    loaded = 0;
    lastUpdate = null;
    errors.clear();
    stale.clear();
  };
  const sync = (refresh = false) => {
    if (
      !state._rasterSupported ||
      !state._enabled ||
      !state._liveMode ||
      !state._showLines
    ) {
      clear();
      return;
    }
    if (layer && !refresh) return;
    clear();
    const current = generation;
    try {
      layer = globe().imagery.add(
        source.flowImagery({
          at: Date.now(),
          onTile({ key, stale: cached, at }) {
            if (current !== generation) return;
            loaded++;
            lastUpdate = at;
            errors.delete(key);
            if (cached) stale.add(key);
            else stale.delete(key);
          },
          onError(error, key) {
            if (current !== generation) return;
            errors.set(key, parts.flow.deriveTrafficFlowError(error));
            console.warn('[Traffic tiles]', error);
          },
        }),
      );
      layer.drapeOn = 'surface';
      layer.lit = false;
      layer.on('tileError', ({ tile, status }) => {
        if (current !== generation) return;
        const message = `TomTom traffic tile could not be rendered${status ? ` (HTTP ${status})` : ''}.`;
        errors.set(`${tile.level}/${tile.x}/${tile.y}`, message);
        console.warn('[Traffic tiles]', message, tile);
      });
    } catch (error) {
      clear();
      state._flowError = error.message;
      console.warn('[Traffic tiles]', error);
      return;
    }
    timer = setInterval(() => sync(true), 120_000);
    findFrame(state._viewer)?.requestRender('traffic-tiles');
  };
  return {
    init() {
      state._rasterSupported = Boolean(globe()?.imagery && source.flowImagery);
    },
    enable() {
      if (!state._rasterSupported) return;
      parts.flow
        .ensureFlowStatus()
        .then(() => {
          if (state._enabled) sync();
        })
        .catch((error) => {
          state._flowError = error.message;
          errors.set('status', error.message);
          console.warn('[Traffic tiles]', error);
        });
    },
    sync,
    clear,
    coversSurface: () =>
      Boolean(layer && globe()?.isGlobeVisible?.() !== false),
    health() {
      const active = Boolean(layer && globe()?.isGlobeVisible?.() !== false);
      return {
        active,
        loaded: active ? loaded : 0,
        loading: active && loaded === 0 && errors.size === 0,
        lastUpdate: active ? lastUpdate : null,
        stale: active && stale.size > 0,
        error: active ? [...errors.values()][0] || null : null,
        label:
          active && loaded > 0
            ? stale.size
              ? t('STALE · TomTom traffic tiles')
              : t('LIVE · TomTom traffic tiles')
            : null,
      };
    },
  };
}

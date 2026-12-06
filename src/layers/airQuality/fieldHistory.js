import { createHistoryCache } from '../../sources/historyCache.js';
import { FIELD_IDS, fieldLayout, readFieldStep } from './field.js';

const MAX_HISTORY_BYTES = 128 * 1024 * 1024;

/** One model run's validated grids, independent of the selected pollutant. */
export function createFieldHistory(source) {
  let manifest = null;
  let layout = null;
  let cache = null;
  return {
    setManifest(next) {
      const key = JSON.stringify([
        next.run,
        fieldLayout(next),
        next.global.steps,
        next.europe?.steps,
      ]);
      if (key === layout) return;
      cache?.clear();
      layout = key;
      manifest = next;
      const held = next;
      cache = createHistoryCache({
        maxBytes: MAX_HISTORY_BYTES,
        maxEntries: held.global.steps.length,
        timeoutMs: (step) =>
          45_000 +
          (FIELD_IDS.length *
            2 *
            (held.global.width * held.global.height +
              (held.europe?.steps.includes(step)
                ? held.europe.width * held.europe.height
                : 0))) /
            125,
        sizeOf: (grids) =>
          Object.values(grids).reduce(
            (total, region) =>
              total +
              Object.values(region).reduce(
                (sum, values) => sum + values.byteLength,
                0,
              ),
            0,
          ),
        async load(step, { signal }) {
          const raw = await source.getStep(step, { signal, run: held.run });
          signal.throwIfAborted();
          return readFieldStep(held, step, raw);
        },
      });
    },
    getKey: () => layout,
    invalidate: (step) => cache?.invalidate(step),
    getStep(step, { signal, run }) {
      if (!cache || manifest.run !== run)
        throw Object.assign(new Error('Air-quality field run changed'), {
          code: 'run_changed',
        });
      return cache.get(step, { signal });
    },
    preload(options) {
      return cache.preload(manifest.global.steps, options);
    },
    clear() {
      cache?.clear();
      cache = null;
      manifest = layout = null;
    },
  };
}

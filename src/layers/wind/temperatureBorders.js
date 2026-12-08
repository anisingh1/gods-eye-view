import { findCamera, findDraw, findFrame } from '../../render/rendererOf.js';
import {
  loadRadioCountryBorders,
  radioCountryBorderDetail,
} from '../radio/countryBorders.js';

let instances = 0;

/** Radio's political boundaries, drawn above the opaque temperature field. */
export function createTemperatureBorders({
  getViewer,
  loadBorders = loadRadioCountryBorders,
} = {}) {
  let sets = null;
  let detail = null;
  let generation = 0;
  let shown = false;
  let offCamera = null;

  function refresh() {
    if (!shown || !sets) return;
    const viewer = getViewer();
    const next = radioCountryBorderDetail(
      findCamera(viewer)?.pose()?.height ?? Infinity,
      detail,
    );
    if (detail === next) return;
    detail = next;
    const current = ++generation;
    void loadBorders(next)
      .then((items) => {
        if (!shown || !sets || generation !== current) return;
        sets.shadows.set(
          items.map((item) => ({
            ...item,
            widthPx: 2.5,
            style: { kind: 'solid', color: [0, 0, 0, 0.65] },
          })),
        );
        sets.borders.set(items);
        findFrame(viewer)?.requestRender('temperature-borders');
      })
      .catch((error) => {
        if (generation !== current) return;
        detail = null;
        console.warn(
          '[Data:Temperature] Country borders failed to load:',
          error,
        );
      });
  }

  return {
    start() {
      if (shown) return;
      const viewer = getViewer();
      const draw = findDraw(viewer);
      if (!draw?.lines) return;
      if (!sets) {
        const id = `temperature:${++instances}`;
        // Terrain draping batches solid lines instead of creating a primitive per ring.
        const spec = { clampTo: 'terrain', pickable: false, show: false };
        sets = {
          shadows: draw.lines({
            ...spec,
            id: `${id}:country-border-shadows`,
            drawOrder: -2,
          }),
          borders: draw.lines({
            ...spec,
            id: `${id}:country-borders`,
            drawOrder: -1,
          }),
        };
      }
      shown = true;
      for (const set of Object.values(sets)) set.show = true;
      offCamera = findCamera(viewer)?.on('moveEnd', refresh) ?? null;
      refresh();
    },
    stop() {
      shown = false;
      generation++;
      detail = null;
      offCamera?.();
      offCamera = null;
      if (sets) for (const set of Object.values(sets)) set.show = false;
    },
    destroy() {
      this.stop();
      if (sets) for (const set of Object.values(sets)) set.dispose();
      sets = null;
    },
  };
}

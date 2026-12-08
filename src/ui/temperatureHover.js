import {
  canvasOf,
  findCamera,
  findInput,
  findQuery,
} from '../render/rendererOf.js';
import { toLonLatH } from '../geo/ellipsoid.js';
import { useWindInspectionStore } from './stores/windInspection.js';
import { applicationPinia } from './vueRuntime.js';

/** Passive, frame-coalesced sampling of the displayed field, never an API call. */
export function createTemperatureHover({
  viewer,
  sample,
  store = useWindInspectionStore(applicationPinia()),
}) {
  const owner = {};
  const canvas = canvasOf(viewer);
  const container = viewer?.container;
  const input = findInput(viewer);
  const query = findQuery(viewer);
  let removers = [];
  let frame = null;
  let pointer = null;
  let pressed = false;
  const clear = () => {
    if (frame !== null) globalThis.cancelAnimationFrame(frame);
    frame = null;
    pointer = null;
    if (store.temperatureHover?.owner === owner)
      store.publishTemperatureHover(null);
  };
  const paint = () => {
    frame = null;
    if (!pointer) return;
    const position = query.pickEllipsoid(pointer.x, pointer.y);
    const point = position ? toLonLatH(position) : null;
    const reading = point ? sample(point.lat, point.lon) : null;
    if (!reading) {
      clear();
      return;
    }
    const canvasRect = canvas.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    store.publishTemperatureHover({
      owner,
      container,
      ...reading,
      left: Math.max(
        8,
        Math.min(
          containerRect.width - 110,
          pointer.x + canvasRect.left - containerRect.left + 16,
        ),
      ),
      top: Math.max(
        8,
        Math.min(
          containerRect.height - 44,
          pointer.y + canvasRect.top - containerRect.top + 16,
        ),
      ),
    });
  };
  return {
    start() {
      if (
        removers.length ||
        !canvas?.addEventListener ||
        !container?.ownerDocument ||
        !input ||
        !query
      )
        return;
      const listen = (target, type, fn) => {
        if (!target?.addEventListener) return;
        target.addEventListener(type, fn);
        removers.push(() => target.removeEventListener(type, fn));
      };
      removers.push(
        input.on('move', (event) => {
          if (
            pressed ||
            event.pointerType === 'touch' ||
            !input.isPointerFree()
          ) {
            clear();
            return;
          }
          pointer = event.endPosition ?? event.position;
          if (frame === null) frame = globalThis.requestAnimationFrame(paint);
        }),
        input.on('down', () => {
          pressed = true;
          clear();
        }),
        input.on('up', () => {
          pressed = false;
        }),
      );
      const offCamera = findCamera(viewer)?.on('changed', clear);
      if (offCamera) removers.push(offCamera);
      listen(canvas, 'pointerleave', () => {
        pressed = false;
        clear();
      });
      listen(globalThis.window, 'blur', () => {
        pressed = false;
        clear();
      });
      listen(container.ownerDocument, 'visibilitychange', clear);
    },
    clear,
    stop() {
      clear();
      pressed = false;
      for (const off of removers) off();
      removers = [];
    },
    destroy() {
      this.stop();
    },
  };
}

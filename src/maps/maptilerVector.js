/** Keep MapTiler's cartography, but leave all names and shields to our overlay. */
export function withoutMapLabels(style) {
  if (style?.version !== 8 || !Array.isArray(style.layers))
    throw new TypeError('MapTiler did not return a valid vector style');
  const flat = {
    ...style,
    layers: style.layers.filter((layer) => layer.type !== 'symbol'),
    projection: { type: 'mercator' },
  };
  delete flat.terrain;
  return flat;
}

const aborted = () =>
  new DOMException('MapTiler renderer disposed', 'AbortError');

async function loadVectorMap() {
  const [maplibre, worker] = await Promise.all([
    import('maplibre-gl'),
    import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
  ]);
  // Vite relocates the library, so its relative default worker URL is invalid.
  maplibre.setWorkerUrl(worker.default);
  return maplibre.Map;
}

const CACHED_REGIONS = 8;

/** Batch neighbouring tiles; retain at most 32 MiB of rendered regions. */
export async function createMaptilerVectorRenderer(
  styleUrl,
  {
    fetchImpl = globalThis.fetch,
    documentRef = globalThis.document,
    loadMap = loadVectorMap,
  } = {},
) {
  const [style, MapClass] = await Promise.all([
    fetchImpl(styleUrl, { signal: AbortSignal.timeout(15000) }).then(
      async (response) => {
        if (!response.ok) {
          const error = new Error(
            `MapTiler vector style answered ${response.status}`,
          );
          error.statusCode = response.status;
          throw error;
        }
        return withoutMapLabels(await response.json());
      },
    ),
    loadMap(),
  ]);
  let destroyed = false;
  let failure = null;
  const pending = new Map();
  const cache = new Map();
  let slot = null;
  let queue = Promise.resolve();
  const onError = (event) => {
    const status = event.error?.status ?? event.error?.statusCode;
    const message = event.error?.message?.replace(
      /https?:\/\/\S+/g,
      '[provider resource]',
    );
    failure = new Error(
      `MapTiler vector rendering failed${Number.isFinite(status) ? ` (HTTP ${status})` : ''}${message ? `: ${message}` : ''}`,
    );
    if (Number.isFinite(status)) failure.statusCode = status;
    slot?.rejectActive?.(failure);
  };

  function createSlot() {
    const container = documentRef.createElement('div');
    Object.assign(container.style, {
      position: 'fixed',
      left: '-10000px',
      top: '0',
      width: '256px',
      height: '256px',
      pointerEvents: 'none',
    });
    container.setAttribute('aria-hidden', 'true');
    documentRef.body.append(container);
    let map;
    try {
      map = new MapClass({
        container,
        style,
        interactive: false,
        attributionControl: false,
        renderWorldCopies: false,
        fadeDuration: 0,
        minZoom: -1,
        maxZoom: 20,
        pixelRatio: 1,
        maxTileCacheSize: 96,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true,
        },
      });
    } catch (error) {
      container.remove();
      throw error;
    }
    map.on('error', onError);
    return { map, container, rejectActive: null, size: 256 };
  }

  function copy(image, canvas, x = 0, y = 0, size = image.width) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('MapTiler tile canvas is unavailable');
    context.drawImage(
      image,
      x,
      y,
      size,
      size,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  }

  async function paint({ x, y, level, size }) {
    if (destroyed) throw aborted();
    if (failure) throw failure;
    slot ??= createSlot();
    const { map } = slot;
    const n = 2 ** level;
    const half = size / 512;
    const center = [
      ((x + half) / n) * 360 - 180,
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + half)) / n))) * 180) /
        Math.PI,
    ];
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        map.off('idle', ready);
        slot.rejectActive = null;
      };
      const ready = () => {
        cleanup();
        resolve();
      };
      const failed = (error) => {
        cleanup();
        reject(error);
      };
      const timer = setTimeout(
        () => failed(new Error('MapTiler vector tile rendering timed out')),
        15000,
      );
      slot.rejectActive = failed;
      map.once('idle', ready);
      try {
        if (slot.size !== size) {
          slot.container.style.width =
            slot.container.style.height = `${size}px`;
          slot.size = size;
          map.resize();
        }
        // MapLibre's world is 512px at zoom 0; our XYZ tiles are 256px.
        map.jumpTo({ center, zoom: level - 1, bearing: 0, pitch: 0 });
        map.triggerRepaint();
      } catch (error) {
        failed(error);
      }
    });
    if (destroyed) throw aborted();
    const canvas = documentRef.createElement('canvas');
    canvas.width = canvas.height = size;
    copy(map.getCanvas(), canvas);
    return canvas;
  }

  function region(tile) {
    if (destroyed) throw aborted();
    if (failure) throw failure;
    const span = 2 ** Math.min(tile.level, 2);
    const x = Math.floor(tile.x / span) * span;
    const y = Math.floor(tile.y / span) * span;
    const key = `${tile.level}/${x}/${y}`;
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return { x, y, image: cached };
    }
    let job = pending.get(key);
    if (!job) {
      job = queue
        .then(async () => {
          const image = await paint({
            x,
            y,
            level: tile.level,
            size: span * 256,
          });
          if (destroyed) throw aborted();
          cache.set(key, image);
          if (cache.size > CACHED_REGIONS)
            cache.delete(cache.keys().next().value);
          return image;
        })
        .finally(() => {
          pending.delete(key);
        });
      // Callers receive errors, but a rejected job must not strand the queue.
      queue = job.then(
        () => {},
        () => {},
      );
      pending.set(key, job);
    }
    return { x, y, image: job };
  }

  return {
    async drawOverview(canvas) {
      // At zoom -1 many real styles hide all land layers; use zoom 0 instead.
      const { image } = region({ x: 0, y: 0, level: 1 });
      const overview = await image;
      if (destroyed) throw aborted();
      copy(overview, canvas);
    },
    async draw(tile, canvas) {
      const { x, y, image } = region(tile);
      const rendered = await image;
      if (destroyed) throw aborted();
      copy(rendered, canvas, (tile.x - x) * 256, (tile.y - y) * 256, 256);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cache.clear();
      if (slot) {
        slot.rejectActive?.(aborted());
        slot.map.off('error', onError);
        slot.map.remove();
        slot.container.remove();
      }
    },
  };
}

import { lowPrecisionSun } from '../geo/lowPrecisionSun.js';
import { t } from '../i18n/index.js';
import { BLACK_MARBLE_ENTRY as ENTRY } from './blackMarbleEntry.js';
import { createLibraryTileLayer } from './layers.js';

const STEP_MS = 60_000;
const CACHE_LIMIT = 96;
const MAX_PENDING = 8;
const TWILIGHT = Math.sin((6 * Math.PI) / 180);

/**
 * Mask north-up Web Mercator pixels from sunset to civil dusk (0 to -6
 * degrees solar elevation). Dim the night lights over black, including
 * no-data areas, so daytime photography cannot shine through at night.
 */
export function maskNightPixels({ data, width, height }, tile, time) {
  const sun = lowPrecisionSun(time);
  const rightAscension = Math.atan2(
    Math.cos(sun.obliquityRad) * Math.sin(sun.eclipticLongitudeRad),
    Math.cos(sun.eclipticLongitudeRad),
  );
  const days = time / 86400000 + 2440587.5 - 2451545;
  const sidereal = ((280.46061837 + 360.98564736629 * days) * Math.PI) / 180;
  const columns = new Float64Array(width);
  const tiles = 2 ** tile.level;
  for (let x = 0; x < width; x++) {
    const lon = ((tile.x + (x + 0.5) / width) / tiles) * 2 * Math.PI - Math.PI;
    columns[x] = Math.cos(sidereal + lon - rightAscension);
  }
  const sinDec = Math.sin(sun.declinationRad);
  const cosDec = Math.cos(sun.declinationRad);
  for (let y = 0; y < height; y++) {
    const lat = Math.atan(
      Math.sinh(Math.PI * (1 - (2 * (tile.y + (y + 0.5) / height)) / tiles)),
    );
    const a = Math.sin(lat) * sinDec;
    const b = Math.cos(lat) * cosDec;
    for (let x = 0; x < width; x++) {
      const dark = Math.max(0, Math.min(1, -(a + b * columns[x]) / TWILIGHT));
      const at = (y * width + x) * 4 + 3;
      const brightness = (0.65 * data[at]) / 255;
      for (let channel = at - 3; channel < at; channel++)
        data[channel] = Math.round(data[channel] * brightness);
      data[at] = Math.round(255 * dark * dark * (3 - 2 * dark));
    }
  }
}

async function decodePixels(bytes) {
  const image = await createImageBitmap(new Blob([bytes]));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
}

async function encodePixels({ data, width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext('2d')
    .putImageData(new ImageData(data, width, height), 0, 0);
  return createImageBitmap(canvas, {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'default',
  });
}

/** Reuse unmasked tiles across clock slots; never bake the mask into NASA's cache. */
export function createNightTileSource({
  source,
  fetchImpl = (...args) => globalThis.fetch(...args),
  decode = decodePixels,
  encode = encodePixels,
}) {
  const cache = new Map();
  const pending = new Map();
  const controller = new AbortController();
  const template = source.tileTemplate(ENTRY);
  const fetchTile = source.tileFetch?.(ENTRY);

  async function load(tile) {
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30_000),
    ]);
    const url = template
      .replaceAll('{z}', String(tile.level))
      .replaceAll('{x}', String(tile.x))
      .replaceAll('{y}', String(tile.y));
    let bytes;
    let cacheable = true;
    if (fetchTile) {
      const result = await fetchTile({ tile, url, signal });
      signal.throwIfAborted();
      if (result.defer || result.missing) return result;
      bytes = result.bytes;
    } else {
      const response = await fetchImpl(url, { signal });
      if (!response.ok)
        throw new Error(`Black Marble tile unavailable (${response.status})`);
      cacheable = response.headers.get('X-Black-Marble-Degraded') !== 'true';
      bytes = await response.arrayBuffer();
    }
    const pixels = await decode(bytes);
    signal.throwIfAborted();
    return { pixels, cacheable };
  }

  return {
    kind: 'decoded',
    slotAt: (time) => Math.floor(time / STEP_MS) * STEP_MS,
    prefetch: (time) => [Math.floor(time / STEP_MS) * STEP_MS + STEP_MS],
    async tile({ tile, slot, signal }) {
      signal.throwIfAborted();
      controller.signal.throwIfAborted();
      const key = `${tile.level}/${tile.x}/${tile.y}`;
      let pixels = cache.get(key);
      if (!pixels) {
        let job = pending.get(key);
        if (!job) {
          if (pending.size >= MAX_PENDING) return { defer: true };
          job = load(tile)
            .then((result) => {
              if (result.cacheable) {
                cache.set(key, result.pixels);
                while (cache.size > CACHE_LIMIT)
                  cache.delete(cache.keys().next().value);
              }
              return result;
            })
            .finally(() => pending.delete(key));
          pending.set(key, job);
        }
        const result = await job;
        if (!result.pixels) return result;
        pixels = result.pixels;
      } else {
        cache.delete(key);
        cache.set(key, pixels);
      }
      signal.throwIfAborted();
      controller.signal.throwIfAborted();
      const masked = {
        width: pixels.width,
        height: pixels.height,
        data: new Uint8ClampedArray(pixels.data),
      };
      maskNightPixels(masked, tile, slot);
      const image = await encode(masked);
      if (signal.aborted || controller.signal.aborted) {
        image.close();
        (signal.aborted ? signal : controller.signal).throwIfAborted();
      }
      return { image };
    },
    destroy() {
      controller.abort();
      cache.clear();
    },
  };
}

/** The automatic Google-only night overlay, independent of the Data Library. */
export function createGoogleNightLights(
  viewer,
  {
    source,
    getTileset,
    mapStackController,
    requestRender,
    publish,
    fetchImpl,
    makeTiles = createNightTileSource,
  },
) {
  let enabled = false;
  let active = false;
  let destroyed = false;
  let frames = null;
  let failure = null;
  const layer = createLibraryTileLayer(ENTRY, {
    source,
    getTileset,
    requestRender,
    configureImagery(imagery) {
      if (typeof imagery.setFrames !== 'function')
        throw new Error('Night lights require decoded imagery support');
      imagery.loadingShade = 'night';
      imagery.setFrames(frames, { prefetch: 0 });
    },
    onChange: updateStatus,
  });

  function updateStatus() {
    if (!active || destroyed) return;
    const stats = layer.getStats();
    publish({
      message: failure || stats.error || stats.statusMessage || '',
      legend: layer.getRowControls().legend ?? [],
      error: Boolean(failure || stats.error),
    });
  }

  function sync() {
    if (destroyed) return;
    const want = enabled && mapStackController.getActiveId() === 'photoreal';
    if (want === active) return;
    active = want;
    failure = null;
    if (active) {
      frames = makeTiles({ source, fetchImpl });
      void layer
        .enable(viewer)
        .then(updateStatus)
        .catch((error) => {
          if (!active || destroyed) return;
          console.warn('[Day & Night] Black Marble unavailable:', error);
          failure = t('tiles unavailable');
          updateStatus();
        });
      updateStatus();
    } else {
      void layer.disable();
      frames?.destroy();
      frames = null;
      publish(null);
    }
  }

  const offMap = mapStackController.subscribe(sync);
  return {
    setEnabled(on) {
      enabled = on === true;
      sync();
    },
    getDiagnostics: () => ({ active, ...layer.getDiagnostics() }),
    destroy() {
      destroyed = true;
      offMap();
      frames?.destroy();
      void layer.destroy();
      publish(null);
    },
  };
}

import {
  canvasOf,
  findGlobe,
  findFrame,
  findCamera,
  findQuery,
} from '../render/rendererOf.js';
import { registerWorldOverlayPaintLane } from '../overlays/worldOverlay.js';
import {
  createTomTomMapSource,
  tomtomRoadImagerySpec,
} from './tomtomVector.js';
import {
  createTomTomLabelPainter,
  tomtomLabelViewport,
} from './tomtomLabelPaint.js';
import { t } from '../i18n/index.js';
import { browserStorage } from '../browserStorage.js';

const STORAGE_KEY = 'gev:tomtom-labels:v1';
const CHOICES = ['off', 'labels', 'hybrid'];

/** Standalone map text, independent of Street Traffic and imagery LOD. */
export function createTomTomLabels({
  viewer,
  maps,
  store,
  ground = null,
  fetchImpl = globalThis.fetch,
  storage = browserStorage(),
  registerPaintLane = registerWorldOverlayPaintLane,
}) {
  const globe = findGlobe(viewer);
  const camera = findCamera(viewer);
  const query = findQuery(viewer);
  if (!globe?.imagery || !camera || !query) return { destroy() {} };
  const statusAbort = new AbortController();
  const tileErrors = new Map();
  const stale = new Set();
  let choice = 'hybrid';
  let available = false;
  let destroyed = false;
  let error = null;
  let preferenceError = null;
  let coverageNote = null;
  let roadLayer = null;
  let generation = 0;
  let timer = null;
  let viewportAbort = null;
  let signature = null;
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (saved != null) {
      if (!CHOICES.includes(saved))
        throw new Error('Invalid saved TomTom label mode');
      choice = saved;
    }
  } catch (failure) {
    console.warn('[TomTom labels] Could not restore preference:', failure);
    preferenceError = t('The saved label preference could not be restored.');
  }
  const painter = createTomTomLabelPainter(query, {
    surface: () => maps.getState().activeId === 'photoreal',
    ground,
  });
  const lane = registerPaintLane(
    'ambient-label',
    (frame) => painter.paint(frame),
    { id: 'tomtom-map-labels' },
  );
  const source = createTomTomMapSource(async (url, options) => {
    const response = await fetchImpl(url, options);
    if (active() && !options.signal.aborted && response.ok) {
      const key = url.replace('/api/tomtom/map/', '').replace('.pbf', '');
      tileErrors.delete(key);
      if ((response.headers.get('x-tomtom-cache') || '').startsWith('STALE'))
        stale.add(url);
      else stale.delete(url);
      publish();
    }
    return response;
  });
  const supportedMap = () => maps.getState().activeId !== 'osm';
  const active = () =>
    !destroyed && available && supportedMap() && choice !== 'off';
  function publish() {
    if (destroyed) return;
    store.publishMapLayer('tomtom-labels', {
      label: t('Roads and place names'),
      value: choice,
      options: [
        { value: 'off', label: t('Off') },
        // i18n-ignore: TomTom is a provider name.
        { value: 'labels', label: 'TomTom · ' + t('Labels') },
        // i18n-ignore: TomTom is a provider name.
        { value: 'hybrid', label: 'TomTom · ' + t('Roads and labels') },
      ],
      note:
        error ||
        preferenceError ||
        [...tileErrors.values()][0] ||
        coverageNote ||
        (!supportedMap()
          ? t('TomTom labels are not shown on OSM.')
          : !available
            ? t('Checking TomTom map access')
            : stale.size
              ? t('STALE · TomTom map labels')
              : ''),
      onChange(value) {
        if (!CHOICES.includes(value))
          throw new TypeError(`Unknown label mode: ${value}`);
        choice = value;
        try {
          storage?.setItem(STORAGE_KEY, value);
          preferenceError = null;
        } catch (failure) {
          console.warn('[TomTom labels] Could not save preference:', failure);
          preferenceError = t('The label preference could not be saved.');
        }
        sync();
      },
    });
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    timer = null;
    viewportAbort?.abort();
    viewportAbort = null;
    signature = null;
    roadLayer?.remove();
    roadLayer = null;
    painter.setLabels([]);
    lane.setActive(false);
    tileErrors.clear();
    stale.clear();
    coverageNote = null;
  }
  async function acquire() {
    if (!active()) return;
    let view;
    try {
      view = tomtomLabelViewport(camera, canvasOf(viewer));
    } catch (failure) {
      tileErrors.set('viewport', failure.message);
      console.warn('[TomTom labels]', failure);
      publish();
      return;
    }
    if (!view) {
      viewportAbort?.abort();
      signature = null;
      painter.setLabels([]);
      lane.requestPaint();
      return;
    }
    if (view.signature === signature) return;
    signature = view.signature;
    viewportAbort?.abort();
    const controller = new AbortController();
    viewportAbort = controller;
    const current = generation;
    const tiles = new Map();
    try {
      const bounds =
        view.bounds.east < view.bounds.west
          ? { ...view.bounds, west: -180, east: 180 }
          : view.bounds;
      const result = await source.fetchBounds(bounds, {
        zoom: view.zoom,
        tiles: view.tiles,
        signal: controller.signal,
        onTile(data, tile) {
          if (!active() || controller.signal.aborted || current !== generation)
            return;
          tiles.set(`${tile.z}/${tile.x}/${tile.y}`, data.labels);
          painter.setLabels([...tiles.values()].flat());
          lane.requestPaint();
        },
      });
      if (!active() || controller.signal.aborted || current !== generation)
        return;
      tileErrors.delete('viewport');
      coverageNote = result.partial
        ? t('Some TomTom map tiles could not load; labels may be incomplete.')
        : null;
      publish();
    } catch (failure) {
      if (controller.signal.aborted || current !== generation) return;
      signature = null;
      tileErrors.set('viewport', failure.message);
      console.warn('[TomTom labels]', failure);
      publish();
    }
  }
  function schedule() {
    if (!active()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void acquire();
    }, 250);
  }
  function sync() {
    if (destroyed) return;
    clear();
    if (active()) {
      error = null;
      const current = generation;
      if (choice === 'hybrid') {
        try {
          roadLayer = globe.imagery.add(
            tomtomRoadImagerySpec(source, (failure, key) => {
              if (!active() || current !== generation) return;
              tileErrors.set(key, failure.message);
              console.warn('[TomTom labels]', failure);
              publish();
            }),
          );
          roadLayer.drapeOn = 'all';
          roadLayer.lit = false;
          roadLayer.on('tileError', ({ tile, status }) => {
            if (!active() || current !== generation) return;
            const key = `${tile.level}/${tile.x}/${tile.y}`;
            const message = `TomTom road tile could not be rendered${status ? ` (HTTP ${status})` : ''}.`;
            tileErrors.set(key, message);
            console.warn('[TomTom labels]', message, tile);
            publish();
          });
        } catch (failure) {
          roadLayer?.remove();
          roadLayer = null;
          error = failure.message;
          console.warn('[TomTom labels]', failure);
        }
      }
      lane.setActive(true);
      void acquire();
    }
    publish();
    findFrame(viewer)?.requestRender('tomtom-labels');
  }
  const unsubscribe = maps.subscribe(sync);
  const stopCamera = camera.on('changed', schedule, { threshold: 0.02 });
  globalThis.addEventListener?.('resize', schedule);
  publish();
  fetchImpl('/api/tomtom/status', { signal: statusAbort.signal })
    .then(async (response) => {
      if (!response.ok)
        throw new Error(`TomTom status unavailable (HTTP ${response.status})`);
      const status = await response.json();
      if (typeof status.hasKey !== 'boolean')
        throw new Error('Invalid TomTom status response');
      if (destroyed) return;
      available = status.hasKey;
      if (!available)
        error = t('TomTom labels need a TomTom key in Provider Settings.');
      sync();
    })
    .catch((failure) => {
      if (statusAbort.signal.aborted) return;
      error = failure.message;
      console.warn('[TomTom labels]', failure);
      publish();
    });
  return {
    getStats: () => painter.getStats(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      statusAbort.abort();
      unsubscribe();
      stopCamera();
      globalThis.removeEventListener?.('resize', schedule);
      clear();
      source.clear();
      lane.unregister();
      painter.destroy();
      store.publishMapLayer('tomtom-labels', null);
    },
  };
}

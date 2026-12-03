import {
  canvasOf,
  findGlobe,
  findFrame,
  findCamera,
  findQuery,
} from '../render/rendererOf.js';
import { registerWorldOverlayPaintLane } from '../overlays/worldOverlay.js';
import {
  createOpenFreeMapLabelSource,
  openFreeMapRoadImagerySpec,
  OPENFREEMAP_LABEL_CREDITS,
} from './openFreeMapLabels.js';
import { createMapLabelPainter, mapLabelViewport } from './mapLabelPaint.js';
import { createMapCredits } from './credits.js';
import { t } from '../i18n/index.js';
import { browserStorage } from '../browserStorage.js';
import { STREET_MAP_IDS } from './streetMaps.js';

const STORAGE_KEY = 'gev:map-labels:v1';
const CHOICES = ['off', 'labels', 'hybrid'];

/** Standalone map text, independent of Street Traffic and imagery LOD. */
export function createMapLabels({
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
  const credits = createMapCredits(viewer);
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
  let metadataJob = null;
  try {
    const saved =
      storage?.getItem(STORAGE_KEY) ?? storage?.getItem('gev:tomtom-labels:v1');
    if (saved != null) {
      if (!CHOICES.includes(saved))
        throw new Error('Invalid saved map label mode');
      choice = saved;
    }
  } catch (failure) {
    console.warn('[Map labels] Could not restore preference:', failure);
    preferenceError = t('The saved label preference could not be restored.');
  }
  const painter = createMapLabelPainter(query, {
    surface: () => maps.getState().activeId === 'photoreal',
    ground,
  });
  const lane = registerPaintLane(
    'ambient-label',
    (frame) => painter.paint(frame),
    { id: 'map-labels' },
  );
  const source = createOpenFreeMapLabelSource(async (url, options) => {
    const response = await fetchImpl(url, options);
    if (active() && !options.signal.aborted && response.ok) {
      const tile = url.match(/\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
      const key = tile ? tile.slice(1).join('/') : url;
      tileErrors.delete(key);
      publish();
    }
    return response;
  });
  const supportedMap = () => {
    const id = maps.getState().activeId;
    return id === 'maptiler-streets' || !STREET_MAP_IDS.includes(id);
  };
  const active = () =>
    !destroyed && available && supportedMap() && choice !== 'off';
  function publish() {
    if (destroyed) return;
    store.publishMapLayer('map-labels', {
      label: t('Roads and place names'),
      value: choice,
      options: [
        { value: 'off', label: t('Off') },
        // i18n-ignore: OpenFreeMap is a provider name.
        { value: 'labels', label: 'OpenFreeMap · ' + t('Labels') },
        // i18n-ignore: OpenFreeMap is a provider name.
        { value: 'hybrid', label: 'OpenFreeMap · ' + t('Roads and labels') },
      ],
      note:
        error ||
        preferenceError ||
        [...tileErrors.values()][0] ||
        coverageNote ||
        (!supportedMap()
          ? t('Labels are already included in this street map.')
          : !available && choice !== 'off'
            ? t('Loading OpenFreeMap labels')
            : ''),
      onChange(value) {
        if (!CHOICES.includes(value))
          throw new TypeError(`Unknown label mode: ${value}`);
        choice = value;
        try {
          storage?.setItem(STORAGE_KEY, value);
          preferenceError = null;
        } catch (failure) {
          console.warn('[Map labels] Could not save preference:', failure);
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
    credits.show(null);
    tileErrors.clear();
    coverageNote = null;
  }
  async function acquire() {
    if (!active()) return;
    let view;
    try {
      view = mapLabelViewport(camera, canvasOf(viewer), source.maxZoom);
    } catch (failure) {
      tileErrors.set('viewport', failure.message);
      console.warn('[Map labels]', failure);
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
        ? t('Some OpenFreeMap tiles could not load; labels may be incomplete.')
        : null;
      publish();
    } catch (failure) {
      if (controller.signal.aborted || current !== generation) return;
      signature = null;
      tileErrors.set('viewport', failure.message);
      console.warn('[Map labels]', failure);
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
    if (!available && choice !== 'off' && supportedMap() && !metadataJob) {
      error = null;
      metadataJob = source
        .getMetadata(statusAbort.signal)
        .then(() => {
          if (destroyed) return;
          available = true;
          sync();
        })
        .catch((failure) => {
          if (statusAbort.signal.aborted) return;
          error = failure.status
            ? t('Vector tiles unavailable (HTTP {status})', {
                status: failure.status,
              })
            : failure.message;
          console.warn('[Map labels]', failure);
          publish();
        })
        .finally(() => {
          metadataJob = null;
        });
    }
    if (active()) {
      error = null;
      const current = generation;
      if (
        choice === 'hybrid' &&
        maps.getState().activeId !== 'maptiler-streets'
      ) {
        try {
          roadLayer = globe.imagery.add(
            openFreeMapRoadImagerySpec(source, (failure, key) => {
              if (!active() || current !== generation) return;
              tileErrors.set(key, failure.message);
              console.warn('[Map labels]', failure);
              publish();
            }),
          );
          roadLayer.drapeOn = 'all';
          roadLayer.lit = false;
          roadLayer.on('tileError', ({ tile, status }) => {
            if (!active() || current !== generation) return;
            const key = `${tile.level}/${tile.x}/${tile.y}`;
            const message = `OpenFreeMap road tile could not be rendered${status ? ` (HTTP ${status})` : ''}.`;
            tileErrors.set(key, message);
            console.warn('[Map labels]', message, tile);
            publish();
          });
        } catch (failure) {
          roadLayer?.remove();
          roadLayer = null;
          error = failure.message;
          console.warn('[Map labels]', failure);
        }
      }
      lane.setActive(true);
      credits.show(OPENFREEMAP_LABEL_CREDITS);
      void acquire();
    }
    publish();
    findFrame(viewer)?.requestRender('map-labels');
  }
  const unsubscribe = maps.subscribe(sync);
  const stopCamera = camera.on('changed', schedule, { threshold: 0.02 });
  globalThis.addEventListener?.('resize', schedule);
  sync();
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
      credits.destroy();
      store.publishMapLayer('map-labels', null);
    },
  };
}

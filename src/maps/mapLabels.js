import {
  canvasOf,
  findGlobe,
  findFrame,
  findCamera,
  findQuery,
  findDraw,
} from '../render/rendererOf.js';
import { registerWorldOverlayPaintLane } from '../overlays/worldOverlay.js';
import {
  createOpenFreeMapLabelSource,
  OPENFREEMAP_LABEL_CREDITS,
} from './openFreeMapLabels.js';
import { createMapLabelPainter, mapLabelViewport } from './mapLabelPaint.js';
import { createMapCredits } from './credits.js';
import { t } from '../i18n/index.js';
import { browserStorage } from '../browserStorage.js';
import { createMapRoadTiles } from './mapRoadTiles.js';
import { phaseTiming } from '../sources/phaseTiming.js';

const STORAGE_KEY = 'gev:map-labels:v1';
const CHOICES = ['off', 'labels', 'hybrid'];
let instances = 0;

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
  const draw = findDraw(viewer);
  if (!globe || !camera || !query) return { destroy() {} };
  const roadSetId = `map-labels:${++instances}:roads`;
  const statusAbort = new AbortController();
  const tileErrors = new Map();
  const credits = createMapCredits(viewer);
  let choice = 'hybrid';
  let available = false;
  let destroyed = false;
  let error = null;
  let preferenceError = null;
  const roadTiles = createMapRoadTiles(draw, { id: roadSetId });
  const requests = new Map();
  let wantedTiles = new Map();
  let generation = 0;
  let timer = null;
  let labelTimer = null;
  let signature = null;
  let metadataJob = null;
  let lastMapId = null;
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
  const source = createOpenFreeMapLabelSource(fetchImpl);
  const active = () => !destroyed && available && choice !== 'off';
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
        (!available && choice !== 'off' ? t('Loading OpenFreeMap labels') : ''),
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
        clear();
        sync();
      },
    });
  }
  function clear() {
    generation++;
    stopAcquisition();
    clearTimeout(labelTimer);
    labelTimer = null;
    signature = null;
    roadTiles.clear();
    painter.setLabels([]);
    lane.setActive(false);
    credits.show(null);
    tileErrors.clear();
    wantedTiles.clear();
  }
  function stopAcquisition() {
    clearTimeout(timer);
    timer = null;
    for (const request of requests.values()) request.controller.abort();
    requests.clear();
  }
  function updateLabels() {
    clearTimeout(labelTimer);
    labelTimer = null;
    painter.setLabels(roadTiles.labels());
    lane.requestPaint();
  }
  function queueLabels() {
    if (labelTimer === null) labelTimer = setTimeout(updateLabels, 0);
  }
  function acquire({ defer = false } = {}) {
    if (!active()) return;
    try {
      const view = mapLabelViewport(
        camera,
        canvasOf(viewer),
        source.maxZoom,
        query,
      );
      if (!view) {
        stopAcquisition();
        signature = null;
        return;
      }
      if (view.signature === signature) {
        if (defer) {
          roadTiles.select(view.tiles, { defer });
          deferMissing();
        }
        return;
      }
      clearTimeout(timer);
      timer = null;
      signature = view.signature;
      wantedTiles = new Map(
        view.tiles.map((tile) => [`${tile.z}/${tile.x}/${tile.y}`, tile]),
      );
      for (const [key, request] of requests) {
        if (wantedTiles.has(key)) continue;
        requests.delete(key);
        request.controller.abort();
      }
      const missing = roadTiles.select(view.tiles, { defer });
      updateLabels();
      tileErrors.delete('viewport');
      const missingKeys = new Set(
        missing.map((tile) => `${tile.z}/${tile.x}/${tile.y}`),
      );
      for (const key of tileErrors.keys())
        if (!missingKeys.has(key)) tileErrors.delete(key);
      if (![...missingKeys].some((key) => !requests.has(key))) {
        if (defer) deferMissing();
        publish();
        return;
      }
      if (defer) deferMissing();
      else loadMissing();
    } catch (failure) {
      signature = null;
      tileErrors.set('viewport', failure.message);
      console.warn('[Map labels]', failure);
      publish();
    }
  }
  function deferMissing() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      loadMissing();
    }, 250);
  }
  function loadMissing() {
    if (!active()) return;
    try {
      const missing = roadTiles.select([...wantedTiles.values()]);
      updateLabels();
      for (const tile of missing) {
        const key = `${tile.z}/${tile.x}/${tile.y}`;
        if (requests.has(key)) continue;
        const request = { controller: new AbortController() };
        requests.set(key, request);
        void loadTile(tile, key, request);
      }
    } catch (failure) {
      signature = null;
      tileErrors.set('viewport', failure.message);
      console.warn('[Map labels]', failure);
      publish();
    }
  }
  async function loadTile(tile, key, request) {
    const { controller } = request;
    const current = generation;
    const start = performance.now();
    try {
      const data = await source.tile(
        { level: tile.z, x: tile.x, y: tile.y },
        controller.signal,
      );
      if (!active() || controller.signal.aborted || current !== generation)
        return;
      roadTiles.put(tile, data);
      tileErrors.delete(key);
      queueLabels();
      phaseTiming('tile-submit', start, { key }, 'map-labels');
      publish();
    } catch (failure) {
      if (controller.signal.aborted || current !== generation) return;
      signature = null;
      tileErrors.set(key, failure.message);
      console.warn('[Map labels]', failure);
      publish();
    } finally {
      if (requests.get(key) === request) requests.delete(key);
    }
  }
  function schedule() {
    acquire({ defer: true });
  }
  function sync() {
    if (destroyed) return;
    const mapId = maps.getState().activeId;
    const mapChanged = mapId !== lastMapId;
    lastMapId = mapId;
    if (!available && choice !== 'off' && !metadataJob) {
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
      const showRoads = choice === 'hybrid' && mapId !== 'maptiler-streets';
      try {
        roadTiles.showRoads(showRoads);
      } catch (failure) {
        error = failure.message;
        console.warn('[Map labels]', failure);
      }
      lane.setActive(true);
      if (mapChanged) lane.requestPaint();
      credits.show(OPENFREEMAP_LABEL_CREDITS);
      acquire();
    } else {
      if (requests.size || timer !== null) {
        generation++;
        stopAcquisition();
        signature = null;
      }
      roadTiles.showRoads(false);
      lane.setActive(false);
      credits.show(null);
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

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
import {
  createMapLabelPainter,
  mapLabelViewport,
  weatherCityAlpha,
} from './mapLabelPaint.js';
import { createMapCredits } from './credits.js';
import { t } from '../i18n/index.js';
import { createMapRoadTiles } from './mapRoadTiles.js';
import { phaseTiming } from '../sources/phaseTiming.js';
import { toLonLatH } from '../geo/ellipsoid.js';
import {
  isWeatherCity,
  loadWeatherCities,
  mergeWeatherCities,
  weatherCitiesInTiles,
} from './weatherPlaces.js';

let instances = 0;

/** Standalone map text, independent of Street Traffic and imagery LOD. */
export function createMapLabels({
  viewer,
  maps,
  store,
  ground = null,
  fetchImpl = globalThis.fetch,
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
  const cityCredits = createMapCredits(viewer);
  const currentWeatherCredit = [
    { text: 'OpenWeather', href: 'https://openweathermap.org/', inline: true },
  ];
  let available = false;
  let destroyed = false;
  let error = null;
  const roadTiles = createMapRoadTiles(draw, { id: roadSetId });
  const requests = new Map();
  let wantedTiles = new Map();
  let generation = 0;
  let timer = null;
  let labelTimer = null;
  let signature = null;
  let metadataJob = null;
  let lastMapId = null;
  let roadsEnabled = false;
  let reducedDetail = false;
  let temperatureSampler = null;
  let temperatureLoader = null;
  let temperatureStatus = null;
  let temperatureRequest = null;
  let temperatureTimer = null;
  let temperaturePaintTimer = null;
  let temperatureSignature = null;
  const weatherLayers = new Set();
  let weatherCities = null;
  let cityJob = null;
  let weatherCandidates = [];
  const weatherMode = () =>
    weatherLayers.size > 0 || temperatureSampler !== null;
  const painter = createMapLabelPainter(query, {
    surface: () =>
      maps.getDrapeSurface
        ? maps.getDrapeSurface() === 'tileset'
        : maps.getState().activeId === 'photoreal',
    ground,
    reducedDetail: () => reducedDetail,
    weatherMode,
    onVisibleCities(cities) {
      if (!temperatureLoader || destroyed) return;
      const points = cities.map(
        (label) => label.weatherPoint ?? toLonLatH(label.position),
      );
      const next = points
        .map(({ lat, lon }) => `${lat.toFixed(4)},${lon.toFixed(4)}`)
        .join(';');
      if (next === temperatureSignature) return;
      temperatureSignature = next;
      clearTimeout(temperatureTimer);
      temperatureTimer = setTimeout(() => {
        temperatureTimer = null;
        if (
          !temperatureLoader ||
          destroyed ||
          !points.length ||
          temperatureRequest
        )
          return;
        const controller = new AbortController();
        temperatureRequest = controller;
        void temperatureLoader(points, {
          signal: controller.signal,
          onChange() {
            if (
              controller.signal.aborted ||
              destroyed ||
              temperaturePaintTimer !== null
            )
              return;
            temperaturePaintTimer = setTimeout(() => {
              temperaturePaintTimer = null;
              if (!destroyed && !controller.signal.aborted) updateLabels();
            }, 60);
          },
        })
          .then(async () => {
            if (
              controller.signal.aborted ||
              destroyed ||
              next !== temperatureSignature
            )
              return;
            const eye = camera.pose().position;
            const visible = new Set(cities.map((label) => label.id));
            const warm = eye
              ? weatherCandidates
                  .filter(
                    (label) =>
                      !visible.has(label.id) &&
                      weatherCityAlpha(
                        label.displayClass,
                        camera.pose().height,
                        label.kind,
                      ) > 0,
                  )
                  .sort((a, b) => {
                    const distance = (label) =>
                      (label.position.x - eye.x) ** 2 +
                      (label.position.y - eye.y) ** 2 +
                      (label.position.z - eye.z) ** 2;
                    return distance(a) - distance(b);
                  })
                  .slice(0, 4)
                  .map(
                    (label) => label.weatherPoint ?? toLonLatH(label.position),
                  )
              : [];
            if (warm.length)
              await temperatureLoader(warm, { signal: controller.signal });
            if (!controller.signal.aborted) temperatureStatus?.(null);
          })
          .catch((failure) => {
            if (controller.signal.aborted || destroyed) return;
            temperatureStatus?.(failure.message);
            console.warn('[City temperatures]', failure.message);
          })
          .finally(() => {
            if (temperatureRequest !== controller || destroyed) return;
            temperatureRequest = null;
            updateLabels();
            if (next !== temperatureSignature) {
              temperatureSignature = null;
              lane.requestPaint();
              return;
            }
            // A stationary view still refreshes current conditions and retries failures.
            temperatureTimer = setTimeout(() => {
              temperatureTimer = null;
              temperatureSignature = null;
              lane.requestPaint();
            }, 60_000);
          });
      }, 100);
    },
  });
  const lane = registerPaintLane(
    'ambient-label',
    (frame) => painter.paint(frame),
    { id: 'map-labels' },
  );
  const source = createOpenFreeMapLabelSource(fetchImpl);
  const active = () => !destroyed && available;
  function publish() {
    if (destroyed) return;
    store.publishMapLayer('map-labels', {
      label: t('Place names'),
      value: 'hybrid',
      note:
        error ||
        [...tileErrors.values()][0] ||
        (!available ? t('Loading OpenFreeMap labels') : ''),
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
    const labels = roadTiles.labels();
    let places =
      roadsEnabled || maps.getState().activeId === 'maptiler-streets'
        ? labels
        : labels.filter(({ kind }) => kind !== 'road' && kind !== 'shield');
    if (weatherMode()) {
      places = [
        ...places.filter(
          (label) =>
            label.kind === 'country' && label.sourceClass !== 'continent',
        ),
        ...mergeWeatherCities(
          weatherCitiesInTiles(weatherCities ?? [], [...wantedTiles.values()]),
          places.filter(isWeatherCity),
        ),
      ].map((label) => ({
        ...label,
        title:
          label.kind === 'country'
            ? label.title.toLocaleUpperCase()
            : label.title,
        native: null,
      }));
    }
    weatherCandidates = weatherMode() ? places.filter(isWeatherCity) : [];
    painter.setLabels(
      temperatureSampler
        ? places.map((label) => {
            if (!isWeatherCity(label)) return label;
            const { lat, lon } =
              label.weatherPoint ?? toLonLatH(label.position);
            const value = temperatureSampler(lat, lon);
            return value == null
              ? label
              : {
                  ...label,
                  temperature:
                    typeof value === 'string' ? { text: value } : value,
                };
          })
        : places,
    );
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
    if (!available && !metadataJob) {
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
      const showRoads = roadsEnabled && mapId !== 'maptiler-streets';
      try {
        roadTiles.showRoads(showRoads);
      } catch (failure) {
        error = failure.message;
        console.warn('[Map labels]', failure);
      }
      lane.setActive(true);
      updateLabels();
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
    refreshTemperatureReadings() {
      if (!destroyed && temperatureSampler) queueLabels();
    },
    setWeatherLayer(id, on) {
      if (destroyed) return;
      if (on) weatherLayers.add(id);
      else weatherLayers.delete(id);
      updateLabels();
      if (!weatherMode() || weatherCities || cityJob) return;
      cityJob = loadWeatherCities()
        .then((cities) => {
          if (destroyed) return;
          weatherCities = cities;
          updateLabels();
        })
        .catch((failure) => {
          if (destroyed) return;
          console.warn(
            '[Weather labels] City anchors failed to load:',
            failure,
          );
        })
        .finally(() => {
          cityJob = null;
        });
    },
    setTemperatureSampler(sample, { load = null, onStatus = null } = {}) {
      if (destroyed) return;
      if (sample !== temperatureSampler || load !== temperatureLoader) {
        temperatureRequest?.abort();
        temperatureRequest = null;
        clearTimeout(temperatureTimer);
        clearTimeout(temperaturePaintTimer);
        temperaturePaintTimer = null;
        temperatureSignature = null;
      }
      temperatureSampler = sample;
      temperatureLoader = load;
      temperatureStatus = onStatus;
      cityCredits.show(load ? currentWeatherCredit : null);
      updateLabels();
    },
    setReducedDetail(on) {
      const next = on === true;
      if (destroyed || reducedDetail === next) return;
      reducedDetail = next;
      lane.requestPaint();
    },
    setRoadsEnabled(on) {
      roadsEnabled = on === true;
      sync();
    },
    getRoadStats: () => ({
      count: roadTiles.stats().visibleRoads,
      lastUpdate: null,
      error: error || [...tileErrors.values()][0] || null,
      ...(!available
        ? { status: 'idle', statusMessage: t('Loading OpenFreeMap labels') }
        : {}),
    }),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      temperatureRequest?.abort();
      clearTimeout(temperatureTimer);
      clearTimeout(temperaturePaintTimer);
      statusAbort.abort();
      unsubscribe();
      stopCamera();
      globalThis.removeEventListener?.('resize', schedule);
      clear();
      source.clear();
      lane.unregister();
      painter.destroy();
      credits.destroy();
      cityCredits.destroy();
      store.publishMapLayer('map-labels', null);
    },
  };
}

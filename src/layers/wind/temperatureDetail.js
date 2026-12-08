import { findFrame, findGlobe } from '../../render/rendererOf.js';
import { readResponseJsonCapped } from '../../sources/httpBody.js';
import { readWindBody } from '../../sources/windBody.js';
import {
  decodeTemperatureTile,
  sampleTemperatureTile,
  temperatureTileBounds,
} from '../../sources/temperatureTiles.js';
import { WEATHER_IMAGERY_Z } from '../weather/imageryOrder.js';

/** Same-cycle IFS detail over the fast preview, with bounded local numeric tiles. */
export function createTemperatureDetail({
  getViewer,
  onChange = () => {},
  fetchImpl = globalThis.fetch,
} = {}) {
  let key = null,
    controller = null,
    layer = null,
    offFrame = null,
    offError = null;
  let retryTimer = null,
    changeTimer = null;
  let status = { ready: false },
    generation = 0;
  const tiles = new Map();
  const notify = () => {
    if (changeTimer !== null) return;
    changeTimer = setTimeout(() => {
      changeTimer = null;
      onChange();
    }, 80);
  };
  function retry(snapshot) {
    if (retryTimer !== null) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      clear();
      setSnapshot(snapshot);
    }, 60_000);
  }
  function clear() {
    generation++;
    controller?.abort();
    controller = null;
    offFrame?.();
    offFrame = null;
    offError?.();
    offError = null;
    clearTimeout(retryTimer);
    retryTimer = null;
    clearTimeout(changeTimer);
    changeTimer = null;
    layer?.remove();
    layer = null;
    key = null;
    tiles.clear();
    status = { ready: false };
  }
  function setSnapshot(snapshot) {
    if (
      snapshot?.model !== 'ifs' ||
      snapshot?.scalar?.kind !== 'temperature' ||
      snapshot.unavailable
    ) {
      if (key !== null) clear();
      return;
    }
    const cycle = snapshot.cycle;
    if (
      !/^\d{8}$/.test(cycle?.date) ||
      ![0, 6, 12, 18].includes(cycle.hour) ||
      !Number.isInteger(cycle.forecastHour)
    )
      return;
    const cycleId = `${cycle.date}${String(cycle.hour).padStart(2, '0')}`;
    const next = `ifs-${cycleId}-f${cycle.forecastHour}-0p1`;
    if (key === next) return;
    clear();
    key = next;
    const current = generation;
    const request = (controller = new AbortController());
    status = { ready: false, loading: true };
    void (async () => {
      try {
        const signal = AbortSignal.any([
          request.signal,
          AbortSignal.timeout(65_000),
        ]);
        const response = await fetchImpl(
          `/api/temperature/manifest?cycle=${cycleId}&step=${cycle.forecastHour}`,
          { signal },
        );
        const detail = await readResponseJsonCapped(
          response,
          16 * 1024,
          signal,
        );
        if (!response.ok)
          throw new Error(detail.error || 'Temperature detail unavailable');
        if (
          detail.id !== next ||
          detail.model !== 'ifs' ||
          detail.resolution !== 0.1 ||
          detail.units !== '°C' ||
          detail.tileSize !== 256 ||
          detail.maxLevel !== 4 ||
          detail.tileUrl !== `/api/temperature/tiles/${next}/{z}/{x}/{y}.png` ||
          detail.validIso !== cycle.validIso ||
          detail.runIso !== cycle.runIso
        )
          throw new Error(
            'Temperature detail does not match the preview forecast',
          );
        if (current !== generation || request.signal.aborted) return;
        const viewer = getViewer();
        const globe = findGlobe(viewer);
        if (!globe) throw new Error('Temperature imagery host unavailable');
        status = { ...detail, ready: false, loading: true };
        layer = globe.imagery.add({
          kind: 'xyz',
          tiling: 'geographic',
          url: detail.tileUrl,
          tileSize: 256,
          minLevel: 0,
          maxLevel: 4,
          maxConcurrentRequests: 4,
          preloadAncestors: false,
          zOrder: WEATHER_IMAGERY_Z.temperature + 0.1,
          async fetchTile({ tile, url, signal: tileSignal }) {
            const signal = AbortSignal.any([
              request.signal,
              ...(tileSignal ? [tileSignal] : []),
              AbortSignal.timeout(20_000),
            ]);
            try {
              const response = await fetchImpl(`${url}?samples=1`, { signal });
              if (!response.ok) {
                await response.body?.cancel();
                throw new Error(`Temperature tile HTTP ${response.status}`);
              }
              const bytes = await readWindBody(response, 1024 * 1024, signal);
              const decoded = decodeTemperatureTile(bytes.buffer);
              signal.throwIfAborted();
              if (current !== generation)
                throw new DOMException(
                  'Superseded temperature detail',
                  'AbortError',
                );
              const id = `${tile.level}/${tile.x}/${tile.y}`;
              tiles.delete(id);
              tiles.set(id, {
                ...tile,
                bounds: temperatureTileBounds(tile.level, tile.x, tile.y),
                values: decoded.values,
              });
              while (tiles.size > 64) tiles.delete(tiles.keys().next().value);
              notify();
              return { bytes: decoded.image, contentType: 'image/png' };
            } catch (error) {
              if (!signal.aborted && current === generation) {
                status = { ...status, error: error.message };
                retry(snapshot);
                notify();
              }
              throw error;
            }
          },
        });
        layer.alpha = 1;
        layer.drapeOn = 'surface';
        offError = layer.on('tileError', () => {
          status = {
            ...status,
            error: 'ECMWF detail tile unavailable; forecast preview retained',
          };
          retry(snapshot);
          notify();
        });
        offFrame = findFrame(viewer)?.on('postRender', () => {
          if (!layer?.ready) return;
          offFrame?.();
          offFrame = null;
          status = { ...status, ready: true, loading: false };
          notify();
        });
        findFrame(viewer)?.requestRender('temperature-detail');
        notify();
      } catch (error) {
        if (request.signal.aborted || current !== generation) return;
        status = { ready: false, loading: false, error: error.message };
        console.warn('[Temperature detail]', error.message);
        notify();
        retry(snapshot);
      }
    })();
  }
  return {
    setSnapshot,
    clear,
    destroy: clear,
    sample(lat, lon) {
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90
      )
        return null;
      lon = ((((lon + 180) % 360) + 360) % 360) - 180;
      for (let z = 4; z >= 0; z--) {
        const x = Math.min(
          2 ** (z + 1) - 1,
          Math.floor(((lon + 180) / 360) * 2 ** (z + 1)),
        );
        const y = Math.max(
          0,
          Math.min(2 ** z - 1, Math.floor(((90 - lat) / 180) * 2 ** z)),
        );
        const tile = tiles.get(`${z}/${x}/${y}`);
        if (tile)
          return sampleTemperatureTile(tile.values, tile.bounds, lat, lon);
      }
      return null;
    },
    getDiagnostics: () => ({ ...status, cachedTiles: tiles.size }),
  };
}

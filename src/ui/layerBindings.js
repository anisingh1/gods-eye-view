import { onFollowChanged } from '../data/followed.js';
import {
  WORLD_FOCUS_REQUEST_EVENT,
  flyToWorldTarget,
  registerFocusRequestListener,
  routeWorldFocusRequest,
} from '../worldFocus.js';
import { registerNavigationAuthorityListener } from '../navigationPolicy.js';
import { WEATHER_PANEL_LAYER_IDS } from './weatherPanel.js';
import { applicationPinia } from './vueRuntime.js';
import { useWorldTimeStore } from './stores/worldTime.js';
import { useLightningLegendStore } from './stores/lightningLegend.js';
import { useMapLegendsStore } from './stores/mapLegends.js';
import { onLocaleChange } from '../i18n/index.js';
import { presentLayerToggle } from './layerPanel.js';
import { shownLayerName } from './layerNames.js';

/** Manager subscriptions and retained layer camera-entry services. */
export class LayerBindings {
  constructor({
    viewer,
    services,
    readControls,
    operations,
    feedback,
    shareRestoration,
  }) {
    Object.assign(
      this,
      {
        viewer,
        services,
        readControls,
        _feedback: feedback,
        _shareRestoration: shareRestoration,
      },
      operations,
    );
    this._disposed = false;
    this._dataManager = null;
    this._directionsShellModule = null;
    this._weatherShellModules = [];
  }
  observeCamera() {
    this._removeWorldRequestFocusListener = registerFocusRequestListener(
      window,
      WORLD_FOCUS_REQUEST_EVENT,
      (event) =>
        routeWorldFocusRequest(
          event,
          (detail, fly) => this._runExplicitWorldFocus(detail, fly),
          (detail) => flyToWorldTarget(this.viewer, detail),
        ),
    );
    this._navigationOwnerChangedRemover = onFollowChanged(
      this.viewer,
      (followed) => {
        if (followed && !this._disposed) this._stampNavigation();
      },
    );
    this._removeNavigationAuthorityListener =
      registerNavigationAuthorityListener(window, () => {
        if (!this._disposed) this._stampNavigation();
      });
  }
  _connectDirectionsCamera() {
    const directions = this._dataManager?.layers?.get('directions')?.module;
    if (this._directionsShellModule !== directions) {
      this._directionsShellModule?.attachShellServices(null);
      this._directionsShellModule = null;
    }
    if (typeof directions?.attachShellServices !== 'function') return;
    this._directionsShellModule = directions;
    directions.attachShellServices({
      runNavigation: (navigate) =>
        this.runImmediateNavigation('route', navigate),
      floorFn: (lat, lon) => this.services.cachedGroundFloor(lat, lon),
      warmFn: (cells) => this.services.warmGroundFloor(cells),
    });
  }
  _connectWeatherCamera() {
    for (const layer of this._weatherShellModules)
      layer.attachShellServices(null);
    this._weatherShellModules = [];
    for (const id of [
      ...WEATHER_PANEL_LAYER_IDS.filter((id) => id !== 'air-quality'),
      'air-quality',
    ]) {
      const layer = this._dataManager?.layers?.get(id)?.module;
      if (typeof layer?.attachShellServices !== 'function') continue;
      const noun =
        id === 'weather-cyclones'
          ? 'cyclone'
          : id === 'air-quality'
            ? 'air quality'
            : 'weather';
      layer.attachShellServices({
        runNavigation: (navigate) =>
          this.runImmediateNavigation(noun, navigate),
        imageryHost: this.services.imageryHost,
      });
      this._weatherShellModules.push(layer);
    }
    const fires = this._dataManager?.layers?.get('local-firms')?.module;
    if (typeof fires?.attachShellServices === 'function') {
      fires.attachShellServices({ imageryHost: this.services.imageryHost });
      this._weatherShellModules.push(fires);
    }
    const news = this._dataManager?.layers?.get('news')?.module;
    if (typeof news?.attachShellServices === 'function') {
      news.attachShellServices({
        runNavigation: (navigate) =>
          this.runImmediateNavigation('news', navigate),
      });
      this._weatherShellModules.push(news);
    }
  }
  attachDataManager(manager) {
    if (this._disposed) return;
    this._dataManager = manager || null;
    this._syncContextDataManager();
    const controls = this.readControls();
    controls.hud.attachDataManager(this._dataManager);
    this._updateTrafficSyncChip();
    this._dataManagerUnsubscribe?.();
    this._dataManagerUnsubscribe = null;
    this._mapLegendActivityUnsubscribe?.();
    this._mapLegendActivityUnsubscribe = null;
    this._mapLegendLocaleUnsubscribe?.();
    this._mapLegendLocaleUnsubscribe = null;
    controls._contextControls.connect(this._dataManager);
    const syncPlaybackSource = () =>
      useWorldTimeStore(applicationPinia()).setSatelliteProduct(
        this._dataManager?.isEnabled?.('weather-satellite')
          ? this._dataManager.getLayerParams('weather-satellite')?.product
          : null,
      );
    const syncLightningLegend = () => {
      const lightning = this._dataManager
        ?.getAll?.()
        .find(({ id }) => id === 'weather-lightning');
      useLightningLegendStore(applicationPinia()).publish(
        lightning && presentLayerToggle(lightning).feedState === 'nominal'
          ? (this._dataManager.layers
              .get('weather-lightning')
              ?.module?.getRowControls?.()?.mapLegend ?? null)
          : null,
      );
    };
    const legendsByLayer = new Map();
    const syncMapLegends = (layerId) => {
      if (!layerId || layerId === 'weather-lightning') syncLightningLegend();
      const rows = this._dataManager?.getAll?.() || [];
      if (layerId) legendsByLayer.delete(layerId);
      else legendsByLayer.clear();
      for (const row of rows) {
        if ((layerId && row.id !== layerId) || row.id === 'weather-lightning')
          continue;
        const feedState = presentLayerToggle(row).feedState;
        if (
          !row.enabled ||
          !['nominal', 'partial', 'stale', 'fallback', 'degraded'].includes(
            feedState,
          )
        )
          continue;
        let controls;
        try {
          controls = this._dataManager.layers
            .get(row.id)
            ?.module?.getRowControls?.();
        } catch (error) {
          console.warn(`[Data] ${row.id} getRowControls error:`, error);
          continue;
        }
        const explicit = controls?.mapLegend;
        const stops = explicit?.stops ?? controls?.legend ?? [];
        if (!stops.length) continue;
        legendsByLayer.set(row.id, {
          ...explicit,
          id: row.id,
          title:
            explicit?.title ??
            controls?.summary?.label ??
            shownLayerName(row.name, row.id),
          stops,
          categorical:
            explicit?.categorical ??
            controls?.legendCategorical ??
            !controls?.summary?.units,
          units: explicit?.units ?? controls?.summary?.units ?? '',
          unitsVerbatim:
            explicit?.unitsVerbatim ??
            controls?.summary?.unitsVerbatim ??
            false,
          feedState,
        });
      }
      useMapLegendsStore(applicationPinia()).publish(
        rows.flatMap((row) =>
          legendsByLayer.has(row.id) ? [legendsByLayer.get(row.id)] : [],
        ),
      );
    };
    syncPlaybackSource();
    syncMapLegends();
    this._mapLegendLocaleUnsubscribe = onLocaleChange(() => syncMapLegends());
    this._mapLegendActivityUnsubscribe = this._dataManager?.subscribeActivity?.(
      (change) => syncMapLegends(change.layerId),
    );
    if (typeof this._dataManager?.subscribe === 'function') {
      this._dataManagerUnsubscribe = this._dataManager.subscribe((change) => {
        syncPlaybackSource();
        syncMapLegends(change.layerId);
        this._feedback._loadingFeedbackEvent = change;
        this._updateGlobalLoadingFeedback(performance.now());
      });
    }
    this._updateGlobalLoadingFeedback(performance.now());
    controls._radioControls.connect();
    controls._streetLevelControls?.connect();
    this._connectDirectionsCamera();
    this._connectWeatherCamera();
    this._shareRestoration.connect(this._dataManager);
  }
  stop() {
    if (this._disposed) return;
    this._disposed = true;
    this._removeWorldRequestFocusListener?.();
    this._navigationOwnerChangedRemover?.();
    this._removeNavigationAuthorityListener?.();
  }
  disconnect() {
    this._dataManagerUnsubscribe?.();
    this._dataManagerUnsubscribe = null;
    this._mapLegendActivityUnsubscribe?.();
    this._mapLegendActivityUnsubscribe = null;
    this._mapLegendLocaleUnsubscribe?.();
    this._mapLegendLocaleUnsubscribe = null;
    this._directionsShellModule?.attachShellServices(null);
    this._directionsShellModule = null;
    this._dataManager = null;
    useWorldTimeStore(applicationPinia()).setSatelliteProduct(null);
    useLightningLegendStore(applicationPinia()).publish(null);
    useMapLegendsStore(applicationPinia()).publish(null);
    this._connectWeatherCamera();
  }
}

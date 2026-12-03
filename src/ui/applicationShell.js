import { worldClock } from '../time/worldClock.js';
import { nextTick } from 'vue';
import { getConfiguredLayerCounts } from '../services/application.js';
import { resolveImageryHost } from '../maps/imageryHost.js';
import { ShellFacade } from './shellFacade.js';
import { LayerBindings } from './layerBindings.js';
import { PanelChrome } from './panelChrome.js';
import {
  initMobileShell,
  MOBILE_SHELL_MEDIA_QUERY,
  sheetForPanelId,
} from './mobileShell.js';
import { VisualSettings } from './visualSettings.js';
import { NavigationController } from './navigationController.js';
import { ShareRestoration } from './shareRestoration.js';
import { DisplayBindings } from './displayBindings.js';
import { createStateChannel } from '../app/stateChannel.js';
import { UiLifetime } from './uiLifetime.js';
import { RecordingControls } from './recordingControls.js';
import { readShellElements } from './shellElements.js';
import { ContextControls } from './context.js';
import { StreetLevelControls } from './streetLevelControls.js';
import { createWildlifeSightingCard } from './wildlifeSightingCard.js';
import { RadioControls } from './radio.js';
import { LocalSdrControls } from './localSdrControls.js';
import { LocationNavigation } from './locationNavigation.js';
import { bindCameraOrientationControls } from './cameraOrientationControls.js';
import { createMapSourceControls } from './mapSource.js';

import { toDegrees, toRadians } from '../geo/index.js';
// A viewer with no renderer bound gets its ports (camera, effects, globe)
// once its owner has loaded the package's `./render/cesium/unbound` export.
import { cameraOf, canvasOf, findCamera } from '../render/rendererOf.js';

import { ShellFeedback } from './shellFeedback.js';

import { getLocale, onLocaleChange, t } from '../i18n/index.js';
import { switchLocale } from '../i18n/page.js';
import { PanelNavigation } from './panelNavigation.js';
import { applicationPinia, createUiRuntime } from './vueRuntime.js';
import { useContextStore } from './stores/context.js';
import { useStreetLevelPhotoStore } from './stores/streetLevelPhoto.js';
import { useWorldOverlayActionsStore } from './stores/worldOverlayActions.js';
import { useHudStore } from './stores/hud.js';
import { useDisplayStore } from './stores/display.js';
import { useLocaleStore } from './stores/locale.js';
import { useLocationStore } from './stores/location.js';
import { useOmnibarStore } from './stores/omnibar.js';
import { useEntityCardStore } from './stores/entityCard.js';
import { useLayerCountsStore } from './stores/layerCounts.js';
import { installEntityContext } from './entityContextBridge.js';
import { createLayerCounts } from './layerCounts.js';
import { installRailEdgeScroll } from './railEdgeScroll.js';
import { useGlobeActionsStore } from './stores/globeActions.js';
import { useRecordingStore } from './stores/recording.js';
import { onPlacePacksLoadingChange } from '../data/placeBelow.js';
import {
  registerDynamicCredit,
  WIKIDATA_PLACES_CREDIT,
} from '../data/dataCredits.js';
import { withPlacePacks } from './placePacksLoading.js';

/** Builds the page's UI controllers and connects them to the scene, layers and share link. */
export class StyleManager extends ShellFacade {
  /**
   * @param {object} viewer - The scene object the renderer draws.
   * @param {object} [options]
   * @param {boolean} [options.localePicker=true] - false removes the language
   *   picker, for a host that offers its own language choice.
   * @param {{lon: number, lat: number, height: number, heading?: number,
   *   pitch?: number}|null} [options.homeView] - where the title's logo goes
   *   back to (degrees): the view the app started from.
   * @param {string[]} [options.startLayers] - the layers a bare address (one
   *   that carries no link) starts with; none by default.
   */
  constructor(
    viewer,
    {
      mapStackController = null,
      placeSearch,
      services,
      requestServices,
      initialShareCode = null,
      localePicker = true,
      homeView = null,
      startLayers = [],
    } = {},
  ) {
    super();
    this._localePickerEnabled = localePicker;
    const {
      IntelHUD,
      ShareLinkManager,
      initWorldOverlay,
      subscribeWorldOverlayActions,
      activateWorldOverlayAction,
      initDetection,
      trafficLayer,
      transitLayer,
    } = services;
    this.services = services;
    this._lifetime = new UiLifetime();
    this._recording = new RecordingControls({
      syncShareState: () => this._syncShareState(),
      publishSafeFrame: (frame) =>
        useRecordingStore(applicationPinia()).publishSafeFrame(frame),
    });
    Object.assign(this, readShellElements());
    this._panelChrome = new PanelChrome({
      elements: {
        _leftPanelStack: this._leftPanelStack,
        _ppToggles: this._ppToggles,
        _rightPanelStack: this._rightPanelStack,
      },
      operations: {
        _showToast: (...args) => this._showToast(...args),
        _revealPanel: (panelId) => this.revealPanel(panelId),
      },
      readShareLinks: () => this.shareLinkManager,
      readInitialShare: () => this._initialShareState,
      readSharedCollapsed: (panelId) =>
        this._mobileShell?.sharedCollapsed(panelId),
    });
    // Vue views share this runtime and its stores; dispose unmounts them.
    this._ui = createUiRuntime({ pinia: applicationPinia() });
    // The omnibar and Context list and toggle data layers through the shell.
    useOmnibarStore(applicationPinia()).connect({
      layers: () => this._dataManager?.getAll?.() || [],
      setLayer: (id, enabled) =>
        this._dataManager?.setEnabled(id, enabled, { origin: 'user' }),
      // The Omnibar shows names from the bundled Wikidata packs.
      creditPlaces: () =>
        registerDynamicCredit(this.viewer, WIKIDATA_PLACES_CREDIT),
    });
    // Scrolling at a screen edge steps through that side's rail panels.
    this._removeRailEdgeScroll = installRailEdgeScroll();
    this._feedback = new ShellFeedback({
      readLayers: () => withPlacePacks(this._dataManager?.getAll?.() || []),
    });

    // status names them meanwhile.
    this._offPlacePacks = onPlacePacksLoadingChange(() =>
      this._updateGlobalLoadingFeedback(),
    );
    this.viewer = viewer;
    // A click on anything a layer can identify opens its card in Context.
    const pinia = applicationPinia();
    const cards = useEntityCardStore(pinia);
    const layerCounts = useLayerCountsStore(pinia);
    this._removeEntityContext = installEntityContext({
      viewer,
      navigateToSelection: (fly) => this.runImmediateNavigation('target', fly),
      getDataManager: () => this._dataManager,
      pinia,
      pickWorld: services.pickWorldFromScreen,
      regionalBrief: services.fetchRegionalBrief,
      spotWeather: services.fetchSpotWeather,
      inspector: {
        counts: createLayerCounts({
          getCounts: getConfiguredLayerCounts,
          readState: () => layerCounts.state,
          writeState: layerCounts.publish,
          readShown: () => cards.inspector.shown,
        }),
      },
    });
    this.mapStackController = mapStackController;
    this.placeSearch = placeSearch;

    this._navigation = new NavigationController({
      viewer,
      settleSearch: () => this._locationNavigation?.settleSearch(),
      interruptCameraMotion: services.interruptCameraMotion,
      interruptGlobeRotation: services.interruptGlobeRotation,
      getDataManager: () => this._dataManager,
      stopOrbit: () => this._stopOrbit(),
      cancelOrientation: () => this._cameraOrientationControls?.cancel(),
      showToast: (text) => this._showToast(text),
    });
    this._shareRestoration = new ShareRestoration({
      viewer,
      navigation: this._navigation,
      syncShareState: () => this._syncShareState(),
      showStatus: (message, options) =>
        this._showGlobalStatusNotice(message, options),
      feedback: this._feedback,
      updateFeedback: () => this._updateGlobalLoadingFeedback(),
      startLayers,
    });

    this._visualSettings = new VisualSettings({
      viewer,
      mapStackController,
      services: {
        getDetectionMode: services.getDetectionMode,
        getDetectionTuning: services.getDetectionTuning,
        getKeyholeFadeTuning: services.getKeyholeFadeTuning,
        governorRequestRender: services.governorRequestRender,
        holdContinuousRender: services.holdContinuousRender,
        readDetectionDiagnostics: services.readDetectionDiagnostics,
        releaseContinuousRender: services.releaseContinuousRender,
        setDetectionModeByLabel: services.setDetectionModeByLabel,
        setDetectionTuning: services.setDetectionTuning,
        setKeyholeFadeTuning: services.setKeyholeFadeTuning,
      },
      elements: {
        _ppToggles: this._ppToggles,
        _sliderPanel: this._sliderPanel,
      },
      operations: {
        _restorePanelState: (...args) => this._restorePanelState(...args),
        _layoutRightPanels: (...args) => this._layoutRightPanels(...args),
        _scheduleAdaptivePanelLayout: (...args) =>
          this._scheduleAdaptivePanelLayout(...args),
        _scheduleRightPanelLayout: (...args) =>
          this._scheduleRightPanelLayout(...args),
        _setMapStack: (...args) => this._setMapStack(...args),
        _presentPanel: (...args) => this._presentPanel(...args),
        _syncShareState: (...args) => this._syncShareState(...args),
        setPanelCollapsed: (...args) => this.setPanelCollapsed(...args),
      },
      readShareLinks: () => this.shareLinkManager,
    });

    this._layerBindings = new LayerBindings({
      viewer,
      services: {
        imageryHost: () =>
          resolveImageryHost({
            viewer,
            tileset: mapStackController?.getImageryHostTileset?.(),
          }),
        cachedGroundFloor: services.cachedGroundFloor,
        warmGroundFloor: services.warmGroundFloor,
      },
      readControls: () => ({
        hud: this.hud,
        _contextControls: this._contextControls,
        _radioControls: this._radioControls,
        _streetLevelControls: this._streetLevelControls,
      }),
      operations: {
        _syncContextDataManager: cards.syncDataManager,
        _updateTrafficSyncChip: (...args) =>
          this._updateTrafficSyncChip(...args),
        _updateGlobalLoadingFeedback: (...args) =>
          this._updateGlobalLoadingFeedback(...args),
        _stampNavigation: (...args) => this._stampNavigation(...args),
        _runExplicitWorldFocus: (...args) =>
          this._runExplicitWorldFocus(...args),
        runImmediateNavigation: (...args) =>
          this.runImmediateNavigation(...args),
        _showToast: (...args) => this._showToast(...args),
      },
      feedback: this._feedback,
      shareRestoration: this._shareRestoration,
    });

    this._windowResizeHandler = null;
    this._disposed = false;

    this._locationNavigation = new LocationNavigation({
      viewer,
      placeSearch,
      homeView,
      navigation: this._navigation,
      services: {
        CITY_POIS: services.CITY_POIS,
        searchAndFlyTo: services.searchAndFlyTo,
        LocationSearch: services.LocationSearch,
        OrbitController: services.OrbitController,
        suspendDetection: services.suspendDetection,
        resumeDetection: services.resumeDetection,
        trafficLayer: services.trafficLayer,
        flyToPresetLocation: services.flyToPresetLocation,
        flyToPOI: services.flyToPOI,
        flyToLandmark: services.flyToLandmark,
        GLOBE_VIEW: services.GLOBE_VIEW,
        flyToGlobeView: services.flyToGlobeView,
        interruptCameraMotion: services.interruptCameraMotion,
        interruptGlobeRotation: services.interruptGlobeRotation,
      },
      operations: {
        _publishLocation: (view) =>
          useLocationStore(applicationPinia()).publish(view),
        _connectLocation: (controls) =>
          useLocationStore(applicationPinia()).connect(controls),
        _connectGlobeReset: (controls) => this._connectGlobeReset(controls),
        _publishGlobeResetting: (busy) => this._publishGlobeResetting(busy),
        _publishLocateBusy: (busy) => this._publishLocateBusy(busy),
        _beginDeferredNavigation: (...args) =>
          this._beginDeferredNavigation(...args),
        _reassertNavigationHandoff: (...args) =>
          this._reassertNavigationHandoff(...args),
        _settleLocationSearchUi: (...args) =>
          this._settleLocationSearchUi(...args),
        _runExplicitNavigation: (...args) =>
          this._runExplicitNavigation(...args),
        _stampNavigation: (...args) => this._stampNavigation(...args),
        _updateTrafficSyncChip: (...args) =>
          this._updateTrafficSyncChip(...args),
        _showToast: (...args) => this._showToast(...args),
      },
    });
    this._lastTrafficChipUpdateAt = 0;

    // Intel HUD
    const hudStore = useHudStore(applicationPinia());
    this.hud = new IntelHUD(viewer, {
      placeSearch,
      summaryService: requestServices?.summary,
      publish: (view) => hudStore.publish(view),
    });
    // The view says whether it is on screen; off screen the HUD does no
    // readout work.
    hudStore.connect(this.hud);
    this._recording.hud = this.hud;
    // Share Link Manager
    this.shareLinkManager = new ShareLinkManager(viewer, {
      onRestore: async (state) => {
        return this._visualSettings.restoreShareState(state);
      },
      isNavigationCurrent: (generation) =>
        generation === this._navigationGeneration,
      cancelOwnedNavigation: () => cameraOf(this.viewer).cancelFlight(),
      // A host may open a share code without a `/share/<code>` address.
      initialShareCode,
    });
    this.shareLinkManager.setPanelStateProvider(() =>
      this._buildSharePanelState(),
    );
    this._shareState = createStateChannel(() => this._readShareState());
    this._shareState.subscribe(
      ({ state }) => {
        this.shareLinkManager.onDisplayChange(state.options);
      },
      { emitCurrent: false },
    );
    // Parse before panel chrome initializes so every valid share URL starts
    // from deterministic markup defaults instead of recipient-local panel
    // preferences. Encoded panel fields are applied after all panels exist.
    this._shareRestoration.attachLinks(this.shareLinkManager);

    // The shared world-overlay host must own its one postRender lane before
    // detection and tracked-readout initialize. It stays transparent until a
    // production source explicitly registers entries.
    initWorldOverlay(viewer);
    // Its focusable mirror of the painted cards, which the scene chrome
    // renders.
    const overlayActionsStore = useWorldOverlayActionsStore(applicationPinia());
    overlayActionsStore.connect({ activate: activateWorldOverlayAction });
    this._overlayActionsUnsubscribe = subscribeWorldOverlayActions((view) =>
      overlayActionsStore.publish(view),
    );

    // Initialize detection overlay BEFORE style stages so the composite
    // stage is first in the post-process pipeline
    initDetection(
      viewer,
      [trafficLayer, transitLayer, services.railLayer].filter(Boolean),
      (modeLabel) => {
        this._updateDetectionButton(modeLabel);
      },
    );
    this._setDetectionDensity();

    this._initBloomSharpen();
    this._displayBindings = new DisplayBindings({
      viewer,
      services: {
        cycleDetectionMode: services.cycleDetectionMode,
      },
      operations: {
        _syncShareState: (...args) => this._syncShareState(...args),
        _toggleOrbit: (...args) => this._toggleOrbit(...args),
        _togglePanel: (panelId) => this._panelChrome._togglePanel(panelId),
        _setDetectionDensity: (...args) => this._setDetectionDensity(...args),
        _setDetectionAllocation: (...args) =>
          this._setDetectionAllocation(...args),
        _setDetectionFade: (...args) => this._setDetectionFade(...args),
        _applyGlobalPostDefaults: (...args) =>
          this._applyGlobalPostDefaults(...args),
      },
      readState: () => ({
        shareLinkManager: this.shareLinkManager,
      }),
    });
    this._initUI();
    this._initMapStackControl();
    this._initPanelChrome();
    this._panelNavigation = new PanelNavigation({
      ui: this._ui,
      stacks: { left: this._leftPanelStack, right: this._rightPanelStack },
      setPanelCollapsed: (...args) =>
        this._panelChrome.setPanelCollapsed(...args),
    });
    this._panelNavigation.init();
    this._initLocaleSelector();
    this._sizeDisplayLabelColumn();
    this._initLeftPanelAdaptiveLayout();
    this._initRightPanelAdaptiveLayout();
    this._initRadioPanel();
    this._initStreetLevelPanel();
    this._initWildlifeSightingCard();
    this._initGlobalContextPanel();
    this._initLocationControls();
    this._initMobileShell();
    this._initShareButton();
    this._initCameraOrientationControls();
    this._initClearSelectedLayersButton();
    this._applyGlobalPostDefaults();
    this._initOrbit();
    this._initRecordingOverlay();
    this._startTrafficChipTicker();

    this._shareRestoration.start();

    // Keep the parameter panel from overlapping toggle controls.
    this._layoutRightPanels();
    this._windowResizeHandler = () => {
      this._scheduleRightPanelLayout({ reconsiderAutoCollapse: true });
      this._scheduleLeftPanelLayout({ reconsiderAutoCollapse: true });
    };
    window.addEventListener('resize', this._windowResizeHandler);
    // The loading-chip ticker is stopped while the tab is hidden (it can do no
    // useful work off-screen and must not hold a 60ms timer there). Resample on
    // return so the time-driven reducer catches up on real elapsed time — and
    // re-arms its own ticker if the batch is still running.
    this._feedback.observeVisibility();
    this._layerBindings.observeCamera();
  }

  /** Advance camera authority and settle any older search UI immediately. */
  _stampNavigation(...args) {
    return this._navigation._stampNavigation(...args);
  }

  /** Release follow camera ownership without clearing entity selection. */
  _releaseFollowCamera(...args) {
    return this._navigation._releaseFollowCamera(...args);
  }

  /** Accept a delayed lookup without releasing its current camera owner. */
  _beginDeferredNavigation(...args) {
    return this._navigation._beginDeferredNavigation(...args);
  }

  /** Public lifecycle seam used by voice location navigation. */
  beginDeferredLocationNavigation() {
    return this._beginDeferredNavigation('location');
  }

  /** Public final-authority seam used by voice geocoding. */
  reassertDeferredLocationNavigation(generation) {
    return this._reassertNavigationHandoff(generation);
  }

  /** Public immediate route used by voice destinations. */
  runImmediateLocationNavigation(navigate) {
    return this.runImmediateNavigation('location', navigate);
  }

  /** Public authority facade used by validated voice camera destinations. */
  runImmediateNavigation(noun, navigate, releaseOptions = undefined) {
    return this._runExplicitNavigation(noun, navigate, releaseOptions);
  }

  /** Supersede deferred work when an owner-specific route handles release. */
  supersedeDeferredNavigation() {
    return this._stampNavigation();
  }

  /** Route a valid world-focus request through the shared navigation policy. */
  _runExplicitWorldFocus(detail, fly) {
    return this._runExplicitNavigation(detail?.kind || 'target', fly);
  }

  /**
   * Binds keyboard shortcuts (1–6 style keys and H/O/V/F/D/C hotkeys) and the Display
   * panel's controls through DisplayBindings.
   * @returns {void}
   */
  _initUI() {
    this._displayBindings._initUI();
  }

  /**
   * Publishes the language picker, which ProviderSettingsView renders. A
   * choice switches the page's language in place and is kept for the next
   * visit; the Display panel's label column is sized again for it.
   * @returns {void}
   */
  _initLocaleSelector() {
    this._lifetime.own(
      onLocaleChange(() => nextTick(() => this._sizeDisplayLabelColumn())),
    );
    // A host that offers its own language choice shows no picker.
    if (this._localePickerEnabled === false) return;
    this._publishLocalePicker();
  }

  /**
   * @param {{focus?: boolean}} [options] Focus the picker's button, as after
   *   a choice: the picker is drawn again for the new language.
   */
  _publishLocalePicker({ focus = false } = {}) {
    useLocaleStore(applicationPinia()).publishPicker({
      current: getLocale(),
      onSelect: (locale) => this._chooseLocale(locale),
      focus,
    });
  }

  /**
   * Switch to `locale` once its catalog is loaded: nothing for the active
   * language, otherwise store it and apply it to the page. Choices made
   * while a catalog loads replace it: the last one wins. A catalog that
   * fails to load keeps the current language.
   * @param {string} locale
   * @returns {Promise<'unchanged'|'switched'|'superseded'|'failed'>}
   */
  async _chooseLocale(locale) {
    let result;
    try {
      result = await switchLocale(locale);
    } catch (error) {
      console.error(`[i18n] the ${locale} catalog failed to load`, error);
      return 'failed';
    }
    if (result === 'switched') {
      // Focus once, as the redrawn picker mounts; a later remount leaves
      // focus where it is.
      this._publishLocalePicker({ focus: true });
      void nextTick(() => this._publishLocalePicker());
    }
    return result;
  }

  /**
   * Sizes one Display-panel label column to the longest label in the active
   * language, so slider tracks line up. Counts characters (labels are
   * monospace and often hidden); CSS turns the count into a width.
   * @returns {void}
   */
  _sizeDisplayLabelColumn() {
    const labels = document.querySelectorAll(
      '#pp-toggles .pp-slider-row > .pp-slider-mini-label',
    );
    let longest = 0;
    for (const label of labels) {
      longest = Math.max(longest, label.textContent.trim().length);
    }
    if (longest > 0) {
      document.documentElement.style.setProperty(
        '--pp-label-chars',
        String(longest),
      );
    }
  }

  /**
   * Phone layout: a bottom tab bar presenting one panel sheet at a time
   * (src/ui/mobileShell.js). Inactive above 720px.
   * @returns {void}
   */
  _initMobileShell() {
    this._mobileShell = initMobileShell({
      setPanelCollapsed: (panelId, collapsed, options) =>
        this._panelChrome.setPanelCollapsed(panelId, collapsed, options),
      readPanel: (panel) => this._panelChrome._shownPanel(panel),
      onSheetsClosed: () => this._syncShareState(),
      publish: (view) =>
        useDisplayStore(applicationPinia()).publishPhoneShell(view),
      afterPublish: (callback) => {
        void nextTick(callback);
      },
    });
  }

  /**
   * Renders the owner-approved map stack chip row from the matching controller
   * entries. Cesium ion/Bing chips remain keyboard-focusable but unavailable,
   * with an accessible explanation, until a CESIUM_ION_TOKEN is configured.
   * @returns {void}
   */
  _initMapStackControl() {
    if (!this.mapStackController) return;

    const displayStore = useDisplayStore(applicationPinia());
    this._mapSourceControls?.destroy();
    displayStore.publishMapSource(null);
    this._mapSourceControls = createMapSourceControls({
      controller: this.mapStackController,
      publish: (view) => displayStore.publishMapSource(view),
      subscribe: (onChange) => {
        window.addEventListener('gev:map-stack-changed', onChange);
        return () =>
          window.removeEventListener('gev:map-stack-changed', onChange);
      },
      claimSelection: () => this.shareLinkManager?.claimRestoreLane?.('map'),
      onStateChanged: () => this._syncShareState(),
      onError: (message) => this._showToast(message),
    });
    displayStore.connectMapSource(this._mapSourceControls);
  }

  /**
   * Switches the active map/globe source stack.
   * @param {string} stackId - Map stack id.
   * @param {object} [options]
   * @param {boolean} [options.syncShare=true] - Whether to update the share link.
   * @returns {Promise<void>}
   */
  async _setMapStack(stackId, { syncShare = true } = {}) {
    if (!this.mapStackController) return;
    return this._mapSourceControls.select(stackId, { syncShare });
  }

  _setDetectionAllocation(...args) {
    return this._visualSettings._setDetectionAllocation(...args);
  }

  /**
   * Tells the share state that the visual settings changed, so the link follows them.
   * @returns {void}
   */
  _syncShareState() {
    if (this._disposed) return;
    this._shareState.publish({ type: 'settings-changed' });
  }

  _initGlobalContextPanel() {
    const { radioLayer, militaryInstallationsLayer } = this.services;
    const contextStore = useContextStore(applicationPinia());
    this._contextControls = new ContextControls({
      elements: {
        _installationsSearchBtn: this._installationsSearchBtn,
      },
      installations: militaryInstallationsLayer,
      publish: (view) => contextStore.publish(view),
      actions: {
        refreshRadio: () => this._renderRadioState(radioLayer.getUIState()),
        claimVisualAuthority: () =>
          this.shareLinkManager?.claimRestoreLane?.('visual'),
        scheduleLayout: () => this._scheduleRightPanelLayout(),
        setPanelCollapsed: (...args) => this.setPanelCollapsed(...args),
        showToast: (message) => {
          if (!this._disposed) this._showToast(message);
        },
        setClearBusy: (busy) => this._publishClearBusy(busy),
      },
    });
  }

  /** Wire the independent Radio companion controls. */
  _initRadioPanel() {
    const { radioLayer, SdrController } = this.services;
    this._localSdrControls?.destroy();
    this._localSdrControls = new LocalSdrControls({
      receiver: new SdrController(),
    });
    this._radioControls?.destroy();
    this._radioControls = new RadioControls({
      elements: {
        _radioEnableBtn: this._radioEnableBtn,
        _radioPanel: this._radioPanel,
        _radioTunerSlider: this._radioTunerSlider,
        _radioVolume: this._radioVolume,
      },
      radio: radioLayer,
      canvas: canvasOf(this.viewer) ?? undefined,
      actions: {
        isRegistered: () => this._dataManager?.layers?.has('radio'),
        isEnabled: () => this._dataManager?.isEnabled('radio'),
        setEnabled: (enabled, options) =>
          this._dataManager.setEnabled('radio', enabled, options),
        setParams: (params, options) =>
          this._dataManager?.setLayerParams('radio', params, options),
        getLifecycle: () =>
          this._dataManager?.getLayerLifecycleState?.('radio'),
        runUserAction: (...args) => this._runUserFacingContextAction(...args),
        setPanelCollapsed: (...args) => this.setPanelCollapsed(...args),
        preservePanelStateDuringClear: () =>
          this._preservePanelStateDuringLayerClear,
        scheduleLayout: () => this._scheduleRightPanelLayout(),
      },
    });
  }

  /** Keep one compact card anchored to the selected wildlife sighting. */
  _initWildlifeSightingCard() {
    this._wildlifeSightingCard?.destroy();
    this._wildlifeSightingCard = null;
    const layer = this.services.wildlifeSightingsLayer;
    if (!layer) return;
    this._wildlifeSightingCard = createWildlifeSightingCard({
      layer,
      ui: this._ui,
      viewer: this.viewer,
    });
  }

  /** Compose the Street Level panel controls from its layer and application actions. */
  _initStreetLevelPanel() {
    const { streetLevelLayer } = this.services;
    this._streetLevelControls?.destroy();
    this._streetLevelControls = null;
    // The photo viewer (KartaView, Panoramax), which the layer panels draw
    // into the viewer host. A viewer left by an earlier shell must
    // not outlive its layer.
    const streetLevelPhotoStore = useStreetLevelPhotoStore(applicationPinia());
    this._streetLevelPhotoUnsubscribe?.();
    this._streetLevelPhotoUnsubscribe = null;
    streetLevelPhotoStore.publish(null);
    if (!this._streetLevelPanel || !streetLevelLayer) return;
    this._streetLevelPhotoUnsubscribe =
      streetLevelLayer.subscribePhotoViewer?.((view) =>
        streetLevelPhotoStore.publish(view),
      ) ?? null;
    // Photo framing yields to newer navigation and releases tracking like
    // any deferred flight.
    streetLevelLayer.attachNavigation?.({
      begin: (noun) => this._beginDeferredNavigation(noun),
      reassert: (generation) => this._reassertNavigationHandoff(generation),
    });
    this._streetLevelControls = new StreetLevelControls({
      root: this._streetLevelPanel,
      layer: streetLevelLayer,
      actions: {
        isEnabled: () => this._dataManager?.isEnabled('street-level') === true,
        setEnabled: (enabled) =>
          this._dataManager?.setEnabled('street-level', enabled, {
            origin: 'user',
          }),
        setParams: (params, options) =>
          this._dataManager?.setLayerParams('street-level', params, options),
        setPanelCollapsed: (collapsed, options) =>
          this.setPanelCollapsed('street-level-panel', collapsed, options),
        revealPanel: () => this.revealPanel('street-level-panel'),
        showToast: (message) => this._showToast(message),
        // Lets the panel open for a user, voice or tool switch-on, not a restore.
        subscribeEnableRequests: (listener) =>
          this._dataManager?.subscribeVisibilityRequests?.((change) => {
            if (change?.layerId === 'street-level' && change.enabled)
              listener(change.origin);
          }) || null,
      },
    });
    this._streetLevelControls.connect();
  }

  /**
   * Programmatically collapses or expands a panel, persists the state,
   * and triggers layout recalculation for dependent panels.
   * @param {string} panelId - DOM id of the panel.
   * @param {boolean} collapsed - Whether to collapse the panel.
   * @param {object} [options] Disclosure ownership options.
   * @param {boolean} [options.explicit=false] Whether a direct user action owns the panel lane.
   * @returns {void}
   */
  setPanelCollapsed(...args) {
    return this._panelChrome.setPanelCollapsed(...args);
  }

  /**
   * Bring a panel into view on a phone, where the rails show only as tab
   * sheets: opens the sheet that holds it. Does nothing above 720px.
   * @param {string} panelId - DOM id of the panel.
   * @returns {void}
   */
  revealPanel(panelId) {
    const sheet = sheetForPanelId(panelId);
    if (!globalThis.matchMedia?.(MOBILE_SHELL_MEDIA_QUERY)?.matches) return;
    if (sheet) this._mobileShell?.setSheet(sheet);
    // The sheet opens at its top; a panel lower in the rail is scrolled to.
    document.getElementById(panelId)?.scrollIntoView?.({ block: 'nearest' });
  }

  // ── Public control facade ──────────────────────────────────────────────
  // Deliberate API for voice tools and scripting. Every setter keeps the DOM
  // sliders, share-link state, and scene snapshots in sync, and returns
  // { ok, ...resultingState } so callers confirm only what actually happened.

  /**
   * Controls the detection overlay: on/off, mode, and density percent.
   * Density writes the slider AND the engine so share links and scene
   * snapshots stay truthful.
   * @param {object} [options]
   * @param {boolean} [options.enabled] - false forces OFF; true restores the current density profile.
   * @param {'sparse'|'balanced'|'dense'|'panoptic'} [options.mode] - Profile (legacy aliases accepted).
   * @param {number} [options.densityPct] - 0-100 density percent.
   * @param {'elastic'|'weighted'} [options.allocationStrategy] - Layer-capacity policy.
   * @param {number} [options.fadePct] - Fade distance as 0-40% of the keyhole radius.
   * @param {number} [options.outsideOpacityPct] - Opacity beyond the fade distance, 0-100%.
   * @returns {{ok: boolean, detectionMode?: string, densityPct?: number|null, error?: string}}
   */
  setDetection(...args) {
    return this._visualSettings.setDetection(...args);
  }

  /**
   * Switches the basemap stack and reports whether the switch landed.
   * @param {string} stackId - One of mapStackController.getStacks() ids.
   * @returns {Promise<{ok: boolean, activeStack?: string, error?: string|null, available?: string[]}>}
   */
  async setMapStack(stackId) {
    if (!this.mapStackController) {
      return { ok: false, error: 'Map stack controller unavailable' };
    }
    const stacks = this.mapStackController.getStacks();
    const target = stacks.find((stack) => stack.id === stackId);
    if (!target) {
      return {
        ok: false,
        error: `Unknown map stack: ${stackId}`,
        available: stacks.map((s) => s.id),
      };
    }
    if (!target.available) {
      // The controller knows why (Google 3D: no Maps key; others: no ion token).
      return {
        ok: false,
        error:
          target.unavailableReason ||
          `${target.label} requires a Cesium ion token`,
        activeStack: this.mapStackController.getActiveId(),
      };
    }
    await this._setMapStack(stackId);
    const state = this.mapStackController.getState();
    const landed = state.activeId === stackId;
    return {
      ok: landed,
      activeStack: state.activeId,
      error: landed ? null : state.lastError || 'Map stack did not switch',
    };
  }

  /**
   * Set or clear optional host-supplied HUD identity banner lines.
   * @param {{classification?: string|null, system?: string|null, accent?: boolean}|null} [identity]
   */
  setHudIdentity(identity = null) {
    this.hud?.setIdentity?.(identity);
    return this.hud?.getIdentity?.() ?? null;
  }

  /**
   * Full control-state snapshot — single source for voice read-back so the
   * agent confirms from the same state it acted on.
   * @returns {object} Current style/stack/HUD/detection/post-processing state.
   */
  getControlState() {
    return {
      mapStack: this.mapStackController?.getActiveId?.() || null,
      detection: this.getDetectionState(),
      orbiting: !!this.orbitController?.active,
      recording: !!this._recording._recordingMode,
    };
  }

  /**
   * Captures the current camera position and orientation as a serializable object.
   * @returns {{lat: number, lon: number, alt: number, heading: number, pitch: number, roll: number}|null}
   */
  getCameraState() {
    const pose = findCamera(this.viewer)?.pose();
    if (!pose || !Number.isFinite(pose.lat) || !Number.isFinite(pose.lon))
      return null;
    return {
      lat: pose.lat,
      lon: pose.lon,
      alt: pose.height,
      heading: toDegrees(pose.heading),
      pitch: toDegrees(pose.pitch),
      roll: toDegrees(pose.roll),
    };
  }

  /**
   * Flies the camera to a previously captured camera state using cubic ease-in-out.
   * @param {{lat: number, lon: number, alt: number, heading?: number, pitch?: number, roll?: number}} cameraState
   * @param {number} [duration=2.8] - Flight duration in seconds.
   * @returns {void}
   */
  applyCameraState(cameraState, duration = 2.8) {
    if (!cameraState) return;
    cameraOf(this.viewer).flyTo(
      { lon: cameraState.lon, lat: cameraState.lat, height: cameraState.alt },
      {
        orientation: {
          heading: toRadians(cameraState.heading || 0),
          pitch: toRadians(cameraState.pitch || -35),
          roll: toRadians(cameraState.roll || 0),
        },
        durationS: Math.max(0.2, duration || 0),
        easing: 'cubicInOut',
      },
    );
  }

  /**
   * Restores a full visual state snapshot, applying style, bloom, sharpen,
   * HUD, detection, and per-style shader uniforms. Used by scene recipes
   * and share-link restore. Async so the map-stack switch resolves before
   * the share state is synced; callers may fire-and-forget.
   * @param {object} [state={}] - Visual state object (as returned by getVisualState).
   * @param {object} [options]
   * @param {(() => boolean)|null} [options.isCurrent] Caller liveness predicate.
   *   The map-stack switch is this method's ONLY suspension point, and the
   *   shader-uniform writes come after it — so a caller superseded while that
   *   switch is in flight would otherwise resume and commit the look of a
   *   state the operator has already moved past. Scene playback reproduced
   *   exactly that: a stale shot's uniforms landing on top of the live run.
   *   Omit it and the method behaves as it always has.
   * @returns {Promise<boolean>} Whether the state was committed.
   */
  async applyVisualState(...args) {
    return this._visualSettings.applyVisualState(...args);
  }

  /**
   * Release camera ownership when a resolved Location destination starts.
   * Contact mode and its selected subject remain intact so FOCUS can return to
   * that subject after the user finishes inspecting the destination.
   * @returns {boolean} Whether a Contact subject remains selected.
   */
  beginLocationNavigation() {
    this._stampNavigation();
    return this._releaseFollowCamera();
  }

  /**
   * Answer the top-center action that clears only manager-owned data layers;
   * the caller owns its transaction, and the button stays focusable while it
   * runs.
   */
  _initClearSelectedLayersButton() {
    const store = useGlobeActionsStore(applicationPinia());
    if (this._clearLayersToken) store.detach(this._clearLayersToken);
    this._clearLayersToken = store.connect({
      clear: () => {
        if (!this._disposed) void this.clearSelectedLayers();
      },
    });
    // A clear under way as the shell connects again stays on the button.
    if (this._clearBusy != null)
      store.publishClearBusy(this._clearLayersToken, this._clearBusy);
  }

  /**
   * Publish this shell's clear under way; the button shows it while this
   * shell answers the clear.
   */
  _publishClearBusy(busy) {
    if (this._disposed) return;
    this._clearBusy = Boolean(busy);
    if (this._clearLayersToken)
      useGlobeActionsStore(applicationPinia()).publishClearBusy(
        this._clearLayersToken,
        busy,
      );
  }

  _connectGlobeReset(controls) {
    const store = useGlobeActionsStore(applicationPinia());
    if (this._resetToken) store.detach(this._resetToken);
    this._resetToken = controls
      ? store.connect({
          reset: () => controls.reset(),
          locate: () => this._locationNavigation.goToCurrentLocation(),
          home: () => {
            if (!this._disposed) void this.returnToStart();
          },
        })
      : null;
    // A reset under way as the controls are replaced stays on the buttons.
    if (this._resetToken && this._globeResetting != null)
      store.publishResetting(this._resetToken, this._globeResetting);
    if (this._resetToken && this._locateBusy != null)
      store.publishLocateBusy(this._resetToken, this._locateBusy);
  }

  _publishLocateBusy(busy) {
    if (this._disposed) return;
    this._locateBusy = Boolean(busy);
    if (this._resetToken)
      useGlobeActionsStore(applicationPinia()).publishLocateBusy(
        this._resetToken,
        busy,
      );
  }

  /** Publish a reset to the full globe view under way. */
  _publishGlobeResetting(busy) {
    if (this._disposed) return;
    this._globeResetting = Boolean(busy);
    if (this._resetToken)
      useGlobeActionsStore(applicationPinia()).publishResetting(
        this._resetToken,
        busy,
      );
  }

  /**
   * Stop answering the globe actions. Its clear under way goes with its
   * owner, and its camera state too; a newer shell's stays.
   */
  _releaseGlobeActions() {
    const store = useGlobeActionsStore(applicationPinia());
    if (store.owns(this._orientationToken, 'tilt')) store.publishCamera(null);
    if (this._clearLayersToken) store.detach(this._clearLayersToken);
    if (this._shareToken) store.detach(this._shareToken);
    if (this._orientationToken) store.detach(this._orientationToken);
    if (this._resetToken) store.detach(this._resetToken);
    this._clearLayersToken = this._shareToken = this._orientationToken = null;
    this._resetToken = null;
  }

  /** Wire Google Maps-style tilt and north-up camera actions. */
  _initCameraOrientationControls() {
    const store = useGlobeActionsStore(applicationPinia());
    this._cameraOrientationControls?.destroy();
    if (this._orientationToken) store.detach(this._orientationToken);
    const token = store.connect({
      tilt: () => controls.tilt(),
      northUp: () => controls.northUp(),
    });
    this._orientationToken = token;
    // A newer shell's controls own what the buttons show.
    const controls = bindCameraOrientationControls({
      viewer: this.viewer,
      // Every drawn frame publishes: a state the store already shows stops
      // here, before the store's actions run.
      publish: (state) => {
        const shown = store.camera;
        if (shown?.tilted === state.tilted && shown.heading === state.heading)
          return;
        if (store.owns(token, 'tilt')) store.publishCamera(state);
      },
      runNavigation: (noun, navigate) =>
        this._navigation.runOrientation(noun, navigate),
      showToast: (message) => this._showToast(message),
    });
    this._cameraOrientationControls = controls;
  }

  // ── Share Button ─────────────────────────────

  /**
   * Wires the share button. By default it copies the current share link to the
   * clipboard; a host may pass `services.shareLink(url)` to share it another way
   * (a system share sheet, for example). It resolves to 'shared', 'copied',
   * 'cancelled' (no toast) or false (failed).
   * @returns {void}
   */
  _initShareButton() {
    const store = useGlobeActionsStore(applicationPinia());
    if (this._shareToken) store.detach(this._shareToken);
    this._shareToken = store.connect({ share: () => this._share() });
  }

  /** Share or copy the current link, then say how it went. */
  async _share() {
    if (this._disposed) return;
    const share = this.services.shareLink;
    let result;
    if (typeof share === 'function') {
      // A host's hook may return a plain value or throw; both are answers.
      result = await Promise.resolve()
        .then(() => {
          const href = this.shareLinkManager.buildLink();
          return href ? share(href) : false;
        })
        .catch(() => false);
    } else {
      result = (await this.shareLinkManager.copyLink()) ? 'copied' : false;
    }
    if (this._disposed || result === 'cancelled') return;
    this._showToast(
      result === 'shared'
        ? t('Link shared')
        : result === 'copied'
          ? t('Link copied!')
          : t('Copy failed'),
    );
  }

  /** Terminal result for the complete initial share restoration. */
  get initialRestorePromise() {
    return (
      this._initialShareRestorePromise ||
      Promise.resolve({ status: 'not-requested' })
    );
  }

  /**
   * Tear down the StyleManager — cancel animation loop, clear intervals,
   * and release resources. Call this before discarding the instance to
   * prevent leaked rAF loops and event listeners.
   * @returns {Promise<void>} Resolves after focused-session state restoration.
   */
  async dispose() {
    const { destroyWorldOverlay, destroyDetection } = this.services;
    if (this._disposed) return;
    useOmnibarStore(applicationPinia()).connect(null);
    this._removeRailEdgeScroll?.();
    this._removeEntityContext?.();
    this._shareRestoration.destroy();
    this._feedback.clearLoadingStatus();
    this._disposed = true;
    this._navigation.stop();
    this._shareState.destroy();
    this._locationNavigation.destroy();
    this._lifetime.destroy();
    useLocaleStore(applicationPinia()).publishPicker(null);
    this._recording.destroy();
    this._mobileShell?.destroy();
    this._panelNavigation?.destroy();
    this._wildlifeSightingCard?.destroy();
    this._ui.destroy();
    this._panelChrome.destroy();
    this._offPlacePacks();
    this._feedback.destroy();

    this._displayBindings.destroy();
    this._mapSourceControls?.destroy();
    useDisplayStore(applicationPinia()).connectMapSource(null);
    useDisplayStore(applicationPinia()).publishMapSource(null);
    this._cameraOrientationControls?.destroy();
    this._releaseGlobeActions();
    this.services?.streetLevelLayer?.attachNavigation?.(null);
    this._streetLevelControls?.destroy();
    this._radioControls?.destroy();
    const receiverDisposal = this._localSdrControls?.destroy();
    this._streetLevelPhotoUnsubscribe?.();
    this._streetLevelPhotoUnsubscribe = null;
    useStreetLevelPhotoStore(applicationPinia()).publish(null);
    this._visualSettings.stop();
    this.shareLinkManager?.destroy();
    this._layerBindings.stop();

    // Invalidate any in-flight Context transaction the same way a newer request
    // would. Without this, a reinstatement already past its awaits could
    // re-enable a mode's entry layer and republish `_contextMode` while the
    // rest of teardown is tearing those very layers down.
    this._contextControls.stop();
    this._navigation.destroy();
    // Close camera-entry seams synchronously. Context restoration may await
    // layer work, so leaving these listeners attached until afterward lets a
    // focus event release tracking or start a flight during teardown.
    this._contextControls.disconnect();
    this._layerBindings.disconnect();

    if (this._windowResizeHandler) {
      window.removeEventListener('resize', this._windowResizeHandler);
      this._windowResizeHandler = null;
    }
    destroyDetection();
    this._overlayActionsUnsubscribe?.();
    this._overlayActionsUnsubscribe = null;
    destroyWorldOverlay();
    const overlayActionsStore = useWorldOverlayActionsStore(applicationPinia());
    overlayActionsStore.connect(null);
    overlayActionsStore.publish(null);
    this._visualSettings.destroy();
    await receiverDisposal;
  }
}

/** Shared shell operations delegated to their state owners. */
export class ShellFacade {
  subscribeCameraHandoff(listener) {
    return this._navigation?.subscribeCameraHandoff(listener);
  }
  get _dataManager() {
    return this._layerBindings?._dataManager;
  }
  set _dataManager(value) {
    this._layerBindings._dataManager = value;
  }
  get _navigationGeneration() {
    return this._navigation._navigationGeneration;
  }
  get _initialShareState() {
    return this._shareRestoration._initialShareState;
  }
  get _initialShareRestorePromise() {
    return this._shareRestoration._initialShareRestorePromise;
  }
  get _hasShareState() {
    return this._shareRestoration._hasShareState;
  }
  get orbitController() {
    return this._locationNavigation.orbitController;
  }
  get _panelLayout() {
    return this._panelChrome._panelLayout;
  }
  get _preservePanelStateDuringLayerClear() {
    return this._contextControls?._preservePanelStateDuringLayerClear ?? false;
  }
  _settleLocationSearchUi(...args) {
    return this._navigation._settleLocationSearchUi(...args);
  }
  _runExplicitNavigation(...args) {
    return this._navigation._runExplicitNavigation(...args);
  }
  _reassertNavigationHandoff(...args) {
    return this._navigation._reassertNavigationHandoff(...args);
  }
  _initBloomSharpen() {
    return this._visualSettings._initBloomSharpen();
  }
  _setDetectionDensity(...args) {
    return this._visualSettings._setDetectionDensity(...args);
  }
  _setDetectionFade(...args) {
    return this._visualSettings._setDetectionFade(...args);
  }
  _syncDetectionUiFromEngine() {
    return this._visualSettings._syncDetectionUiFromEngine();
  }
  _setDetectionMode(...args) {
    return this._visualSettings._setDetectionMode(...args);
  }
  _applyGlobalPostDefaults() {
    return this._visualSettings._applyGlobalPostDefaults();
  }
  subscribeShareState(...args) {
    return this._shareState.subscribe(...args);
  }
  _readShareState() {
    return this._visualSettings._readShareState();
  }
  _updateTrafficSyncChip(...args) {
    return this._feedback._updateTrafficSyncChip(...args);
  }
  _initPanelChrome() {
    return this._panelChrome._initPanelChrome();
  }
  attachDataManager(...args) {
    return this._layerBindings.attachDataManager(...args);
  }
  _runUserFacingContextAction(...args) {
    return this._contextControls._runUserFacingContextAction(...args);
  }
  _renderRadioState(...args) {
    return this._radioControls._renderRadioState(...args);
  }
  _initRightPanelAdaptiveLayout() {
    return this._panelLayout._initRightPanelAdaptiveLayout();
  }
  _scheduleRightPanelLayout(...args) {
    return this._panelChrome._scheduleRightPanelLayout(...args);
  }
  _initLeftPanelAdaptiveLayout() {
    return this._panelLayout._initLeftPanelAdaptiveLayout();
  }
  _scheduleLeftPanelLayout(...args) {
    return this._panelChrome._scheduleLeftPanelLayout(...args);
  }
  _presentPanel(...args) {
    return this._panelChrome._presentPanel(...args);
  }
  _buildSharePanelState() {
    return this._panelChrome._buildSharePanelState();
  }
  _restorePanelState(...args) {
    return this._panelChrome._restorePanelState(...args);
  }
  getDetectionState() {
    return this._visualSettings.getDetectionState();
  }
  getDetectionDiagnostics() {
    return this._visualSettings.getDetectionDiagnostics();
  }
  getVisualState() {
    return this._visualSettings.getVisualState();
  }
  _initRecordingOverlay() {
    return this._recording._initRecordingOverlay();
  }
  setRecordingMode(...args) {
    return this._recording.setRecordingMode(...args);
  }
  _updateGlobalLoadingFeedback(...args) {
    return this._feedback._updateGlobalLoadingFeedback(...args);
  }
  _showGlobalStatusNotice(...args) {
    return this._feedback._showGlobalStatusNotice(...args);
  }
  _startTrafficChipTicker() {
    return this._feedback._startTrafficChipTicker();
  }
  subscribeLocationSearch(...args) {
    return this._locationNavigation.subscribeLocationSearch(...args);
  }
  _initLocationControls(...args) {
    return this._locationNavigation._initLocationControls(...args);
  }
  _initOrbit(...args) {
    return this._locationNavigation._initOrbit(...args);
  }
  _toggleOrbit(...args) {
    return this._locationNavigation._toggleOrbit(...args);
  }
  _stopOrbit(...args) {
    return this._locationNavigation._stopOrbit(...args);
  }
  clearSelectedLayers(...args) {
    return this._contextControls.clearSelectedLayers(...args);
  }
  resetToGlobeView(...args) {
    return this._locationNavigation.resetToGlobeView(...args);
  }
  returnToStart() {
    return this._locationNavigation.returnToStart();
  }
  _showToast(...args) {
    return this._feedback._showToast(...args);
  }
  _updateDetectionButton(...args) {
    return this._visualSettings._updateDetectionButton(...args);
  }
  _layoutRightPanels() {
    return this._panelChrome._layoutRightPanels();
  }
  get hasShareState() {
    return !!this._hasShareState;
  }
}

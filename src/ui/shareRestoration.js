import { LayerStateCoordinator } from '../data/layerStateCoordinator.js';
import { stampInitialShareGesture } from '../navigationPolicy.js';
import { t } from '../i18n/index.js';
import { UiLifetime } from './uiLifetime.js';
import { canvasOf } from '../render/rendererOf.js';
import { isWorldTime, worldClock } from '../time/worldClock.js';

function applySharedWorldTime(state) {
  if (!isWorldTime(state?.worldTime)) return;
  worldClock.pause();
  worldClock.seek(state.worldTime);
}

/** Shared camera, map, detection, panel and durable layer restoration. */
export class ShareRestoration {
  constructor({
    viewer,
    navigation,
    syncShareState,
    showStatus,
    startLayers = [],
  }) {
    Object.assign(this, { viewer, navigation, syncShareState, showStatus });
    this._startLayers = startLayers;
    this._lifetime = new UiLifetime();
    this._disposed = false;
    this._hasShareState = false;
    this._shareRestoreGeneration = 0;
  }
  attachLinks(links) {
    this.shareLinkManager = links;
    this._initialShareState = links.parseInitialHash();
  }
  start() {
    const state = this._initialShareState;
    this._initialShareRestorePromise = state
      ? new Promise((resolve) => {
          this._resolveInitialShareRestore = resolve;
        })
      : Promise.resolve({ status: 'not-requested', share: null, layers: [] });
    if (state) {
      this._hasShareState = true;
      applySharedWorldTime(state);
      const token = this.navigation._beginDeferredNavigation('shared view', {
        cancelPendingSelection: false,
      });
      this._initialShareRestoreTimeout = this._lifetime.timeout(() => {
        const applyCamera =
          Number.isInteger(token) &&
          this.navigation._reassertNavigationHandoff(token);
        void this._runShareRestore(state, {
          applyCamera,
          navigationToken: token,
          layersPromise: this._layerStateRestorePromise,
          settle: (result) => this._settleInitialShareRestore(result),
        });
      }, 1500);
    } else {
      this.syncShareState();
      if (this.shareLinkManager.rejectedShareCode)
        this.showStatus(t("This share link can't be opened"));
    }
    const gesture = () => {
      if (
        !this._disposed &&
        (this._resolveInitialShareRestore || this._navigatedShareRestoreActive)
      )
        stampInitialShareGesture((options) =>
          this.navigation._stampNavigation(options),
        );
    };
    const canvas = canvasOf(this.viewer);
    this._lifetime.listen(canvas, 'pointerdown', gesture, { passive: true });
    this._lifetime.listen(canvas, 'wheel', gesture, { passive: true });
    this.shareLinkManager.watchNavigation?.((next) =>
      this._restoreNavigatedShare(next),
    );
  }
  async _runShareRestore(
    state,
    { applyCamera, navigationToken, layersPromise, settle },
  ) {
    const generation = this._shareRestoreGeneration;
    const current = () =>
      !this._disposed && generation === this._shareRestoreGeneration;
    try {
      const [share, layers] = await Promise.all([
        this.shareLinkManager.applyState(state, {
          applyCamera,
          navigationToken,
        }),
        layersPromise || [],
      ]);
      if (!current()) return;
      this.shareLinkManager.completeInitialRestore(state.restoreToken);
      settle({ status: 'settled', share, layers, navigationToken });
    } catch (error) {
      if (!current()) return;
      console.warn('[Share] view restoration failed', error);
      this.shareLinkManager.completeInitialRestore(state.restoreToken);
      this.showStatus(t("This share link can't be opened"));
      settle({
        status: 'failed',
        error: String(error?.message || error),
        share: null,
        layers: [],
      });
    }
  }
  _restoreNavigatedShare(state) {
    if (this._disposed || !state) return;
    const generation = ++this._shareRestoreGeneration;
    this._lifetime.cancelTimeout(this._initialShareRestoreTimeout);
    this._settleInitialShareRestore({
      status: 'superseded',
      share: null,
      layers: [],
    });
    this._initialShareState = state;
    this._hasShareState = true;
    this._navigatedShareRestoreActive = true;
    const settle = (result) => {
      if (this._disposed || generation !== this._shareRestoreGeneration) return;
      this._navigatedShareRestoreActive = false;
      window.dispatchEvent(
        new CustomEvent('gev:share-navigation-restore-settled', {
          detail: result,
        }),
      );
    };
    try {
      applySharedWorldTime(state);
      const token = this.navigation._beginDeferredNavigation('shared view');
      if (this._disposed || generation !== this._shareRestoreGeneration) return;
      const applyCamera =
        Number.isInteger(token) &&
        this.navigation._reassertNavigationHandoff(token);
      if (this._disposed || generation !== this._shareRestoreGeneration) return;
      const layersPromise = this._layerStateCoordinator?.applyShareLayerState({
        shareLayerState: state.layerState || null,
        shareCreatedAtMs: state.sharedAtMs ?? null,
      });
      if (this._disposed || generation !== this._shareRestoreGeneration) {
        return Promise.resolve(layersPromise).catch((error) => {
          console.warn('[Share] superseded layer restoration failed', error);
        });
      }
      return this._runShareRestore(state, {
        applyCamera,
        navigationToken: token,
        layersPromise,
        settle,
      });
    } catch (error) {
      if (this._disposed || generation !== this._shareRestoreGeneration) return;
      console.warn('[Share] view restoration failed to start', error);
      this.shareLinkManager.completeInitialRestore(state.restoreToken);
      this.showStatus(t("This share link can't be opened"));
      settle({
        status: 'failed',
        error: String(error?.message || error),
        share: null,
        layers: [],
      });
    }
  }
  connect(manager) {
    this._layerStateCoordinator?.destroy();
    this._layerStateCoordinator = null;
    this._layerStateRestorePromise = null;
    if (!manager) return;
    this._layerStateCoordinator = new LayerStateCoordinator(
      manager,
      this.shareLinkManager,
    );
    this._layerStateRestorePromise = this._layerStateCoordinator.start({
      shareLayerState: this._initialShareState?.layerState || null,
      shareCreatedAtMs: this._initialShareState?.sharedAtMs ?? null,
      allowLocalState: false,
      startLayerIds: this._initialShareState ? [] : this._startLayers,
    });
  }
  get initialRestorePromise() {
    return this._initialShareRestorePromise;
  }
  _settleInitialShareRestore(result) {
    if (!this._resolveInitialShareRestore) return;
    const resolve = this._resolveInitialShareRestore;
    this._resolveInitialShareRestore = null;
    resolve(result);
    window.dispatchEvent(
      new CustomEvent('gev:initial-share-restore-settled', { detail: result }),
    );
  }
  destroy() {
    if (this._disposed) return;
    this._disposed = true;
    this._shareRestoreGeneration++;
    this._layerStateCoordinator?.destroy();
    this._settleInitialShareRestore({
      status: 'destroyed',
      share: null,
      layers: [],
    });
    this._lifetime.destroy();
  }
}

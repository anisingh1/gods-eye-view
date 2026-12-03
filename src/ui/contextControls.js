import { t, tn } from '../i18n/index.js';
import { translateStatusMessage } from './statusText.js';

/** Retained Context actions: nearby installations and clearing selected layers. */
export class ContextControls {
  constructor({ elements, installations, actions, publish = () => {} }) {
    Object.assign(this, elements, { installations, actions, publish });
    this.listeners = new AbortController();
    this.destroyed = false;
    this._dataManager = null;
    this._installationsSearchBusy = false;
    this._preservePanelStateDuringLayerClear = false;
    this._clearSelectedLayersPromise = null;
    this._installationsSearchBtn?.addEventListener(
      'click',
      () => {
        if (this.destroyed || this._installationsSearchBusy) return;
        this._installationsSearchBusy = true;
        this._presentContext();
        void this._runUserFacingContextAction(async (notificationToken) => {
          if (!this._dataManager?.layers?.has('military-installations'))
            throw new Error('Military installations layer unavailable');
          const enabled = await this._dataManager.setEnabled(
            'military-installations',
            true,
            {
              origin: 'user',
              notificationToken,
            },
          );
          if (this.destroyed || enabled === false) return false;
          const searched = await this.installations.searchNearby();
          if (this.destroyed || searched === false) return false;
          const stats = this.installations.getStats();
          this.showToast(
            (stats?.statusMessage &&
              translateStatusMessage(stats.statusMessage)) ||
              (stats?.status === 'zoom-in'
                ? t('Zoom in to search mapped installations')
                : t('Nearby installations refreshed')),
          );
          return true;
        }, t('Nearby installations could not be refreshed; try again')).finally(
          () => {
            this._installationsSearchBusy = false;
            this._presentContext();
          },
        );
      },
      { signal: this.listeners.signal },
    );
    this._presentContext();
  }
  _presentContext() {
    if (!this.destroyed)
      this.publish({ installationsBusy: this._installationsSearchBusy });
  }
  connect(manager) {
    this._dataManager = manager;
  }
  showToast(message) {
    if (!this.destroyed) this.actions.showToast(message);
  }
  async _runUserFacingContextAction(
    operation,
    message = t('Context could not restore every layer; try again'),
    { falseIsFailure = true, localizedMessage = null } = {},
  ) {
    if (this.destroyed) return false;
    try {
      const result = await operation(Symbol('user-facing-context-action'));
      if (this.destroyed) return false;
      if (falseIsFailure && result === false)
        throw new Error('Context action did not complete');
      return result;
    } catch (error) {
      console.warn('[Context] user-facing action failed', error);
      this.showToast(
        localizedMessage ||
          (typeof message === 'function' ? message() : message),
      );
      return false;
    }
  }
  clearSelectedLayers() {
    if (this.destroyed)
      return Promise.resolve({
        targetIds: [],
        items: [],
        clearedIds: [],
        notClearedIds: [],
        cancelled: true,
      });
    if (this._clearSelectedLayersPromise)
      return this._clearSelectedLayersPromise;
    if (!this._dataManager?.clearSelectedLayers)
      return Promise.reject(new Error('Data manager unavailable'));
    this._preservePanelStateDuringLayerClear = true;
    this.actions.setClearBusy(true);
    this._clearSelectedLayersPromise = Promise.resolve()
      .then(() =>
        this._dataManager.clearSelectedLayers({
          origin: 'user',
          notificationToken: Symbol('clear-selected-layers'),
        }),
      )
      .then((result) => {
        if (!result.targetIds.length)
          this.showToast(t('No selected data layers'));
        else if (result.notClearedIds.length)
          this.showToast(
            tn(
              result.notClearedIds.length,
              '{count} data layer could not be cleared',
              '{count} data layers could not be cleared',
            ),
          );
        else
          this.showToast(
            tn(
              result.clearedIds.length,
              'Cleared {count} data layer',
              'Cleared {count} data layers',
            ),
          );
        return result;
      })
      .catch((error) => {
        console.warn('[Data] clear selected layers failed', error);
        this.showToast(t('Selected data layers could not be cleared'));
        return {
          targetIds: [],
          items: [],
          clearedIds: [],
          notClearedIds: [],
          error,
        };
      })
      .finally(() => {
        this.actions.setClearBusy(false);
        this._preservePanelStateDuringLayerClear = false;
        this._clearSelectedLayersPromise = null;
      });
    return this._clearSelectedLayersPromise;
  }
  disconnect() {
    this._dataManager = null;
  }
  stop() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.listeners.abort();
  }
}

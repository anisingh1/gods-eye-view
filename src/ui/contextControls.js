import { t, tn } from '../i18n/index.js';

/** Clearing selected layers without disturbing panel state. */
export class ContextControls {
  constructor({ actions }) {
    this.actions = actions;
    this.destroyed = false;
    this._dataManager = null;
    this._preservePanelStateDuringLayerClear = false;
    this._clearSelectedLayersPromise = null;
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
  }
}

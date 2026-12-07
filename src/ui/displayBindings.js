import { createFrameRateMonitor } from './frameRateMonitor.js';
import { bindApplicationShortcuts } from './visualInput.js';

/** Own keyboard/display subscriptions; settings remain with their state owners. */
export class DisplayBindings {
  constructor({ viewer, operations }) {
    Object.assign(this, { viewer }, operations);
  }

  _initUI() {
    this.destroy();
    this._frameRateMonitor = createFrameRateMonitor({
      viewer: this.viewer,
      documentRef: document,
    });
    this._applicationShortcuts = bindApplicationShortcuts({
      documentRef: document,
      actions: {
        toggleOrbit: () => this._toggleOrbit(),
        toggleLayers: () => this._togglePanel('data-panel'),
      },
    });
  }

  destroy() {
    this._applicationShortcuts?.destroy();
    this._applicationShortcuts = null;
    this._frameRateMonitor?.destroy();
    this._frameRateMonitor = null;
  }
}

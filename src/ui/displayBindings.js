import { createFrameRateMonitor } from './frameRateMonitor.js';
import { bindApplicationShortcuts } from './visualInput.js';
import { useDisplayStore } from './stores/display.js';
import { applicationPinia } from './vueRuntime.js';

/** Own keyboard/display subscriptions; settings remain with their state owners. */
export class DisplayBindings {
  constructor({ viewer, services, operations, readState, displayStore }) {
    Object.assign(
      this,
      { viewer, services, readState, displayStore },
      operations,
    );
  }

  _initUI() {
    const visual =
      (action) =>
      (...args) => {
        this.readState().shareLinkManager?.claimRestoreLane('visual');
        action(...args);
      };
    const cycleDetection = visual(() => {
      this.services.cycleDetectionMode();
      this._syncShareState();
    });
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
        cycleDetection,
      },
    });
    const store = this.displayStore ?? useDisplayStore(applicationPinia());
    const token = store.connect({
      setDensity: visual((value) => {
        this._setDetectionDensity(value);
        this._syncShareState();
      }),
      setAllocation: visual((value) => this._setDetectionAllocation(value)),
      setFade: visual((fadePct) => {
        this._setDetectionFade({ fadePct });
        this._syncShareState();
      }),
      setOutsideOpacity: visual((outsideOpacityPct) => {
        this._setDetectionFade({ outsideOpacityPct });
        this._syncShareState();
      }),
      cycleDetection,
      resetVisual: visual(() => {
        this._applyGlobalPostDefaults();
        this._setDetectionAllocation('ELASTIC');
        this._syncShareState();
      }),
    });
    this._detachDisplayControls = () => store.detach(token);
  }

  destroy() {
    this._applicationShortcuts?.destroy();
    this._applicationShortcuts = null;
    this._frameRateMonitor?.destroy();
    this._frameRateMonitor = null;
    this._detachDisplayControls?.();
    this._detachDisplayControls = null;
  }
}

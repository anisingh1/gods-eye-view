import { useDisplayStore } from './stores/display.js';
import { applicationPinia } from './vueRuntime.js';
import { onLocaleChange, t } from '../i18n/index.js';
import { UiLifetime } from './uiLifetime.js';
import {
  findEffects,
  findFrame,
  releaseUnboundEffects,
} from '../render/rendererOf.js';
import { VisualEffects } from './effects.js';
import {
  ALLOCATION_STRATEGIES,
  canonicalizeDensity,
  defaultDensityForProfile,
  normalizeAllocationStrategy,
  normalizeProfile,
  profileForDensity,
} from '../data/detectionPolicy.js';

const DETECTION_ALLOCATION_STORAGE_KEY = 'gev:detection-allocation:v1';

/** Detection preferences and map presentation shared by the UI and scenes. */
export class VisualSettings {
  constructor({
    viewer,
    services,
    operations,
    mapStackController,
    readShareLinks,
    store = useDisplayStore(applicationPinia()),
  }) {
    Object.assign(this, operations, {
      viewer,
      services,
      mapStackController,
      readShareLinks,
      store,
    });
    this._lifetime = new UiLifetime();
    this._lifetime.own(onLocaleChange(() => this._publishDisplay()));
    this._visualEffects = new VisualEffects({ effects: findEffects(viewer) });
    this._detectionDensityPct = 75;
    this._detectionFadePct = 7;
    this._detectionOutsidePct = 1;
    this._detectionModeLabel = null;
    this._detectionAllocationShown = 'ELASTIC';
    let allocation = 'ELASTIC';
    try {
      allocation =
        localStorage.getItem(DETECTION_ALLOCATION_STORAGE_KEY) || allocation;
    } catch {
      // Private mode keeps the preference for this visit.
    }
    this._detectionAllocationPreference =
      normalizeAllocationStrategy(allocation);
  }

  get shareLinkManager() {
    return this.readShareLinks();
  }

  _initBloomSharpen() {
    this._visualEffects.initPostProcess();
    this._publishDisplay();
  }

  _presentDetection() {
    const mode = this._detectionModeLabel;
    const enabled = mode != null && mode !== 'OFF';
    const labels = {
      SPARSE: t('SPARSE'),
      BALANCED: t('BALANCED'),
      DENSE: t('DENSE'),
    };
    return {
      button:
        mode == null
          ? null
          : {
              pressed: enabled,
              ariaLabel: enabled
                ? t('Detection overlay: {mode}', {
                    mode: String(mode).toLowerCase(),
                  })
                : t('Detection overlay: off'),
              label: labels[mode] ?? t('DETECT'),
              active: Object.hasOwn(labels, mode),
              panoptic: mode === 'DENSE',
            },
      rowsVisible: enabled,
      densityPct: this._detectionDensityPct,
      fadePct: this._detectionFadePct,
      outsideOpacityPct: this._detectionOutsidePct,
      allocation: this._detectionAllocationShown,
    };
  }

  _publishDisplay() {
    this.store.publish({ detection: this._presentDetection() });
  }

  _setDetectionDensity(pct = this._detectionDensityPct) {
    this._detectionDensityPct = canonicalizeDensity(pct);
    this.services.setDetectionTuning({ densityPct: this._detectionDensityPct });
    this._updateDetectionButton(this.services.getDetectionMode());
  }

  _setDetectionFade({
    fadePct = this._detectionFadePct,
    outsideOpacityPct = this._detectionOutsidePct,
  } = {}) {
    const whole = (value, max) =>
      Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
    this._detectionFadePct = whole(fadePct, 40);
    this._detectionOutsidePct = whole(outsideOpacityPct, 100);
    this.services.setKeyholeFadeTuning({
      fadeRatio: this._detectionFadePct / 100,
      outsideOpacity: this._detectionOutsidePct / 100,
    });
    this._publishDisplay();
    findFrame(this.viewer)?.requestRender('detection-tuning');
  }

  _setDetectionAllocation(strategy, { syncShare = true, persist = true } = {}) {
    const raw = String(strategy || '')
      .trim()
      .toUpperCase();
    if (!ALLOCATION_STRATEGIES.includes(raw))
      throw new TypeError(`Unknown detection allocation: ${strategy}`);
    const normalized = normalizeAllocationStrategy(raw);
    this._detectionAllocationPreference = normalized;
    this.services.setDetectionTuning({ allocationStrategy: normalized });
    this._detectionAllocationShown = normalized;
    this._publishDisplay();
    if (persist) {
      try {
        localStorage.setItem(DETECTION_ALLOCATION_STORAGE_KEY, normalized);
      } catch {
        // Private mode keeps the preference for this visit.
      }
    }
    if (syncShare) this._syncShareState();
    return true;
  }

  _syncDetectionUiFromEngine() {
    const tuning = this.services.getDetectionTuning();
    this._detectionDensityPct = canonicalizeDensity(tuning.densityPct);
    this._setDetectionAllocation(tuning.allocationStrategy, {
      syncShare: false,
      persist: false,
    });
    const fade = this.services.getKeyholeFadeTuning();
    this._setDetectionFade({
      fadePct: fade.fadeRatio * 100,
      outsideOpacityPct: fade.outsideOpacity * 100,
    });
    this._updateDetectionButton(this.services.getDetectionMode());
  }

  _setDetectionMode(mode) {
    if (!normalizeProfile(mode))
      throw new TypeError(`Unknown detection mode: ${mode}`);
    this.services.setDetectionModeByLabel(mode);
    this._syncDetectionUiFromEngine();
    this._syncShareState();
  }

  _applyGlobalPostDefaults() {
    this._setDetectionDensity(75);
    this._setDetectionAllocation(this._detectionAllocationPreference, {
      syncShare: false,
      persist: false,
    });
    this._setDetectionFade({ fadePct: 7, outsideOpacityPct: 1 });
    this._setDetectionMode('DENSE');
  }

  _readShareState() {
    return {
      options: {
        detectionMode: this.services.getDetectionMode(),
        detectionDensity: this._detectionDensityPct,
        detectionAllocation:
          this.services.getDetectionTuning().allocationStrategy,
        detectionFadePct: this._detectionFadePct,
        detectionOutsideOpacityPct: this._detectionOutsidePct,
        mapStack: this.mapStackController?.getActiveId?.() || 'photoreal',
      },
    };
  }

  getDetectionState() {
    return {
      detectionMode: this.services.getDetectionMode(),
      densityPct: this._detectionDensityPct,
      allocationStrategy: this.services.getDetectionTuning().allocationStrategy,
      fadePct: this._detectionFadePct,
      outsideOpacityPct: this._detectionOutsidePct,
    };
  }

  getDetectionDiagnostics() {
    return this.services.readDetectionDiagnostics();
  }

  setDetection({
    enabled,
    mode,
    densityPct,
    allocationStrategy,
    fadePct,
    outsideOpacityPct,
  } = {}) {
    const invalid = (error) => ({
      ok: false,
      error,
      ...this.getDetectionState(),
    });
    if (enabled !== undefined && typeof enabled !== 'boolean')
      return invalid(`Invalid detection enabled value: ${enabled}`);
    let profile = null;
    if (mode !== undefined) {
      profile = normalizeProfile(mode);
      if (!profile) return invalid(`Unknown detection mode: ${mode}`);
    }
    let density = null;
    if (densityPct != null) {
      if (!Number.isFinite(Number(densityPct)))
        return invalid(`Invalid density: ${densityPct}`);
      density = canonicalizeDensity(Number(densityPct));
    }
    if (
      profile &&
      profile !== 'OFF' &&
      density != null &&
      profileForDensity(density) !== profile
    )
      return invalid(
        `Detection mode ${profile} conflicts with density ${density}%`,
      );
    const allocation =
      allocationStrategy == null
        ? null
        : String(allocationStrategy).trim().toUpperCase();
    if (allocation && !ALLOCATION_STRATEGIES.includes(allocation))
      return invalid(`Unknown allocation strategy: ${allocationStrategy}`);
    if (allocationStrategy != null && !allocation)
      return invalid(`Unknown allocation strategy: ${allocationStrategy}`);
    if (fadePct != null && !Number.isFinite(Number(fadePct)))
      return invalid(`Invalid fade distance: ${fadePct}`);
    if (
      outsideOpacityPct != null &&
      !Number.isFinite(Number(outsideOpacityPct))
    )
      return invalid(`Invalid outside opacity: ${outsideOpacityPct}`);
    if (
      [
        enabled,
        mode,
        densityPct,
        allocationStrategy,
        fadePct,
        outsideOpacityPct,
      ].some((value) => value !== undefined)
    )
      this.shareLinkManager?.claimRestoreLane('visual');
    if (allocation)
      this._setDetectionAllocation(allocation, { syncShare: false });
    if (fadePct != null || outsideOpacityPct != null)
      this._setDetectionFade({
        fadePct: fadePct ?? undefined,
        outsideOpacityPct: outsideOpacityPct ?? undefined,
      });
    if (profile && profile !== 'OFF' && density == null)
      density = defaultDensityForProfile(profile);
    if (density != null) this._setDetectionDensity(density);
    if (enabled === false || profile === 'OFF')
      this.services.setDetectionModeByLabel('OFF');
    else if (profile) this.services.setDetectionModeByLabel(profile);
    else if (enabled === true && this.services.getDetectionMode() === 'OFF')
      this.services.setDetectionModeByLabel(
        profileForDensity(density ?? this._detectionDensityPct),
      );
    this._syncDetectionUiFromEngine();
    this._syncShareState();
    return { ok: true, ...this.getDetectionState() };
  }

  getVisualState() {
    return {
      detection: {
        mode: this.services.getDetectionMode(),
        density: this._detectionDensityPct,
        allocation: this.services.getDetectionTuning().allocationStrategy,
        fadePct: this._detectionFadePct,
        outsideOpacityPct: this._detectionOutsidePct,
      },
      mapStack: this.mapStackController?.getActiveId?.() || 'photoreal',
    };
  }

  async applyVisualState(state = {}, { isCurrent = null } = {}) {
    const superseded = () => isCurrent && !isCurrent();
    if (superseded()) return false;
    if (state.mapStack) {
      if (superseded()) return false;
      const stackBefore = this.mapStackController?.getActiveId();
      const generationBefore = this.mapStackController?.getSwitchGeneration();
      const selected = await this._setMapStack(state.mapStack, {
        syncShare: false,
      });
      if (superseded()) {
        const landed = selected?.activeId;
        const globeIsStillOurs =
          Number.isFinite(generationBefore) &&
          this.mapStackController.getSwitchGeneration() ===
            generationBefore + 1;
        if (globeIsStillOurs && stackBefore && landed !== stackBefore) {
          await this._setMapStack(stackBefore, { syncShare: false });
        }
        return false;
      }
      if (selected === false || selected?.ok === false) return false;
    }
    if (superseded()) return false;
    const detection = state.detection || {};
    if (typeof detection.density === 'number')
      this._setDetectionDensity(detection.density);
    if (detection.allocation)
      this._setDetectionAllocation(detection.allocation, { syncShare: false });
    this._setDetectionFade({
      fadePct: detection.fadePct,
      outsideOpacityPct: detection.outsideOpacityPct,
    });
    if (detection.mode) this._setDetectionMode(detection.mode);
    this._syncShareState();
    return true;
  }

  async restoreShareState(state = {}) {
    const committed = await this.applyVisualState({
      mapStack: state.mapStack,
      detection: {
        mode: state.detectionMode,
        density: state.detectionDensity,
        allocation: state.detectionAllocation,
        fadePct: state.detectionFadePct,
        outsideOpacityPct: state.detectionOutsideOpacityPct,
      },
    });
    if (state.panelState) this._restorePanelState(state.panelState);
    return committed;
  }

  _updateDetectionButton(mode) {
    this._detectionModeLabel = mode;
    this._publishDisplay();
    this._layoutRightPanels();
  }

  stop() {
    this._lifetime.destroy();
  }

  destroy() {
    this.stop();
    this._visualEffects.destroy();
    releaseUnboundEffects(this.viewer);
  }
}

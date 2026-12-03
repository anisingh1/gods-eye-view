/**
 * Applies layer state to the running application: restores shared and stored
 * layer choices and persists changes to browser storage.
 */

import {
  LAYER_RESTORE_ORIGINS,
  LAYER_STATE_REGISTRY,
  LAYER_STATE_STORAGE_KEY,
  REGISTRY_BY_ID,
  cloneLayerState,
  createDefaultLayerState,
  isExplicitLayerStateOrigin,
  layerOptionsForRestore,
  normalizeLayerState,
  optionSpecs,
  parseStoredLayerState,
  serializeStoredLayerState,
} from './layerState.js';
import { browserStorage } from '../browserStorage.js';

function currentLayerOutcome(dataManager, layerId) {
  const state = dataManager.getLayerLifecycleState?.(layerId);
  return {
    settledEnabled: Boolean(state?.enabled),
    lifecycleState: state?.lifecycleState || 'missing',
    lifecycleUncertain: Boolean(state?.uncertain),
  };
}

/**
 * Owns durable user layer preferences independently from transient runtime
 * choreography, and coordinates passive post-registration restoration.
 */
export class LayerStateCoordinator {
  constructor(
    dataManager,
    shareLinkManager,
    {
      storage = browserStorage(),
      restoreGate = null,
      onDurableStateChange = null,
    } = {},
  ) {
    if (!dataManager?.registrationsFinalized) {
      throw new Error(
        'Layer state requires finalized data-layer registrations',
      );
    }
    this.dataManager = dataManager;
    this.shareLinkManager = shareLinkManager || null;
    this.storage = storage;
    this.restoreGate = restoreGate;
    this.onDurableStateChange = onDurableStateChange;
    this._durableState = createDefaultLayerState();
    this._source = 'defaults';
    this._destroyed = false;
    this._restoreControllers = new Map();
    this._unsubscribe = this.dataManager.subscribe((change) =>
      this._handleManagerChange(change),
    );
    this._unsubscribeVisibilityRequests =
      this.dataManager.subscribeVisibilityRequests((change) =>
        this._handleVisibilityRequest(change),
      );
    this.restorePromise = Promise.resolve([]);
    this.lastRestoreResults = [];
  }

  start({
    shareLayerState = null,
    allowLocalState = true,
    startLayerIds = [],
  } = {}) {
    if (this._destroyed)
      throw new Error('Layer-state coordinator is destroyed');
    let selected = shareLayerState ? this._normalize(shareLayerState) : null;
    if (selected) {
      this._source = 'share';
    } else if (allowLocalState) {
      let stored = null;
      try {
        stored = parseStoredLayerState(
          this.storage?.getItem?.(LAYER_STATE_STORAGE_KEY),
        );
      } catch {
        /* best effort */
      }
      if (stored) {
        selected = this._normalize(stored);
        this._source = 'local';
      }
    }
    if (!selected && startLayerIds.length) {
      // The layers the application starts with when nothing names any:
      // restored passively, so they are never written as the user's choice.
      selected = this._normalize({ enabledLayerIds: startLayerIds });
      this._source = 'start';
    } else if (!selected && !allowLocalState) {
      // A valid historical camera/style share with no v2 layer payload keeps
      // the exact legacy default-layer behavior. It must not inherit an
      // unrelated recipient's saved local layer preferences.
      this._source = 'legacy-share';
    }
    this._durableState = selected || createDefaultLayerState();
    this.shareLinkManager?.setLayerStateProvider?.(() =>
      this.getDurableState(),
    );
    this.shareLinkManager?.onLayerStateChange?.();
    this._notifyDurableState();
    if (!selected) return this.restorePromise;
    this.restorePromise = this._restoreSelectedState(
      this._source === 'share'
        ? LAYER_RESTORE_ORIGINS.share
        : LAYER_RESTORE_ORIGINS.local,
    );
    return this.restorePromise;
  }

  /**
   * Replace the running layer state with a share opened later in this tab
   * (hash navigation). Every in-flight restore is
   * superseded; the new state restores through the same passive share origin
   * as start-up, so recipient-local preferences are never written. A share
   * without a layer payload restores the defaults, as a reload of it would.
   */
  applyShareLayerState({ shareLayerState = null } = {}) {
    if (this._destroyed) return Promise.resolve([]);
    for (const controller of this._restoreControllers.values())
      controller.abort('superseded-by-share-navigation');
    const selected = shareLayerState ? this._normalize(shareLayerState) : null;
    this._source = selected ? 'share' : 'legacy-share';
    this._durableState = selected || createDefaultLayerState();
    this.shareLinkManager?.onLayerStateChange?.();
    this._notifyDurableState();
    this.restorePromise = this._restoreSelectedState(
      LAYER_RESTORE_ORIGINS.share,
    );
    return this.restorePromise;
  }

  get source() {
    return this._source;
  }

  /**
   * Canonical layer state holding only the layers this application
   * registered. An application built without a layer never restores, stores
   * or shares it, even when a link or saved state from a build that has it
   * names it.
   */
  _normalize(candidate) {
    const input = candidate && typeof candidate === 'object' ? candidate : {};
    return normalizeLayerState({
      ...input,
      enabledLayerIds: Array.isArray(input.enabledLayerIds)
        ? input.enabledLayerIds.filter((id) =>
            this.dataManager.layers.has(String(id)),
          )
        : [],
    });
  }

  getDurableState() {
    return cloneLayerState(this._durableState);
  }

  _notifyDurableState() {
    try {
      this.onDurableStateChange?.(this.getDurableState());
    } catch {
      /* UI sync is best effort */
    }
  }

  _handleVisibilityRequest(change) {
    if (!isExplicitLayerStateOrigin(change?.origin)) return;
    this._restoreControllers
      .get(change.layerId)
      ?.abort('superseded-by-explicit-visibility');
  }

  /** Revoke every passive restore before explicit navigation can be reclaimed. */
  cancelPendingRestores(reason = 'superseded-by-explicit-navigation') {
    for (const controller of this._restoreControllers.values())
      controller.abort(reason);
  }

  _handleManagerChange(change) {
    if (!change || this._destroyed) return;
    if (!isExplicitLayerStateOrigin(change.origin)) return;
    if (change.type === 'selection-cleared') {
      // Only layers a newer request turned back on survive Clear All. Any
      // other saved layer would reappear from the share link or a reload.
      const stillEnabled = new Set(change.enabledLayerIds || []);
      const dropped = this._durableState.enabledLayerIds.filter(
        (id) => !stillEnabled.has(id),
      );
      if (dropped.length === 0) return;
      for (const layerId of dropped) {
        this._restoreControllers
          .get(layerId)
          ?.abort('superseded-by-explicit-visibility');
      }
      this._commitExplicit({
        ...this._durableState,
        enabledLayerIds: this._durableState.enabledLayerIds.filter((id) =>
          stillEnabled.has(id),
        ),
      });
      return;
    }
    if (change.type === 'visibility') {
      this._restoreControllers
        .get(change.layerId)
        ?.abort('superseded-by-explicit-visibility');
      const enabled = new Set(this._durableState.enabledLayerIds);
      if (change.enabled) enabled.add(change.layerId);
      else enabled.delete(change.layerId);
      this._commitExplicit({
        ...this._durableState,
        enabledLayerIds: [...enabled],
      });
      return;
    }
    if (change.type !== 'params') return;
    const entry = REGISTRY_BY_ID.get(change.layerId);
    if (!entry?.optionOwner) return;
    const ownerId = entry.optionOwner;
    const nextOwnerOptions = { ...this._durableState.options[ownerId] };
    const requestedParams = change.requestedParams || {};
    let changed = false;
    for (const spec of optionSpecs(ownerId)) {
      // Only persist keys present in this explicit request. getLayerParams()
      // can return a wider live snapshot containing transient or passively
      // changed values that this user action did not own.
      const explicitlyRequested = Object.hasOwn(requestedParams, spec.key);
      // Packed options can persist only the subkeys owned by this request.
      const requestedValue = explicitlyRequested
        ? change.params[spec.key]
        : spec.patchRequested?.(
            nextOwnerOptions[spec.key],
            change.params[spec.key],
            requestedParams,
          );
      if (!explicitlyRequested && requestedValue === undefined) continue;
      const value = spec.normalize(requestedValue);
      if (value === null) {
        if (spec.defaultValue !== null || change.params[spec.key] !== null)
          continue;
      }
      nextOwnerOptions[spec.key] = value;
      changed = true;
    }
    if (!changed) return;
    this._commitExplicit({
      ...this._durableState,
      options: { ...this._durableState.options, [ownerId]: nextOwnerOptions },
    });
  }

  _commitExplicit(candidate) {
    this._durableState = this._normalize(candidate);
    const serialized = serializeStoredLayerState(this._durableState);
    try {
      if (this.storage?.getItem?.(LAYER_STATE_STORAGE_KEY) !== serialized) {
        this.storage?.setItem?.(LAYER_STATE_STORAGE_KEY, serialized);
      }
    } catch {
      /* storage can be unavailable or quota-limited */
    }
    this.shareLinkManager?.onLayerStateChange?.();
    this._notifyDurableState();
  }

  async _waitForRestoreGate() {
    if (!this.restoreGate) return;
    await (typeof this.restoreGate === 'function'
      ? this.restoreGate()
      : this.restoreGate);
  }

  async _restoreSelectedState(origin) {
    // One controller set per run: a superseded run must not clear the newer
    // run's controllers when it settles.
    const controllers = new Map();
    for (const entry of LAYER_STATE_REGISTRY) {
      controllers.set(entry.id, new AbortController());
    }
    this._restoreControllers = controllers;
    try {
      await this._waitForRestoreGate();
      const enabled = new Set(this._durableState.enabledLayerIds);
      const settled = await Promise.allSettled(
        LAYER_STATE_REGISTRY.map(async (entry) => {
          const controller = controllers.get(entry.id);
          const targetEnabled = enabled.has(entry.id);
          const options = layerOptionsForRestore(this._durableState, entry.id);
          if (this._destroyed || controller?.signal.aborted) {
            return {
              layerId: entry.id,
              targetEnabled,
              origin,
              phase: 'reserved',
              ...currentLayerOutcome(this.dataManager, entry.id),
              appliedOptions: {},
              cancellationReason: this._destroyed ? 'destroyed' : 'superseded',
              errorClass: 'cancelled',
              persistenceWrite: false,
              succeeded: false,
            };
          }
          // Reserve passive option state before any asynchronous lifecycle work.
          // A later explicit params intent then wins on its own lane without
          // cancelling or being overwritten by the visibility restore.
          const paramsSucceeded =
            !options ||
            Object.keys(options).length === 0 ||
            this.dataManager.setLayerParams(entry.id, options, { origin });
          return this.dataManager
            .restoreLayerState(
              entry.id,
              {
                enabled: targetEnabled,
                params: null,
              },
              { origin, signal: controller.signal },
            )
            .then((result) => ({
              ...result,
              appliedOptions: paramsSucceeded && options ? options : {},
              errorClass: paramsSucceeded
                ? result.errorClass
                : 'ParamsRejected',
              succeeded: paramsSucceeded && result.succeeded,
            }));
        }),
      );
      const results = settled.map((result, index) => {
        if (result.status === 'fulfilled') return result.value;
        const entry = LAYER_STATE_REGISTRY[index];
        return {
          layerId: entry.id,
          targetEnabled: enabled.has(entry.id),
          origin,
          phase: 'coordinator',
          ...currentLayerOutcome(this.dataManager, entry.id),
          appliedOptions: {},
          cancellationReason: null,
          errorClass: result.reason?.name || 'Error',
          error: String(result.reason?.message || result.reason),
          persistenceWrite: false,
          succeeded: false,
        };
      });
      // A run superseded by a newer share keeps the newer run's results.
      if (this._restoreControllers === controllers)
        this.lastRestoreResults = results;
      return results.map((result) => ({ ...result }));
    } finally {
      if (this._restoreControllers === controllers)
        this._restoreControllers.clear();
      this._notifyDurableState();
    }
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const controller of this._restoreControllers.values())
      controller.abort('coordinator-destroyed');
    this._restoreControllers.clear();
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._unsubscribeVisibilityRequests?.();
    this._unsubscribeVisibilityRequests = null;
    this.shareLinkManager?.setLayerStateProvider?.(null);
    this.onDurableStateChange = null;
  }
}

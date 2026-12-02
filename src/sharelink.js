import { toDegrees, toRadians } from './geo/index.js';
import { findCamera } from './render/rendererOf.js';

import {
  migrateDetectionState,
  normalizeAllocationStrategy,
} from './data/detectionPolicy.js';
import {
  KEYHOLE_LABEL_FEATHER_RATIO,
  KEYHOLE_OUTSIDE_OPACITY_DEFAULT,
} from './celestialRing.js';

import { worldClock as pageWorldClock } from './time/worldClock.js';

import {
  decodeLayerStateParams,
  encodeLayerStateParams,
} from './data/layerState.js';

import {
  SHARE_VIEW_PANELS,
  decodeShareView,
  encodeShareView,
  normalizeLibraryTokens,
} from './share/viewCodec.js';
import {
  fromLegacyShareState,
  toLegacyShareState,
} from './share/legacyShareState.js';
import {
  appRootUrl,
  parseSharePath,
  shareLinkUrl,
} from './share/shareLinkPath.js';

/**
 * Share Links — URL Hash State Management
 *
 * The address bar follows the live view in the long hash form:
 * #lat=37.77&lon=-122.42&alt=800&heading=0&pitch=-35&dm=BALANCED&dd=50&da=elastic&kf=7&ko=1&map=photoreal
 *
 * A shared link is the short form, `<app>/share/<code>`, with the code from
 * src/share/viewCodec.js (docs/SHARE-LINK-FORMAT.md). Both forms open here.
 */

const DEBOUNCE_MS = 500;

const SHARE_UI_STATE_PARAM = 'ui';

const SHARE_CREATED_AT_PARAM = 'at';

// The panel and visual-preset parameter tables are the share format's own
// (src/share/viewCodec.js); the long form spells their entries by token.
const SHARE_PANEL_STATE_BY_TOKEN = Object.freeze(
  new Map(SHARE_VIEW_PANELS.map((entry) => [entry.token, entry])),
);

export class ShareLinkManager {
  constructor(
    viewer,
    {
      onRestore,
      isNavigationCurrent,
      cancelOwnedNavigation,
      initialShareCode = null,
      camera = findCamera(viewer),
      worldClock = pageWorldClock,
    } = {},
  ) {
    if (!camera) throw new Error('ShareLinkManager needs a camera port');
    this.viewer = viewer;
    this._camera = camera;
    this._worldClock = worldClock;
    // A host may hand over the share code to open instead of the address.
    this._initialShareCode =
      typeof initialShareCode === 'string' ? initialShareCode : null;
    // Why the share code this page opened with was refused, if it was.
    this.rejectedShareCode = null;

    this._onRestore = onRestore;
    this._debounceTimer = null;

    this._detectionMode = 'OFF';
    this._detectionDensity = 50;
    this._detectionAllocation = 'ELASTIC';
    // The link this session makes starts from what it draws.
    this._detectionFadePct = Math.round(KEYHOLE_LABEL_FEATHER_RATIO * 100);
    this._detectionOutsideOpacityPct = Math.round(
      KEYHOLE_OUTSIDE_OPACITY_DEFAULT * 100,
    );

    this._mapStack = 'photoreal';
    this._layerStateProvider = null;
    this._libraryParamsEncoder = null;
    this._libraryShareListener = null;
    // The opening share's Data Library tokens: null when the page opened
    // without a share, [] for a share that switches no library entry on.
    this._initialLibraryTokens = null;
    this._panelStateProvider = null;

    this._initialRestorePending = false;
    // Who holds the hash writes (holdWrites).
    this._writeHolds = new Set();
    // Each incoming share (start-up or a later hash navigation) gets a token;
    // only the newest one may release URL-write suppression.
    this._restoreToken = 0;
    // The hash this page last read or wrote. A location change back to it is
    // the app's own state, never an incoming share.
    this._knownHash = null;
    this._unwatchNavigation = null;
    this._restoreAuthority = {
      visual: 0,
      map: 0,
      panels: new Map(),
    };
    this._destroyed = false;
    this._restoreGeneration = 0;
    this._activeCameraFlight = null;
    this._isNavigationCurrent =
      typeof isNavigationCurrent === 'function'
        ? isNavigationCurrent
        : () => true;
    this._cancelOwnedNavigation =
      typeof cancelOwnedNavigation === 'function'
        ? cancelOwnedNavigation
        : null;

    // The hash follows the camera as it moves, and catches up with where
    // it comes to rest.
    const schedule = () => this._scheduleUpdate();
    this._cameraOffs = [
      camera.on('changed', schedule),
      camera.on('moveEnd', schedule),
    ];
  }

  /**
   * Parse the share this page opened with: the host's `initialShareCode`, a
   * `/share/<code>` address, or a long-form hash. Returns the parsed state, or
   * null for none. A share code that cannot be opened is recorded in
   * `rejectedShareCode` and restores nothing.
   */
  parseInitialHash() {
    const hash = window.location.hash.slice(1);
    this._knownHash = hash;
    const code =
      this._initialShareCode ??
      parseSharePath(window.location.pathname)?.code ??
      null;
    this._initialShareCode = null;
    const state =
      code === null ? this._parseShareHash(hash) : this._parseShareCode(code);
    if (!state) return null;
    // A share decides which library entries are on, as it does for core
    // layers: one without `lib` switches none on.
    this._initialLibraryTokens = state.library ?? [];
    this._beginIncomingRestore(state);
    return state;
  }

  /**
   * The Data Library tokens of the share this page opened with, or null when
   * it opened without one. Read by the library once it knows its entries.
   * @returns {string[]|null}
   */
  get initialLibraryTokens() {
    return this._initialLibraryTokens ? [...this._initialLibraryTokens] : null;
  }

  /**
   * Install the Data Library's listener for shares opened in this tab after
   * start-up. It receives the share's tokens ([] when it switches none on).
   * @param {((tokens: string[]) => void) | null} listener
   */
  setLibraryShareListener(listener) {
    this._libraryShareListener =
      typeof listener === 'function' ? listener : null;
  }

  /**
   * The restore state for a share code, in the long form's parsed shape plus
   * `shareView` (what the view follows, with its offset and last-known fix)
   * and `worldTime` (null when the link was made live), or null when the
   * code is refused.
   */
  _parseShareCode(code) {
    const result = decodeShareView(code);
    if (!result.ok) {
      this.rejectedShareCode = result.reason;
      return null;
    }
    const state = toLegacyShareState(result.state);
    state.shareView = result.state.view;
    state.worldTime = result.state.worldTime;
    return state;
  }

  /** Parse one hash without side effects. Returns null unless it is a share. */
  _parseShareHash(hash) {
    if (!hash) return null;

    const params = new URLSearchParams(hash);
    const lat = parseFloat(params.get('lat'));
    const lon = parseFloat(params.get('lon'));

    // Coordinates drive Cartesian conversion, so reject non-finite URL values
    // before marking a share restoration as pending. `parseFloat('Infinity')`
    // is not NaN and would otherwise reach Cesium asynchronously at startup.
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    const parseOr = (value, fallback) => {
      const num = parseFloat(value);
      return Number.isFinite(num) ? num : fallback;
    };

    const restoredDetection = migrateDetectionState(
      params.get('dm') || 'OFF',
      parseOr(params.get('dd'), 50),
      50,
    );

    const decodedLayerState = decodeLayerStateParams(params);
    const state = {
      lat,
      lon,
      alt: parseOr(params.get('alt'), 800),
      heading: parseOr(params.get('heading'), 0),
      pitch: parseOr(params.get('pitch'), -35),
      roll: parseOr(params.get('roll'), 0),
      style: 'normal',

      detectionMode: restoredDetection.enabled
        ? restoredDetection.profile
        : 'OFF',
      detectionDensity: restoredDetection.densityPct,
      detectionAllocation: normalizeAllocationStrategy(params.get('da')),
      detectionFadePct: Math.max(
        0,
        Math.min(40, Math.round(parseOr(params.get('kf'), 16))),
      ),
      // Links predating `ko` were authored when 5 was the default. Later links write `ko`
      // explicitly. The first-run default lives in celestialRing.js.
      detectionOutsideOpacityPct: Math.max(
        0,
        Math.min(100, Math.round(parseOr(params.get('ko'), 5))),
      ),

      mapStack: params.get('map') || 'photoreal',
      layerState: decodedLayerState,
      layerStateInvalid:
        params.get('v') === '2' &&
        params.has('l') &&
        decodedLayerState === null,
      panelState: decodePanelStateParams(params),
      library: normalizeLibraryTokens(params.get('lib')),
      sharedAtMs: decodeShareCreatedAtMs(params),
    };
    return state;
  }

  /** Reserve restore lanes and hold URL writes for one incoming share. */
  _beginIncomingRestore(state) {
    state.restoreAuthority = {
      visual: this._restoreAuthority.visual,
      map: this._restoreAuthority.map,
      panels: new Map(this._restoreAuthority.panels),
    };
    state.restoreToken = ++this._restoreToken;
    // Hold URL writes until the complete incoming state has been restored. A
    // debounced write of the previous view must not land over the new link.
    this._initialRestorePending = true;
    clearTimeout(this._debounceTimer);
    this._debounceTimer = null;
  }

  /**
   * Restore a share link opened in this tab after start-up: a pasted address,
   * a followed link, or Back/Forward. The app's own replaceState writes never
   * fire these events, and a hash equal to the last one read or written is
   * ignored anyway, so only a genuinely different incoming share restores.
   */
  watchNavigation(onNavigate) {
    this._unwatchNavigation?.();
    if (this._destroyed || typeof onNavigate !== 'function') return;
    const target = globalThis.window;
    if (typeof target?.addEventListener !== 'function') return;
    const handler = () => this._handleLocationChange(onNavigate);
    this._onNavigate = onNavigate;
    target.addEventListener('hashchange', handler);
    target.addEventListener('popstate', handler);
    this._unwatchNavigation = () => {
      target.removeEventListener('hashchange', handler);
      target.removeEventListener('popstate', handler);
      this._unwatchNavigation = null;
      this._onNavigate = null;
    };
  }

  /**
   * Restore a share hash now, even when it is the one the address already
   * shows: an owner that changed the view under it (Stories, after a GEV
   * scene) hands the person's view back this way. Navigation must be watched.
   * @param {string} hash Without the leading `#`.
   * @returns {boolean} Whether a restore began: false when the hash is not a
   *   share state, which a later hashchange may then try again.
   */
  restore(hash) {
    if (this._destroyed || !this._onNavigate || typeof hash !== 'string')
      return false;
    const url = new URL(window.location.href);
    url.hash = hash;
    history.replaceState(history.state, '', url.href);
    this._knownHash = null;
    if (this._handleLocationChange(this._onNavigate)) return true;
    this._knownHash = null;
    return false;
  }

  /** @returns {boolean} Whether a restore began. */
  _handleLocationChange(onNavigate) {
    if (this._destroyed) return false;
    const hash = window.location.hash.slice(1);
    // Back/Forward fires both popstate and hashchange for one entry.
    if (hash === this._knownHash) return false;
    this._knownHash = hash;
    const state = this._parseShareHash(hash);
    if (!state) return false;
    this._beginIncomingRestore(state);
    onNavigate(state);
    try {
      this._libraryShareListener?.(state.library ?? []);
    } catch (error) {
      console.warn('[ShareLink] library restore failed:', error);
    }
    return true;
  }

  /**
   * Apply a parsed state to the viewer + style manager.
   */
  async applyState(state, { applyCamera = true, navigationToken = null } = {}) {
    if (this._destroyed || !state)
      return { succeeded: false, reason: 'unavailable' };
    const view = {
      destination: { lon: state.lon, lat: state.lat, height: state.alt },
      orientation: {
        heading: toRadians(state.heading),
        pitch: toRadians(state.pitch),
        roll: toRadians(state.roll),
      },
    };
    let cameraPromise = Promise.resolve({
      status: applyCamera ? 'superseded' : 'skipped',
    });
    if (applyCamera && this._isNavigationCurrent(navigationToken)) {
      const restoreGeneration = ++this._restoreGeneration;
      let settleCamera;
      cameraPromise = new Promise((resolve) => {
        settleCamera = resolve;
      });
      const releaseOwnedFlight = (status = 'cancelled') => {
        if (this._activeCameraFlight?.restoreGeneration === restoreGeneration) {
          this._activeCameraFlight = null;
        }
        settleCamera({ status });
      };
      this._activeCameraFlight = {
        restoreGeneration,
        navigationToken,
        settle: releaseOwnedFlight,
      };
      // Re-apply the final pose only while this share restoration still owns
      // navigation. A later user or voice command wins over delayed restore.
      this._camera.flyTo(view.destination, {
        orientation: view.orientation,
        durationS: 3.0,
        easing: 'cubicInOut',
        onComplete: () => {
          if (
            this._destroyed ||
            restoreGeneration !== this._restoreGeneration ||
            !this._isNavigationCurrent(navigationToken)
          ) {
            releaseOwnedFlight('superseded');
            return;
          }
          this._camera.setView(view);
          releaseOwnedFlight('applied');
        },
        onCancel: () => releaseOwnedFlight('cancelled'),
      });
    }

    // Notify the style manager via callback
    const reserved = state.restoreAuthority || null;
    const visualCurrent =
      !reserved || reserved.visual === this._restoreAuthority.visual;
    const mapCurrent = !reserved || reserved.map === this._restoreAuthority.map;
    let panelState = state.panelState;
    if (reserved && panelState?.specs) {
      panelState = {
        specs: panelState.specs.filter(
          (spec) =>
            (reserved.panels?.get(spec.id) || 0) ===
            (this._restoreAuthority.panels.get(spec.id) || 0),
        ),
      };
      if (panelState.specs.length === 0) panelState = null;
    }
    let restoreStatus = 'skipped';
    if (this._onRestore) {
      await this._onRestore({
        style: visualCurrent ? state.style : undefined,

        detectionMode: visualCurrent ? state.detectionMode : undefined,
        detectionDensity: visualCurrent ? state.detectionDensity : undefined,
        detectionAllocation: visualCurrent
          ? state.detectionAllocation
          : undefined,
        detectionFadePct: visualCurrent ? state.detectionFadePct : undefined,
        detectionOutsideOpacityPct: visualCurrent
          ? state.detectionOutsideOpacityPct
          : undefined,

        mapStack: mapCurrent ? state.mapStack : undefined,
        panelState,
      });
      restoreStatus = 'applied';
    }
    const camera = await cameraPromise;
    return {
      succeeded: !this._destroyed,
      camera: camera.status,
      visual: visualCurrent ? restoreStatus : 'superseded',
      map: mapCurrent ? restoreStatus : 'superseded',
      panels: panelState
        ? restoreStatus
        : state.panelState
          ? 'superseded'
          : 'skipped',
    };
  }

  /**
   * Release hash suppression only after every restore owner settles. A token
   * from a superseded share restore leaves the newer one holding the URL.
   */
  completeInitialRestore(restoreToken = this._restoreToken) {
    if (!this._initialRestorePending) return;
    if (restoreToken !== this._restoreToken) return;
    this._initialRestorePending = false;
    this._scheduleUpdate();
  }

  /** Mark a newer explicit action as owner of one delayed restore lane. */
  claimRestoreLane(lane, panelId = null) {
    if (!this._initialRestorePending) return;
    if (lane === 'panel' && panelId) {
      this._restoreAuthority.panels.set(
        panelId,
        (this._restoreAuthority.panels.get(panelId) || 0) + 1,
      );
    } else if (lane === 'visual' || lane === 'map') {
      this._restoreAuthority[lane] += 1;
    }
  }

  /** Install the finalized durable layer-state source used by URL generation. */
  setLayerStateProvider(provider) {
    this._layerStateProvider = typeof provider === 'function' ? provider : null;
  }

  /**
   * Install the Data Library's `lib=` writer. Library selections travel in
   * their own field and never touch the core layer-token ledger.
   * @param {((params: URLSearchParams) => void) | null} encoder
   */
  setLibraryParamsEncoder(encoder) {
    this._libraryParamsEncoder = typeof encoder === 'function' ? encoder : null;
  }

  /** Called when the Data Library selection changes. */
  onLibraryStateChange() {
    this._scheduleUpdate();
  }

  /** Install the finalized panel-state source used by URL generation. */
  setPanelStateProvider(provider) {
    this._panelStateProvider = typeof provider === 'function' ? provider : null;
  }

  /** Called only when the durable layer preference model changes. */
  onLayerStateChange() {
    this._scheduleUpdate();
  }

  /** Called when the panel-state provider changes. */
  onPanelStateChange(panelId = null) {
    if (panelId) this.claimRestoreLane('panel', panelId);
    this._scheduleUpdate();
  }

  _encodePanelStateParam(params, panelState) {
    if (
      !panelState ||
      !Array.isArray(panelState.specs) ||
      panelState.specs.length === 0
    ) {
      params.delete(SHARE_UI_STATE_PARAM);
      return;
    }
    const assignments = [];
    for (const spec of SHARE_VIEW_PANELS) {
      const state = panelState.specs.find((entry) => entry.id === spec.id);
      if (!state || typeof state.collapsed !== 'boolean') continue;
      assignments.push(`${spec.token}.c.${state.collapsed ? '1' : '0'}`);
      if (spec.pinnable && typeof state.pinned === 'boolean') {
        assignments.push(`${spec.token}.p.${state.pinned ? '1' : '0'}`);
      }
    }
    if (assignments.length)
      params.set(SHARE_UI_STATE_PARAM, assignments.join('_'));
    else params.delete(SHARE_UI_STATE_PARAM);
  }

  onDisplayChange(extras = {}) {
    if (typeof extras.detectionMode === 'string')
      this._detectionMode = extras.detectionMode.toUpperCase();
    if (typeof extras.detectionDensity === 'number')
      this._detectionDensity = extras.detectionDensity;
    if (typeof extras.detectionAllocation === 'string') {
      this._detectionAllocation = normalizeAllocationStrategy(
        extras.detectionAllocation,
      );
    }
    if (typeof extras.detectionFadePct === 'number') {
      this._detectionFadePct = Math.max(
        0,
        Math.min(40, Math.round(extras.detectionFadePct)),
      );
    }
    if (typeof extras.detectionOutsideOpacityPct === 'number') {
      this._detectionOutsideOpacityPct = Math.max(
        0,
        Math.min(100, Math.round(extras.detectionOutsideOpacityPct)),
      );
    }

    if (typeof extras.mapStack === 'string') this._mapStack = extras.mapStack;
    this._scheduleUpdate();
  }

  /**
   * The share link for the current state, `<app>/share/<code>`, stamped with
   * its creation time, or null before the camera has a position. While the
   * camera follows an entity, the link follows it too.
   */
  buildLink({ nowMs = Date.now() } = {}) {
    const params = this._buildHashParams();
    if (!params) return null;
    // The long form is the one description of the live state; the code is
    // that state in the share format.
    const state = fromLegacyShareState(this._parseShareHash(params.toString()));
    state.sharedAtMs = Math.floor(nowMs / 1000) * 1000;
    // Away from live, the link opens at the same world time.
    state.worldTime = this._worldClock.isLive()
      ? null
      : Math.floor(this._worldClock.now() / 1000) * 1000;
    return shareLinkUrl(encodeShareView(state), window.location.href);
  }

  /** Copy a current-state snapshot with a copy-time timestamp. Returns true on success. */
  async copyLink({ nowMs = Date.now() } = {}) {
    try {
      const href = this.buildLink({ nowMs });
      if (!href) return false;
      await navigator.clipboard.writeText(href);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Hold the address's hash writes, for an owner that covers the view and
   * keeps the person's camera and layers out of the address while it does
   * (the opening camera flight). Each `owner` holds and releases its own
   * hold; once none holds, the current view is written again.
   * @param {boolean} held
   * @param {string} [owner]
   */
  holdWrites(held, owner = 'scene') {
    if (held && !this._writesHeld && this._debounceTimer) {
      // A view change still waiting for its debounce is written first, so
      // the address the owner saves is the live view.
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
      this._updateHash();
    }
    if (held) this._writeHolds.add(owner);
    else this._writeHolds.delete(owner);
    if (!this._writesHeld) this._scheduleUpdate();
    else clearTimeout(this._debounceTimer);
  }

  get _writesHeld() {
    return this._writeHolds.size > 0;
  }

  _scheduleUpdate() {
    if (this._destroyed || this._initialRestorePending || this._writesHeld)
      return;
    clearTimeout(this._debounceTimer);
    this._debounceTimer = setTimeout(() => this._updateHash(), DEBOUNCE_MS);
  }

  _updateHash() {
    if (this._destroyed || this._initialRestorePending) return;
    const params = this._buildHashParams();
    if (!params) return;
    // The hash belongs to this page's address, not the document base the
    // app may load under. A `/share/<code>` address gives way to the app's
    // own address, so a reload follows the live view; replacing it adds no
    // history entry.
    const url = parseSharePath(new URL(window.location.href).pathname)
      ? appRootUrl(window.location.href)
      : new URL(window.location.href);
    url.hash = params.toString();
    this._knownHash = url.hash.slice(1);
    // Keep the entry's state: another navigation owner may have stored its
    // place there, and a hash update is not a new place.
    history.replaceState(history.state, '', url.href);
  }

  /** Capture the live share hash without changing the current history entry. */
  snapshotHash() {
    return this._buildHashParams()?.toString() ?? null;
  }

  /** Build a deterministic snapshot without mutating history. */
  _buildHashParams() {
    if (this._destroyed) return null;
    const pose = this._camera.pose();
    if (!Number.isFinite(pose.lat) || !Number.isFinite(pose.lon)) return null;

    const params = new URLSearchParams();
    params.set('v', '2');
    params.set('lat', pose.lat.toFixed(4));
    params.set('lon', pose.lon.toFixed(4));
    params.set('alt', Math.round(pose.height).toString());
    params.set('heading', Math.round(toDegrees(pose.heading)).toString());
    params.set('pitch', Math.round(toDegrees(pose.pitch)).toString());
    params.set('roll', Math.round(toDegrees(pose.roll)).toString());

    params.set('dm', this._detectionMode);
    params.set('dd', Math.round(this._detectionDensity).toString());
    params.set('da', this._detectionAllocation.toLowerCase());
    params.set('kf', Math.round(this._detectionFadePct).toString());
    params.set('ko', Math.round(this._detectionOutsideOpacityPct).toString());

    params.set('map', this._mapStack);
    const layerState = this._layerStateProvider?.();
    if (layerState) encodeLayerStateParams(params, layerState);
    this._libraryParamsEncoder?.(params);
    this._encodePanelStateParam(params, this._panelStateProvider?.());

    // Creation-time metadata is intentionally absent here. `buildLink()`
    // stamps its own link without aging the live address.
    params.delete(SHARE_CREATED_AT_PARAM);
    return params;
  }

  /** Cancel owned work and release listeners without disturbing newer navigation. */
  destroy() {
    if (this._destroyed) return;
    const activeFlight = this._activeCameraFlight;
    if (
      activeFlight &&
      this._isNavigationCurrent(activeFlight.navigationToken)
    ) {
      this._cancelOwnedNavigation?.();
    }
    activeFlight?.settle?.('destroyed');
    this._restoreGeneration += 1;
    this._activeCameraFlight = null;
    this._destroyed = true;
    clearTimeout(this._debounceTimer);
    this._debounceTimer = null;
    for (const off of this._cameraOffs.splice(0)) off();
    this._unwatchNavigation?.();
    this._layerStateProvider = null;
    this._libraryParamsEncoder = null;
    this._libraryShareListener = null;
    this._panelStateProvider = null;

    this._onRestore = null;
  }
}

/** Decode a strict positive epoch-seconds copy timestamp for age classification. */
export function decodeShareCreatedAtMs(params, { nowMs = Date.now() } = {}) {
  const raw = params?.get?.(SHARE_CREATED_AT_PARAM);
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return null;
  const seconds = Number(raw);
  if (!Number.isSafeInteger(seconds)) return null;
  const timestampMs = seconds * 1000;
  if (!Number.isSafeInteger(timestampMs) || timestampMs > nowMs) return null;
  return timestampMs;
}

/** Decode the shareable collapsed and pinned state for known panels. */
export function decodePanelStateParams(params) {
  if (params.get('v') !== '2' || !params.has(SHARE_UI_STATE_PARAM)) return null;
  const raw = String(params.get(SHARE_UI_STATE_PARAM) || '').trim();
  if (!raw) return null;
  const stateById = new Map();
  for (const assignment of raw.split('_')) {
    if (!assignment) continue;
    const [token, field, value, ...extra] = assignment.split('.');
    if (extra.length) continue;
    const spec = SHARE_PANEL_STATE_BY_TOKEN.get(token);
    if (!spec || (field !== 'c' && field !== 'p')) continue;
    if (value !== '0' && value !== '1') continue;
    const bool = value === '1';
    const current = stateById.get(spec.id) || {
      id: spec.id,
      collapsed: null,
      pinned: null,
    };
    if (field === 'c') current.collapsed = bool;
    else if (field === 'p' && spec.pinnable) current.pinned = bool;
    stateById.set(spec.id, current);
  }
  const specs = Array.from(stateById.values()).filter(
    (entry) => typeof entry.collapsed === 'boolean',
  );
  return specs.length ? { specs } : null;
}

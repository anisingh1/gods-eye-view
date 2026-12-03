import { prefersCollapsed, readPanelState } from './rail/panelState.js';
import { usePanelChromeStore } from './stores/panelChrome.js';
import { applicationPinia } from './vueRuntime.js';
import { PanelPositionControls } from './panelPositionControls.js';
import { PanelLayoutController } from './panelLayoutController.js';
import { flushPanelContent } from './rail/panelContent.js';
import {
  bindPanelDisclosure,
  collapsePanelOnEscape,
} from './panelDisclosure.js';

const SHARE_PANEL_STATE_SPECS = Object.freeze([
  { id: 'data-panel' },
  { id: 'weather-panel' },
  { id: 'news-panel' },
  { id: 'recent-imagery-panel' },
  { id: 'street-level-panel' },
  { id: 'radio-panel' },
  { id: 'scene-panel' },
  { id: 'global-context-panel' },
  { id: 'pp-toggles' },
]);

/** Own panel disclosure, docking and persistence. */
export class PanelChrome {
  constructor({
    elements,
    operations,
    readShareLinks,
    readInitialShare,
    readSharedCollapsed = () => undefined,
    store = usePanelChromeStore(applicationPinia()),
  }) {
    Object.assign(this, elements, operations, {
      readShareLinks,
      readInitialShare,
      readSharedCollapsed,
    });
    this._disposed = false;
    // The collapse and rail buttons render each panel's state from the
    // store; their clicks take effect only once the chrome is initialized.
    this._chromeStore = store;
    this._chromeToken = store.connect({
      toggle: (panelId) => this._togglePanel(panelId),
      reveal: (panelId) => this._revealPanel?.(panelId),
    });
    this._panelPosition = new PanelPositionControls({
      presentPanel: (panel, patch) => this._presentPanel(panel, patch),
      shownPanel: (panel) => this._shownPanel(panel),
      showToast: (message) => this._showToast(message),
    });
    this._panelLayout = new PanelLayoutController({
      presentPanel: (panel, patch) => this._presentPanel(panel, patch),
      readDisplayScrollTop: () => this._ppToggles?.scrollTop || 0,
    });
  }
  get shareLinkManager() {
    return this.readShareLinks();
  }
  get _initialShareState() {
    return this.readInitialShare();
  }

  _initPanelChrome() {
    for (const control of this._panelDisclosureControls || [])
      control.destroy();
    this._panelDisclosureControls = [];
    this._disclosurePanelIds = new Set();
    const targets = new Set(
      [
        ...document.querySelectorAll(
          '.panel-collapse-btn[data-collapse-target]',
        ),
      ]
        .map((button) => button.dataset.collapseTarget)
        .filter(Boolean),
    );
    for (const targetId of targets) {
      const panel = document.getElementById(targetId);
      if (!panel) continue;
      this._disclosurePanelIds.add(targetId);
      this._panelDisclosureControls.push(
        bindPanelDisclosure({
          panel,
          onEscape: (event) => this._collapsePanelOnEscape(event, targetId),
        }),
      );
      this._restorePanelCollapsedState(targetId, {
        allowStored: !this._initialShareState,
      });
    }
    this._maybeNotifyLayoutReset();
  }

  _collapsePanelOnEscape(event, panelId) {
    // In a phone sheet, Escape closes the sheet (mobileShell.js), not a panel.
    if (globalThis.document?.body?.hasAttribute?.('data-mobile-sheet'))
      return false;
    return collapsePanelOnEscape(event, {
      panel: document.getElementById(panelId),
      onChange: (collapsed, options) =>
        this.setPanelCollapsed(panelId, collapsed, options),
      returnFocusTo: () => this._railFocusStand(panelId),
    });
  }

  /** A collapse button's click: flip its panel. */
  _togglePanel(panelId) {
    if (this._disposed || !this._disclosurePanelIds?.has(panelId)) return;
    const panel = document.getElementById(panelId);
    if (!panel) return;

    // Contact card): note which open ones hold the focus.
    const focused = document.activeElement;
    const holders = [...this._disclosurePanelIds]
      .map((id) => document.getElementById(id))
      .filter((el) => el?.contains(focused) && !this._shownPanel(el).collapsed);
    this.setPanelCollapsed(panelId, !this._shownPanel(panel).collapsed, {
      explicit: true,
    });
    const stand = holders
      .filter((el) => this._shownPanel(el).collapsed)
      .map((el) => this._railFocusStand(el.id))
      .find(Boolean);
    stand?.focus({ preventScroll: true });
  }

  /**
   * A desktop side panel hides entirely once collapsed; its rail item takes
   * the focus its own disclosure can no longer hold. Null while the panel or
   * the item is not shown.
   * @param {string} panelId Panel element id.
   */
  _railFocusStand(panelId) {
    const panel = document.getElementById(panelId);
    if (!panel?.getClientRects || panel.getClientRects().length > 0)
      return null;
    const item = document.querySelector?.(
      `.ui-rail [data-rail-item="${panelId}"]`,
    );
    return item &&
      !item.disabled &&
      item.getClientRects().length > 0 &&
      getComputedStyle(item).visibility === 'visible'
      ? item
      : null;
  }

  _maybeNotifyLayoutReset() {
    return this._panelPosition._maybeNotifyLayoutReset();
  }

  _restorePanelCollapsedState(panelId, options1) {
    return this._panelPosition._restorePanelCollapsedState(panelId, options1);
  }

  _savePanelCollapsedState(panelId, collapsed) {
    return this._panelPosition._savePanelCollapsedState(panelId, collapsed);
  }

  _scheduleRightPanelLayout(options0) {
    return this._panelLayout._scheduleRightPanelLayout(options0);
  }

  _scheduleLeftPanelLayout(options0) {
    return this._panelLayout._scheduleLeftPanelLayout(options0);
  }

  /**
   * Present a panel's state, merged over what it shows now, to the panel
   * chrome store; its root and buttons draw it from there.
   * @param {Element|string} panelOrId
   * @param {Partial<import('./stores/panelChrome.js').PanelState>} [patch]
   */
  _presentPanel(panelOrId, patch = {}) {
    const panelEl =
      typeof panelOrId === 'string'
        ? document.getElementById(panelOrId)
        : panelOrId;
    if (!panelEl?.id) return;
    const next = { ...this._shownPanel(panelEl), ...patch };
    this._chromeStore.publish(this._chromeToken, panelEl.id, next);
    // Content skipped while the panel was closed is painted now, before the
    // layout pass measures the panel or anything reads its rows.
    if (!next.collapsed) flushPanelContent(panelEl);
  }

  /**
   * A panel's state as PanelChrome presented it, or its markup's before the
   * first presentation.
   * @param {Element} panelEl
   * @returns {import('./stores/panelChrome.js').PanelState}
   */
  _shownPanel(panelEl) {
    return this._chromeStore.panels[panelEl.id] ?? readPanelState(panelEl);
  }

  _buildSharePanelState() {
    const specs = [];
    for (const spec of SHARE_PANEL_STATE_SPECS) {
      const panelEl = document.getElementById(spec.id);
      if (!panelEl) continue;
      // Responsive auto-collapse is presentation only; the recipient should
      // restore the user's explicit expanded preference at its own viewport.
      const shown = this._shownPanel(panelEl);
      const collapsed = prefersCollapsed(shown);
      // A panel the phone shell only borrowed for a sheet shares its own state.
      const entry = {
        id: spec.id,
        collapsed: this.readSharedCollapsed(spec.id) ?? collapsed,
      };
      specs.push(entry);
    }
    return specs.length ? { specs } : null;
  }

  _restorePanelState(panelState) {
    if (!panelState || !Array.isArray(panelState.specs)) return;
    const specsById = new Map(panelState.specs.map((spec) => [spec.id, spec]));
    for (const spec of SHARE_PANEL_STATE_SPECS) {
      const state = specsById.get(spec.id);
      if (!state || typeof state.collapsed !== 'boolean') continue;
      this.setPanelCollapsed(spec.id, state.collapsed, {
        restore: true,
        persist: false,
        syncShare: false,
      });
    }
    this.shareLinkManager?.onPanelStateChange?.();
  }

  setPanelCollapsed(
    panelId,
    collapsed,
    {
      explicit = false,
      restore = false,
      persist = true,
      syncShare = true,
    } = {},
  ) {
    const panelEl = document.getElementById(panelId);
    if (!panelEl) return;
    if (explicit && !restore)
      this.shareLinkManager?.claimRestoreLane?.('panel', panelId);
    const nextCollapsed = Boolean(collapsed);
    const wasAutoCollapsed = Boolean(this._shownPanel(panelEl).auto);
    // One panel is open per desktop side: opening a side panel, whether the
    // user asked or a feature revealed it (Street Level's viewer, a selected
    // radio station), owns the whole accordion, including peers that were
    // only presentation-collapsed during a saved-state restore.
    const sideStack = [this._leftPanelStack, this._rightPanelStack].find(
      (stack) => stack && panelEl.parentElement === stack,
    );
    if (
      !restore &&
      !nextCollapsed &&
      sideStack &&
      // Phone sheets show several rail panels at once.
      !document.body?.classList?.contains('mobile-shell')
    ) {
      for (const peer of sideStack.children) {
        if (
          peer !== panelEl &&
          peer.matches('[data-panel-id]') &&
          !peer.hidden
        ) {
          this.setPanelCollapsed(peer.id, true, {
            explicit,
            persist,
            syncShare: false,
          });
        }
      }
    }
    const leftOwnerPanel = this._leftPanelStack?.contains(panelEl)
      ? panelEl
      : null;
    const rightOwnerPanel =
      panelId === 'radio-panel'
        ? document.getElementById('global-context-panel')
        : this._rightPanelStack?.contains(panelEl)
          ? panelEl
          : null;
    const priorLeftOwner = this._panelLayout._leftStackPreferredPanelId;
    const priorRightOwner = this._panelLayout._rightStackPreferredPanelId;
    if (!restore && !nextCollapsed && leftOwnerPanel) {
      this._panelLayout._leftStackPreferredPanelId = leftOwnerPanel.id;
    } else if (
      explicit &&
      !restore &&
      nextCollapsed &&
      leftOwnerPanel?.id === this._panelLayout._leftStackPreferredPanelId
    ) {
      this._panelLayout._leftStackPreferredPanelId = null;
    }
    if (!restore && !nextCollapsed && rightOwnerPanel) {
      this._panelLayout._rightStackPreferredPanelId = rightOwnerPanel.id;
    } else if (
      explicit &&
      !restore &&
      nextCollapsed &&
      rightOwnerPanel?.id === this._panelLayout._rightStackPreferredPanelId
    ) {
      this._panelLayout._rightStackPreferredPanelId = null;
    }
    // Reveal Radio's owner before the no-op check: the nested section may
    // already be expanded while its Context parent is closed.
    const contextPanel = document.getElementById('global-context-panel');
    if (
      !nextCollapsed &&
      panelId === 'radio-panel' &&
      contextPanel &&
      this._shownPanel(contextPanel).collapsed
    ) {
      this.setPanelCollapsed('global-context-panel', false, {
        explicit,
        restore,
        persist,
        syncShare,
      });
    }
    if (
      this._shownPanel(panelEl).collapsed === nextCollapsed &&
      !wasAutoCollapsed
    ) {
      if (priorLeftOwner !== this._panelLayout._leftStackPreferredPanelId) {
        this._scheduleLeftPanelLayout({ reconsiderAutoCollapse: true });
      }
      if (priorRightOwner !== this._panelLayout._rightStackPreferredPanelId) {
        this._scheduleRightPanelLayout({ reconsiderAutoCollapse: true });
      }
      return;
    }
    this._presentPanel(panelEl, { collapsed: nextCollapsed, auto: null });
    if (persist !== false)
      this._savePanelCollapsedState(panelId, nextCollapsed);
    if (panelId === 'pp-toggles') {
      this._layoutRightPanels();
    }
    if (this._rightPanelStack?.contains(panelEl)) {
      this._scheduleRightPanelLayout({ reconsiderAutoCollapse: true });
    }
    this._scheduleLeftPanelLayout({
      reconsiderAutoCollapse: this._leftPanelStack?.contains(panelEl) === true,
    });
    if (syncShare) this.shareLinkManager?.onPanelStateChange?.();
  }

  _layoutRightPanels() {
    this._scheduleRightPanelLayout();
  }
  destroy() {
    if (this._disposed) return;
    this._disposed = true;
    this._chromeStore.detach(this._chromeToken);
    this._panelLayout.destroy();
    for (const control of this._panelDisclosureControls || [])
      control.destroy();
    this._panelDisclosureControls = [];
  }
}

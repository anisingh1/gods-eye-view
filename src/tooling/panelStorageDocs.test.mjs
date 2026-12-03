import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('the documented outcomes hold: default, stored open, stored shut, and a shared view', async () => {
  // The instructions promise two different outcomes; both are exercised here
  // against the code that decides them.
  const { PanelPositionControls } =
    await import('../ui/panelPositionControls.js');
  const { presentPanelLocally } = await import('../testSupport/panelState.mjs');
  const { readPanelState } = await import('../ui/rail/panelState.js');
  const html = await readFile(
    path.join(root, 'src/ui/views/panels/RadioPanel.vue'),
    'utf8',
  );
  assert.match(
    html,
    /<RailPanel id="radio-panel"[^>]*\bstart-collapsed\b/,
    'the Radio panel starts collapsed in the markup',
  );

  const saved = {
    document: globalThis.document,
    localStorage: globalThis.localStorage,
  };
  const classes = new Set(['panel-collapsible', 'collapsed']);
  const panel = {
    classList: {
      contains: (name) => classes.has(name),
      toggle: (name, active) =>
        active ? classes.add(name) : classes.delete(name),
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
    },
  };
  const store = new Map();
  globalThis.document = { getElementById: () => panel };
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    const controls = new PanelPositionControls({
      presentPanel: presentPanelLocally,
      shownPanel: readPanelState,
      layoutRightPanels: () => {},
      scheduleLayout: () => {},
      showToast: () => {},
    });

    // Nothing stored: the markup default wins, and the panel is collapsed. So
    // deleting the key is a reset, not a way to open the panel.
    controls._restorePanelCollapsedState('radio-panel');
    assert.equal(classes.has('collapsed'), true);

    // The value the documents tell a reader to set.
    store.set('godsEyeView.v6.panelCollapsed.radio-panel', '0');
    controls._restorePanelCollapsedState('radio-panel');
    assert.equal(classes.has('collapsed'), false);

    // ...and the opposite value keeps it shut, so '0' is doing the work.
    store.set('godsEyeView.v6.panelCollapsed.radio-panel', '1');
    controls._restorePanelCollapsedState('radio-panel');
    assert.equal(classes.has('collapsed'), true);

    // A view opened from a share link is laid out from the link: the shell
    // restores with allowStored false, and the stored value is not consulted.
    // This is why the console workaround is documented for ordinary loads only.
    store.set('godsEyeView.v6.panelCollapsed.radio-panel', '0');
    controls._restorePanelCollapsedState('radio-panel', { allowStored: false });
    assert.equal(
      classes.has('collapsed'),
      true,
      'a shared view must ignore the stored open state',
    );
  } finally {
    globalThis.document = saved.document;
    globalThis.localStorage = saved.localStorage;
  }
});

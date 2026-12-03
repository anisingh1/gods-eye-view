import './testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ContextView from './ui/views/ContextView.vue';
import { useContextStore } from './ui/stores/context.js';

test('Context installation search remains keyboard focusable while busy', () => {
  const pinia = createPinia();
  useContextStore(pinia).publish({ installationsBusy: true });
  document.body.replaceChildren();
  const app = createApp(ContextView).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  try {
    const search = document.getElementById('installations-search-btn');
    assert.ok(search);
    assert.equal(search.disabled, false);
    assert.equal(search.getAttribute('aria-busy'), 'true');
    assert.equal(search.getAttribute('aria-disabled'), 'true');
    search.focus();
    assert.equal(document.activeElement, search);
    const header = document.querySelector(
      '#global-context-panel .panel-header',
    );
    assert.ok(header.querySelector('.panel-title'));
    assert.ok(header.querySelector('.context-dock-btn'));
    assert.ok(header.querySelector('.panel-collapse-btn'));
  } finally {
    app.unmount();
  }
});

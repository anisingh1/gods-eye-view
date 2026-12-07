import './testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ContextView from './ui/views/ContextView.vue';

test('Context retains keyboard-accessible header controls without installation search', () => {
  const pinia = createPinia();
  document.body.replaceChildren();
  const app = createApp(ContextView).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  try {
    const search = document.getElementById('installations-search-btn');
    assert.equal(search, null);
    const header = document.querySelector(
      '#global-context-panel .panel-header',
    );
    assert.ok(header.querySelector('.panel-title'));
    assert.ok(header.querySelector('.context-dock-btn'));
    assert.ok(header.querySelector('.panel-collapse-btn'));
    const collapse = header.querySelector('.panel-collapse-btn');
    collapse.focus();
    assert.equal(document.activeElement, collapse);
  } finally {
    app.unmount();
  }
});

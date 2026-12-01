import { renderApplicationHtml } from './testSupport/applicationHtml.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = await renderApplicationHtml(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
const parameters = readFileSync(new URL('./ui/styleParameters.js', import.meta.url), 'utf8');

test('Visual settings omit all HUD and Sonar controls while retaining other overlays', () => {
  for (const id of ['hud-toggle', 'hud-layout-select', 'hud-style-select', 'cyber-sonar-toggle', 'cyber-sonar-rings', 'cyber-sonar-range', 'cyber-sonar-intensity', 'cyber-sonar-opacity', 'cyber-sonar-sector'])
    assert.ok(!html.includes(`id="${id}"`), id);
  for (const id of ['detection-toggle'])
    assert.ok(html.includes(`id="${id}"`), id);
});

// Focused markup guards; actual computed names are checked in Chromium.
// Native labels and hidden inputs must not be treated as missing aria-labels.
test('fixed visual settings and Clean UI have no controls', () => {
  for (const id of ['scope-toggle', 'scope-feather-slider', 'scope-opacity-slider',
    'clean-view-toggle', 'clean-view-exit', 'celestial-toggle', 'sky-group',
    'bloom-toggle', 'bloom-intensity-slider', 'sharpen-toggle', 'sharpen-intensity-slider'])
    assert.ok(!html.includes(`id="${id}"`), id);
});

test('the first-run checkbox keeps its native visible label', () => {
  // The span may carry a data-i18n extraction attribute; the native wrapping
  // label contract is what this guards.
  // UiCheckbox leaves Vue's placeholder comment where its unused slot would be.
  assert.match(html, /<label\b[^>]*class="ui-checkbox first-run-suppress"[^>]*>(?:\s*<!--v-if-->)?\s*<input type="checkbox" class="ui-checkbox__input" data-first-run-suppress\s*\/?>\s*<span\b[^>]*>Don't show this again<\/span>(?:\s*<!--v-if-->)?\s*<\/label>/);
});

test('generated style sliders use the visible parameter label as their name', () => {
  assert.match(parameters, /label:\s*t\(metadata\.label\),/);
  assert.match(parameters, /h\('span', \{ class: 'param-label' \}, row\.label\)/);
  assert.match(parameters, /'aria-label': row\.label,/);
});

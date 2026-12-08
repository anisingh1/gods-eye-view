import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GEV_REALTIME_TOOLS } from '../server/providers/openai/tools.js';
import { readRealtimeSource } from './testSupport/readRealtimeSource.mjs';
import { readShellSource } from './testSupport/readShellSource.mjs';
import { renderApplicationHtml } from './testSupport/applicationHtml.mjs';
import { readStylesheet } from './testSupport/readStylesheet.mjs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const html = await renderApplicationHtml(read('../index.html'));
const ui = readShellSource();
const css = readStylesheet(new URL('../style.css', import.meta.url));
const bindings = read('./ui/radioBindings.js');
const presentation = read('./ui/radioPresentation.js');

test('the retained FM volume component uses the shared quantitative slider', () => {
  assert.match(
    read('./ui/views/panels/LocalSdrPanel.vue'),
    /<UiSlider id="sdr-volume" hold min="0" max="100"/,
  );
  assert.match(
    css,
    /\.gev-quantitative-slider\s*\{[\s\S]*?min-width: 0;[\s\S]*?height: 18px;/,
  );
  assert.match(
    css,
    /\.gev-quantitative-slider:focus-visible\s*\{[\s\S]*?outline: 1px solid/,
  );
  assert.match(
    css,
    /\.gev-quantitative-slider:disabled\s*\{[\s\S]*?opacity: 0\.42;[\s\S]*?cursor: not-allowed;/,
  );
});

test('Radio is a compact independent corner readout with one playback control', () => {
  const corner = html.indexOf('id="corner-readouts"');
  const radio = html.indexOf('id="radio-panel"');
  assert.ok(corner >= 0 && radio > corner);
  assert.match(html, /id="radio-panel"[^>]*data-panel-id="radio-panel"/);
  assert.match(html, /id="radio-play-btn"/);
  assert.doesNotMatch(
    html,
    /id="radio-(?:enable-btn|tuner|filter|prev-btn|next-btn|stop-btn|volume)"/,
  );
  assert.match(html, /Audio connects directly to the broadcaster/);
  assert.doesNotMatch(html, /cockpit-radio-|sdr-mode-|sdr-location-/);
  assert.match(
    presentation,
    /classList\.toggle\('radio-broadcasting', state\.audioState === 'playing'\)/,
  );
});

test('collapsing a panel does not stop Radio and retained voice playback stays explicit', () => {
  assert.match(
    ui,
    /this\._presentPanel\(panelEl, \{ collapsed: nextCollapsed, auto: null \}\)/,
  );
  assert.doesNotMatch(
    presentation,
    /setPanelCollapsed\('radio-panel', true\).*stopPlayback/s,
  );
  assert.doesNotMatch(
    bindings,
    /playSelectedRadio|togglePlayback\(\).*radio-enable/i,
  );
  const visibility = GEV_REALTIME_TOOLS.find(
    (tool) => tool.name === 'set_layer_visibility',
  );
  assert.ok(visibility.parameters.properties.layerId.enum.includes('radio'));
  const radio = GEV_REALTIME_TOOLS.find(
    (tool) => tool.name === 'control_radio',
  );
  assert.deepEqual(radio.parameters.properties.action.enum, [
    'enable',
    'disable',
    'play',
    'resume',
    'pause',
    'stop',
    'next',
    'previous',
    'volume',
    'select',
    'status',
  ]);
});

test('explicit directory playback hands the speaker from voice to Radio', () => {
  assert.match(bindings, /togglePlayback\(\{ origin: 'user' \}\)/);
  assert.match(bindings, /cycleStation\(direction, \{[\s\S]*?origin: 'user'/);
  assert.match(
    bindings,
    /commitTuningStation\(station\.id, \{ origin: 'user' \}\)/,
  );
  assert.match(bindings, /this\.radio\.cancelTuning\(\)/);
  assert.match(
    readRealtimeSource(),
    /event\.origin === 'user' &&\s*event\.action === 'play' &&\s*this\.isActive\(\)[\s\S]*?this\.stop\(\{ preserveRadioPlayback: true \}\)/,
  );
});

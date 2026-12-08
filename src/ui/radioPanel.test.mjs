import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { useRadioStore } from './stores/radio.js';
import { usePanelChromeStore } from './stores/panelChrome.js';
import { renderRadioState } from './radioPresentation.js';
import ProviderSettingsView from './views/ProviderSettingsView.vue';
import { useMapLegendsStore } from './stores/mapLegends.js';

function fixture(t) {
  document.body.replaceChildren();
  const pinia = createPinia();
  const app = createApp(ProviderSettingsView).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  t.after(() => app.unmount());
  const store = useRadioStore(pinia);
  const chrome = usePanelChromeStore(pinia);
  const token = chrome.connect({});
  let lifecycle = null;
  const owner = {
    store,
    _radioPanel: document.getElementById('radio-panel'),
    actions: {
      getLifecycle: () => lifecycle,
      preservePanelStateDuringClear: () => false,
      setPanelCollapsed: (id, collapsed) =>
        chrome.publish(token, id, { collapsed }),
      scheduleLayout() {},
    },
  };
  const render = async (state = {}) => {
    renderRadioState.call(owner, {
      enabled: true,
      filteredCount: 3,
      stationCount: 3,
      volume: 0.8,
      audioState: 'stopped',
      ...state,
    });
    await nextTick();
  };
  return {
    store,
    render,
    setLifecycle: (next) => (lifecycle = next),
    legends: useMapLegendsStore(pinia),
    $: (id) => document.getElementById(id),
  };
}

const station = {
  id: 'kjaz',
  name: 'KJAZ',
  state: 'Texas',
  countryCode: 'US',
  codec: 'MP3',
  bitrate: 128,
  tags: ['jazz', 'blues'],
  homepage: 'https://example.org/',
};

test('the compact player shares the legend stack, not Context, and hides while Radio is off', async (t) => {
  const { $, render, legends } = fixture(t);
  const panel = $('radio-panel');
  assert.equal(panel.hidden, true);
  assert.equal(panel.parentElement.id, 'corner-readouts');
  legends.publish([{ id: 'example', title: 'Color index', stops: [] }]);
  await render();
  assert.equal(panel.hidden, true, 'enabled without a station stays hidden');
  await render({ selected: station });
  assert.equal(panel.hidden, false);
  assert.equal(panel.classList.contains('collapsed'), false);
  assert.equal(panel.nextElementSibling.id, 'map-legends');
  assert.equal(panel.querySelectorAll('button').length, 1);
  for (const id of [
    'radio-filter',
    'radio-tuner',
    'radio-volume',
    'sdr-connect-btn',
  ])
    assert.equal($(id), null);
  await render({ selected: null });
  assert.equal(panel.hidden, true, 'clearing the selection hides the card');
  await render({ selected: station });
  assert.equal(panel.hidden, false);
  await render({ enabled: false });
  assert.equal(panel.hidden, true);
});

test('the player shows station details, homepage and playback state with Play/Pause on the right', async (t) => {
  const { $, render, store } = fixture(t);
  const calls = [];
  store.connect({ toggleRadioPlayback: () => calls.push('toggle') });
  await render({ selected: station, audioState: 'playing' });
  assert.equal($('radio-station-name').textContent, 'KJAZ');
  assert.equal(
    $('radio-station-meta').textContent,
    'Texas · US  /  MP3 · 128 kbps',
  );
  assert.equal($('radio-station-tags').textContent, 'TAGS · jazz · blues');
  assert.equal($('radio-station-homepage').href, 'https://example.org/');
  const play = $('radio-play-btn');
  assert.equal($('radio-station-card').nextElementSibling, play);
  assert.ok(play.querySelector('svg rect'));
  assert.equal(play.querySelector('svg').getAttribute('width'), '48');
  assert.equal(play.querySelector('svg').getAttribute('height'), '48');
  assert.equal(play.getAttribute('aria-label'), 'Pause selected radio station');
  assert.equal(play.getAttribute('aria-pressed'), 'true');
  play.click();
  assert.deepEqual(calls, ['toggle']);
  await render({ selected: station, audioState: 'paused' });
  assert.ok(play.querySelector('svg path'));
  assert.equal(play.querySelector('svg rect'), null);
  assert.equal(
    play.getAttribute('aria-label'),
    'Resume selected radio station',
  );
  assert.equal(play.getAttribute('aria-pressed'), 'false');
  await render({
    selected: station,
    audioState: 'error',
    audioError: 'Broadcaster stream unavailable',
  });
  assert.equal($('radio-playback-state').classList.contains('error'), true);
  assert.match(
    $('radio-playback-state').textContent,
    /Broadcaster stream unavailable/,
  );
});

test('playback requires a selection, works outside a directory filter, and disables during lifecycle transitions', async (t) => {
  const { $, render, setLifecycle } = fixture(t);
  await render();
  assert.equal($('radio-play-btn').disabled, true);
  await render({ selected: station, filteredCount: 0, selectedIndex: -1 });
  assert.equal($('radio-play-btn').disabled, false);
  setLifecycle({ enabled: true, lifecycleState: 'disabling' });
  await render({ selected: station });
  assert.equal($('radio-play-btn').disabled, true);
  assert.equal($('radio-playback-state').textContent, 'Radio is disabling…');
});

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
  id: '00000000-0000-4000-8000-000000000001',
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
  assert.equal(panel.querySelectorAll('button').length, 4);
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

test('the player shows station details with a lower Previous, Play/Stop, Next row', async (t) => {
  const { $, render, store } = fixture(t);
  const calls = [];
  store.connect({
    toggleRadioPlayback: () => calls.push('toggle'),
    stepRadioStation: (direction) => calls.push(direction),
  });
  await render({ selected: station, audioState: 'playing' });
  assert.equal($('radio-station-name').textContent, 'KJAZ');
  assert.equal(
    $('radio-station-meta').textContent,
    'Texas · US  /  MP3 · 128 kbps',
  );
  assert.equal($('radio-station-tags').textContent, 'TAGS · jazz · blues');
  assert.equal($('radio-station-homepage').href, 'https://example.org/');
  const play = $('radio-play-btn');
  assert.equal(
    $('radio-station-card').nextElementSibling,
    $('radio-favorite-btn'),
  );
  assert.deepEqual(
    [...document.querySelector('.radio-player-transport').children].map(
      (button) => button.id,
    ),
    ['radio-prev-btn', 'radio-play-btn', 'radio-next-btn'],
  );
  assert.ok(play.querySelector('svg rect'));
  assert.equal(play.querySelector('svg').getAttribute('width'), '48');
  assert.equal(play.querySelector('svg').getAttribute('height'), '48');
  assert.equal(play.getAttribute('aria-label'), 'Pause selected radio station');
  assert.equal(play.getAttribute('aria-pressed'), 'true');
  play.click();
  $('radio-prev-btn').click();
  $('radio-next-btn').click();
  assert.deepEqual(calls, ['toggle', -1, 1]);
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

test('favorites show an empty state and saved stations, mark the heart and select within the favorites order', async (t) => {
  const { $, render, store } = fixture(t);
  store.favoritesOpen = true;
  await render();
  assert.equal($('radio-panel').hidden, false);
  assert.match($('radio-panel').textContent, /No favorite stations yet/);
  store.favorites = [{ id: station.id, name: station.name }];
  store.publishCatalog([station]);
  await render({ selected: station });
  assert.equal($('radio-favorite-btn').getAttribute('aria-pressed'), 'true');
  const calls = [];
  store.connect({
    selectRadioStation: (...args) => {
      calls.push(args);
      return true;
    },
  });
  document.querySelector('.radio-station-choices li button').click();
  await nextTick();
  assert.deepEqual(calls, [[station.id, [station.id], 'favorites']]);
  assert.equal(store.favoritesOpen, false);
  store.favoritesOpen = true;
  store.publishCatalog([]);
  await nextTick();
  assert.equal(
    document.querySelector('.radio-station-choices li button').disabled,
    true,
  );
  assert.match(
    $('radio-panel').textContent,
    /Unavailable in the current catalog/,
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

test('a map cluster reveals a selectable station list without an empty player, then returns to the player', async (t) => {
  const { $, render, store } = fixture(t);
  const stations = [
    station,
    { ...station, id: 'other', name: 'Other station' },
  ];
  const calls = [];
  store.connect({
    selectRadioStation: (id) => {
      calls.push(id);
      void render({
        selected: stations.find((s) => s.id === id),
        stationChoices: [],
      });
      return true;
    },
    clearRadioStationChoices: () => {
      void render({ stationChoices: [] });
    },
  });
  await render();
  assert.equal($('radio-panel').hidden, true);
  await render({ stationChoices: stations });
  assert.equal($('radio-panel').hidden, false);
  assert.equal($('radio-panel').classList.contains('collapsed'), false);
  assert.equal(
    document.querySelector('.radio-player-row').style.display,
    'none',
  );
  const choices = [
    ...document.querySelectorAll('.radio-station-choices li button'),
  ];
  assert.equal(choices.length, 2);
  assert.match(choices[1].textContent, /Other station/);
  choices[1].click();
  await nextTick();
  await nextTick();
  assert.deepEqual(calls, ['other']);
  assert.equal(document.querySelector('.radio-station-choices'), null);
  assert.equal($('radio-station-name').textContent, 'Other station');
  assert.equal(document.activeElement, $('radio-play-btn'));
  await render({ stationChoices: stations });
  document.querySelector('.radio-station-choices-header button').click();
  await nextTick();
  assert.equal(
    $('radio-panel').hidden,
    true,
    'dismiss without selection hides the panel',
  );
});

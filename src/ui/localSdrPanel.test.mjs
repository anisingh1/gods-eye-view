// The retained RTL-SDR component renders its receiver independently of Radio.
import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { useRadioStore } from './stores/radio.js';
import LocalSdrPanel from './views/panels/LocalSdrPanel.vue';
import { LocalSdrControls } from './localSdrControls.js';
// Core's classes on an element, without the kit's `ui-` classes.
const coreClasses = (el) =>
  [...el.classList].filter((name) => !name.startsWith('ui-')).join(' ');

function fixture(t) {
  document.body.replaceChildren();
  const host = document.body.appendChild(document.createElement('div'));
  const pinia = createPinia();
  host.id = 'radio-panel';
  host.classList.add('collapsed');
  const app = createApp(LocalSdrPanel).use(pinia);
  app.mount(host);
  t.after(() => app.unmount());
  const $ = (id) => document.getElementById(id);
  const owner = {
    destroyed: false,
    store: useRadioStore(pinia),
  };
  return { $, owner };
}

function sdrReceiver() {
  const listeners = new Set();
  let state = {
    webUsbSupported: true,
    connected: false,
    status: 'idle',
    message: 'Connect an RTL-SDR to begin.',
    frequencyHz: 98_500_000,
    volume: 0.8,
    gain: 'auto',
    audioState: 'idle',
  };
  return {
    volumes: [],
    calls: [],
    connect() {
      this.calls.push('connect');
    },
    stop() {
      this.calls.push('stop');
    },
    tuneFm(hz) {
      this.calls.push(['tune', hz]);
    },
    seekFm(direction) {
      this.calls.push(['seek', direction]);
    },
    cancelSeek() {
      this.calls.push('cancel');
    },
    changeDevice() {
      this.calls.push('device');
    },
    setGain(gain) {
      this.calls.push(['gain', gain]);
    },
    destroy() {
      this.calls.push('destroy');
    },
    get listenerCount() {
      return listeners.size;
    },
    getState: () => ({ ...state }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener({ ...state });
    },
    setVolume(value) {
      this.volumes.push(value);
      this.emit({ volume: value });
    },
  };
}

test('the RTL-SDR card renders what LocalSdrControls presents', async (t) => {
  const { $, owner } = fixture(t);
  const receiver = sdrReceiver();
  const controls = new LocalSdrControls({
    document,
    receiver,
    store: owner.store,
  });
  t.after(() => controls.destroy());
  const frame = () => new Promise((resolve) => setTimeout(resolve, 40));
  await nextTick();
  assert.equal($('sdr-connection-state').classList.contains('active'), false);
  assert.equal($('sdr-connect-btn').textContent, 'CONNECT');
  assert.equal($('sdr-connect-btn').disabled, false);
  for (const id of [
    'sdr-mode-fm-btn',
    'sdr-mode-adsb-btn',
    'sdr-adsb-stats',
    'sdr-stat-heard',
    'sdr-stat-positioned',
    'sdr-feed-status',
    'sdr-location-btn',
  ])
    assert.equal($(id), null, id);
  assert.equal($('sdr-frequency-input').value, '98.5');

  receiver.emit({
    connected: true,
    status: 'streaming',
    gain: 20.7,
  });
  await frame();
  const panel = $('radio-panel');
  assert.equal(
    panel.querySelector('.local-sdr-card').classList.contains('sdr-connected'),
    true,
  );
  assert.equal(
    panel.classList.contains('collapsed'),
    true,
    'chrome keeps its class',
  );
  assert.equal($('sdr-connection-state').className, 'active');
  assert.equal($('sdr-connect-btn').textContent, 'DISCONNECT');
  assert.equal(coreClasses($('sdr-connect-btn')), 'panel-layer-toggle active');
  assert.equal($('sdr-gain-select').value, '20.7');
  assert.equal($('sdr-frequency-input').disabled, false);

  // A focused field keeps the value the person is setting (FM volume).
  receiver.emit({});
  await frame();
  const volume = $('sdr-volume');
  assert.equal(volume.disabled, false);
  volume.focus();
  volume.value = '35';
  volume.dispatchEvent(new Event('input'));
  await nextTick();
  assert.deepEqual(receiver.volumes, [0.35]);
  assert.equal($('sdr-volume-value').textContent, '35%');
  receiver.emit({ volume: 0.6 });
  await frame();
  assert.equal(volume.value, '35');
  volume.blur();
  receiver.emit({ volume: 0.6, connected: false, status: 'idle' });
  await frame();
  assert.equal(volume.value, '60');
  assert.equal($('sdr-volume-value').textContent, '60%');
  assert.equal(
    panel.querySelector('.local-sdr-card').classList.contains('sdr-connected'),
    false,
  );
});

test('focused RTL-SDR fields keep what the person typed or picked', async (t) => {
  const { $, owner } = fixture(t);
  const receiver = sdrReceiver();
  const controls = new LocalSdrControls({
    document,
    receiver,
    store: owner.store,
  });
  t.after(() => controls.destroy());
  const frame = () => new Promise((resolve) => setTimeout(resolve, 40));
  receiver.emit({ connected: true, status: 'streaming' });
  await frame();
  const frequency = $('sdr-frequency-input');
  frequency.focus();
  frequency.value = '101.1';
  receiver.emit({ frequencyHz: 98_700_000 });
  await frame();
  assert.equal(frequency.value, '101.1', 'typing is not undone');
  frequency.blur();
  receiver.emit({ frequencyHz: 98_700_000 });
  await frame();
  assert.equal(frequency.value, '98.7');

  const gain = $('sdr-gain-select');
  gain.focus();
  gain.value = '20.7';
  receiver.emit({ gain: 'auto' });
  await frame();
  assert.equal(gain.value, '20.7', 'the pick stands while focused');

  frequency.value = '101.1';
  frequency.form.dispatchEvent(new Event('submit', { cancelable: true }));
  $('sdr-device-btn').click();
  $('sdr-seek-up-btn').click();
  await nextTick();
  assert.deepEqual(receiver.calls, [
    'cancel',
    ['tune', 101_100_000],
    'device',
    ['seek', 1],
  ]);
  assert.equal(receiver.listenerCount, 1);
  await controls.destroy();
  assert.equal(receiver.listenerCount, 0);
  assert.deepEqual(receiver.calls.slice(-2), ['cancel', 'destroy']);
  await nextTick();
  assert.equal($('sdr-frequency-input'), null);
});

test('FM-only receiver availability keeps WebUSB security guidance and disables unsupported actions', async (t) => {
  const { $, owner } = fixture(t);
  const receiver = sdrReceiver();
  receiver.emit({ webUsbSupported: false, status: 'unsupported' });
  const controls = new LocalSdrControls({ receiver, store: owner.store });
  t.after(() => controls.destroy());
  await nextTick();
  assert.equal($('sdr-connect-btn').disabled, true);
  assert.equal($('sdr-device-btn').disabled, true);
  assert.equal($('sdr-frequency-input').disabled, true);
  assert.match(
    document.querySelector('.local-sdr-card').textContent,
    /WebUSB requires desktop Chrome or Edge on localhost\/HTTPS/,
  );
  $('sdr-connect-btn').click();
  assert.deepEqual(receiver.calls, []);
});

test('FM tuning rejects out-of-band input and surfaces receiver errors without losing cleanup', async (t) => {
  const { $, owner } = fixture(t);
  const receiver = sdrReceiver();
  const controls = new LocalSdrControls({ receiver, store: owner.store });
  t.after(() => controls.destroy());
  for (const value of ['not-a-frequency', 0, 87.4, 108.1]) {
    assert.equal(await owner.store.act('tuneSdrFm', value), false);
  }
  await nextTick();
  assert.deepEqual(receiver.calls, []);
  assert.match($('sdr-status').textContent, /87.5-108/);
  const warnings = t.mock.method(console, 'warn', () => {});
  receiver.connect = async () => {
    throw new Error('USB receiver is busy');
  };
  assert.equal(await owner.store.act('toggleSdrConnection'), false);
  await nextTick();
  assert.match($('sdr-status').textContent, /USB receiver is busy/);
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal($('sdr-status').classList.contains('error'), true);

  receiver.emit({ connected: true, status: 'streaming', seeking: true });
  await nextTick();
  $('sdr-cancel-seek-btn').click();
  $('sdr-gain-select').value = '20.7';
  $('sdr-gain-select').dispatchEvent(new Event('change'));
  $('sdr-connect-btn').click();
  await nextTick();
  assert.deepEqual(receiver.calls, ['cancel', ['gain', 20.7], 'stop']);
  await controls.destroy();
  await controls.destroy();
  assert.equal(receiver.listenerCount, 0);
  assert.equal(receiver.calls.filter((call) => call === 'destroy').length, 1);
});

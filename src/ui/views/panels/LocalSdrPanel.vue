<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useRadioStore } from '../../stores/radio.js';
import UiButton from '../../kit/UiButton.vue';
import UiSlider from '../../kit/UiSlider.js';
import UiSelect from '../../kit/UiSelect.js';
import { R820T_GAIN_STEPS_DB as gains } from '../../../sdr/gain.js';
const store = useRadioStore();
const { sdr } = storeToRefs(store);
const { act } = store;
// Receiver updates must not overwrite an in-progress frequency or gain edit.
const vSyncField = {
  mounted(el, binding) { el.value = binding.value; },
  updated(el, binding) {
    if (el !== el.ownerDocument.activeElement) el.value = binding.value;
  },
};
</script>

<template>
  <section v-if="sdr" class="local-sdr-card sdr-radio-card" :class="{ 'sdr-connected': sdr.connected }" :aria-label="t('RTL-SDR')">
    <div class="sdr-radio-heading"><strong>{{ t('RTL-SDR') }}<span translate="no"> · FM</span></strong>
    <span id="sdr-connection-state" :class="sdr.connected ? 'active' : undefined">{{ sdr.deviceLabel || sdr.status }}</span>
    </div>
    <div class="radio-transport sdr-radio-actions">
      <UiButton id="sdr-connect-btn" class="panel-layer-toggle" :class="{ active: sdr.connected }" :disabled="sdr.unsupported || sdr.busy" @click="act('toggleSdrConnection')">{{ sdr.connected ? t('DISCONNECT') : t('CONNECT') }}</UiButton>
      <UiButton id="sdr-device-btn" :disabled="sdr.unsupported || sdr.busy" @click="act('changeSdrDevice')">{{ t('CHANGE DEVICE') }}</UiButton>
    </div>
    <form class="radio-transport sdr-frequency-row" @submit.prevent="act('tuneSdrFm', $event.target.elements.frequency.value)">
      <label for="sdr-frequency-input">{{ t('FM MHZ') }}</label>
      <input id="sdr-frequency-input" name="frequency" type="number" min="87.5" max="108" step="0.1" class="gev-field" :disabled="sdr.unsupported || sdr.busy" v-sync-field="Number(sdr.frequencyHz / 1e6).toFixed(1)" />
      <UiButton id="sdr-tune-btn" type="submit" :disabled="sdr.unsupported || sdr.busy">{{ t('TUNE') }}</UiButton>
    </form>
    <div class="radio-transport sdr-seek-row">
      <UiButton id="sdr-seek-down-btn" :disabled="!sdr.connected || sdr.seeking" @click="act('seekSdrFm', -1)">{{ t('PREV') }}</UiButton>
      <UiButton id="sdr-seek-up-btn" :disabled="!sdr.connected || sdr.seeking" @click="act('seekSdrFm', 1)">{{ t('NEXT') }}</UiButton>
      <UiButton v-if="sdr.seeking" id="sdr-cancel-seek-btn" @click="act('cancelSdrSeek')">{{ t('CANCEL') }}</UiButton>
    </div>
    <div class="sdr-gain-row"><label for="sdr-gain-select">{{ t('GAIN') }}</label>
    <UiSelect id="sdr-gain-select" class="gev-field" hold :model-value="String(sdr.gain)" :disabled="sdr.unsupported || sdr.busy" @update:model-value="act('setSdrGain', $event === 'auto' ? 'auto' : Number($event))">
      <option value="auto">{{ t('AUTO') }}</option><option v-for="gain in gains" :key="gain" :value="String(gain)" translate="no">{{ gain }} dB</option>
    </UiSelect>
    </div>
    <label class="radio-volume-row" for="sdr-volume">
      <span>{{ t('VOLUME') }}</span>
      <UiSlider id="sdr-volume" hold min="0" max="100" :disabled="!sdr.connected" :model-value="Math.round(sdr.volume * 100)" @update:model-value="act('setSdrVolume', $event)" />
      <output id="sdr-volume-value" for="sdr-volume">{{ Math.round(sdr.volume * 100) }}%</output>
    </label>
    <div id="sdr-status" class="radio-playback-state" role="status" :class="{ error: sdr.error }">{{ sdr.message }} {{ sdr.seekMessage }}</div>
    <p v-if="sdr.unsupported" class="radio-privacy">{{ t('WebUSB requires desktop Chrome or Edge on localhost/HTTPS') }}</p>
    <div v-if="sdr.connected" class="sdr-fm-metrics" translate="no">{{ sdr.audioState }} · {{ Math.round(sdr.samplesPerSecond || 0).toLocaleString() }} IQ/s<span v-if="Number.isFinite(sdr.snr)"> · {{ sdr.snr.toFixed(1) }} dB SNR</span></div>
  </section>
</template>

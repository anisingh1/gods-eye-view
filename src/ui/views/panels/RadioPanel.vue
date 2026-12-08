<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useRadioStore } from '../../stores/radio.js';
import { vPanelState } from '../../rail/panelState.js';
import UiButton from '../../kit/UiButton.vue';

const store = useRadioStore();
const { view: radio } = storeToRefs(store);
</script>

<template>
  <section
    id="radio-panel"
    v-panel-state="'radio-panel'"
    class="map-legend radio-player collapsed"
    data-panel-id="radio-panel"
    :hidden="!radio?.enabled || !radio.hasSelection"
    :aria-label="t('RADIO')"
  >
    <div class="radio-player-row">
      <div id="radio-station-card" class="radio-station-card" aria-live="polite">
        <strong id="radio-station-name">{{ radio?.station.name ?? t('NO STATION SELECTED') }}</strong>
        <span id="radio-station-meta">{{ radio?.station.meta ?? '' }}</span>
        <span v-if="radio?.station.tags" id="radio-station-tags">{{ radio.station.tags }}</span>
        <a v-if="radio?.station.homepage" id="radio-station-homepage" :href="radio.station.homepage" target="_blank" rel="noopener noreferrer">{{ t('STATION SITE') }}</a>
      </div>
      <UiButton
        id="radio-play-btn"
        :class="{ active: radio?.transport.play.active }"
        :aria-label="radio?.transport.play.label ?? t('Play selected station')"
        :pressed="radio?.transport.play.active ?? false"
        :disabled="!radio || radio.transport.play.disabled"
        :title="t('Audio connects directly to the broadcaster when you press play, choose a station on the globe or ask voice to play. Your IP is visible to that broadcaster.')"
        @click="store.act('toggleRadioPlayback')"
      ><svg width="48" height="48" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
        <rect v-if="radio?.transport.play.active" x="5" y="5" width="14" height="14" rx="2" />
        <path v-else d="M8 5L20 12L8 19Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
      </svg></UiButton>
    </div>
    <div id="radio-playback-state" class="radio-playback-state" :class="{ error: radio?.playback.error }" role="status">{{ radio?.playback.text ?? '' }}</div>
  </section>
</template>

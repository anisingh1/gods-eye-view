<script setup>
import { storeToRefs } from 'pinia';
import { computed, nextTick, ref } from 'vue';
import { t } from '../../../i18n/index.js';
import { useRadioStore } from '../../stores/radio.js';
import { vPanelState } from '../../rail/panelState.js';
import UiButton from '../../kit/UiButton.vue';
import UiCloseButton from '../../kit/UiCloseButton.vue';
import { presentRadioStationChoice } from '../../radioPresentation.js';

const store = useRadioStore();
const { view: radio, favorites, favoritesOpen, favoritesError, catalog } = storeToRefs(store);
const panel = ref(null);
const favoriteChoices = computed(() => {
  const byId = new Map(catalog.value.map((station) => [station.id, station]));
  return favorites.value.map((saved) => {
    const station = byId.get(saved.id);
    return station
      ? { ...presentRadioStationChoice(station), available: true }
      : { ...saved, meta: t('Unavailable in the current catalog'), available: false };
  });
});
const choices = computed(() => favoritesOpen.value
  ? favoriteChoices.value : radio.value?.stationChoices || []);
const showChoices = computed(() => favoritesOpen.value || choices.value.length > 0);
const isFavorite = computed(() => favorites.value.some(
  (station) => station.id === radio.value?.station.id,
));
const stepDisabled = computed(() => radio.value?.stationListSource === 'favorites'
  ? radio.value.choicesDisabled || !radio.value.hasSelection ||
    favoriteChoices.value.filter((station) => station.available).length < 2
  : !radio.value || radio.value.transport.stepDisabled);
async function chooseStation(id) {
  const stationIds = choices.value.filter((station) => station.available !== false)
    .map((station) => station.id);
  const listSource = favoritesOpen.value ? 'favorites' : 'group';
  if (!store.act('selectRadioStation', id, stationIds, listSource)) return;
  favoritesOpen.value = false;
  await nextTick();
  panel.value?.querySelector('#radio-play-btn')?.focus({ preventScroll: true });
}
async function closeChoices() {
  const wasFavorites = favoritesOpen.value;
  favoritesOpen.value = false;
  store.act('clearRadioStationChoices');
  await nextTick();
  if (radio.value?.hasSelection) panel.value?.focus({ preventScroll: true });
  else if (wasFavorites) document.getElementById('radio-favorites-list-btn')?.focus({ preventScroll: true });
}
</script>

<template>
  <section
    id="radio-panel"
    ref="panel"
    tabindex="-1"
    v-panel-state="'radio-panel'"
    class="map-legend radio-player collapsed"
    data-panel-id="radio-panel"
    :hidden="(!radio?.enabled && !favoritesOpen) || (!radio?.hasSelection && !showChoices)"
    :aria-label="t('RADIO')"
  >
    <div v-if="showChoices" class="radio-station-choices">
      <div class="radio-station-choices-header">
        <strong>{{ favoritesOpen ? t('Favorite radio stations') : t('RADIO') }}</strong>
        <UiCloseButton :label="t('Close')" @click="closeChoices" />
      </div>
      <p v-if="!choices.length" role="status">{{ t('No favorite stations yet. Use the heart on a station to save it.') }}</p>
      <ul v-else :aria-label="favoritesOpen ? t('Favorite radio stations') : t('RADIO')">
        <li v-for="station in choices" :key="station.id">
          <UiButton :disabled="!radio || radio.choicesDisabled || station.available === false" @click="chooseStation(station.id)">
            <strong>{{ station.name }}</strong>
            <span>{{ station.meta }}</span>
          </UiButton>
        </li>
      </ul>
    </div>
    <div v-show="radio?.hasSelection" class="radio-player-row">
      <div id="radio-station-card" class="radio-station-card" aria-live="polite">
        <strong id="radio-station-name">{{ radio?.station.name ?? t('NO STATION SELECTED') }}</strong>
        <span id="radio-station-meta">{{ radio?.station.meta ?? '' }}</span>
        <span v-if="radio?.station.tags" id="radio-station-tags">{{ radio.station.tags }}</span>
        <a v-if="radio?.station.homepage" id="radio-station-homepage" :href="radio.station.homepage" target="_blank" rel="noopener noreferrer">{{ t('STATION SITE') }}</a>
      </div>
      <UiButton
        id="radio-favorite-btn"
        :label="isFavorite ? t('Remove station from favorites') : t('Add station to favorites')"
        :pressed="isFavorite"
        :disabled="!radio?.hasSelection"
        @click="store.toggleFavorite(radio.station)"
      ><svg width="26" height="26" viewBox="0 0 24 24" :fill="isFavorite ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21S3 15.5 3 8.5A5 5 0 0 1 12 5.5A5 5 0 0 1 21 8.5C21 15.5 12 21 12 21Z" /></svg></UiButton>
    </div>
    <div v-show="radio?.hasSelection" class="radio-player-transport">
      <UiButton
        id="radio-prev-btn"
        :label="t('Play previous radio station')"
        :disabled="stepDisabled"
        @click="store.act('stepRadioStation', -1)"
      ><svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><rect x="4" y="5" width="3" height="14" rx="1" /><path d="M19 5L8 12L19 19Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg></UiButton>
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
      <UiButton
        id="radio-next-btn"
        :label="t('Play next radio station')"
        :disabled="stepDisabled"
        @click="store.act('stepRadioStation', 1)"
      ><svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M5 5L16 12L5 19Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /><rect x="17" y="5" width="3" height="14" rx="1" /></svg></UiButton>
    </div>
    <div v-if="favoritesError" class="radio-playback-state error" role="alert">{{ t(favoritesError) }}</div>
    <div v-show="radio?.hasSelection" id="radio-playback-state" class="radio-playback-state" :class="{ error: radio?.playback.error }" role="status">{{ radio?.playback.text ?? '' }}</div>
  </section>
</template>

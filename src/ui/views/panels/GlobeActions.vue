<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useGlobeActionsStore } from '../../stores/globeActions.js';
import { useDisplayStore } from '../../stores/display.js';
import GlobeCompass from './GlobeCompass.vue';
import MapViewSwitcher from './MapViewSwitcher.vue';
import UiButton from '../../kit/UiButton.vue';
import UiIcon from '../../kit/UiIcon.vue';

// Only the compass reads the per-frame camera heading.
const globe = useGlobeActionsStore();
const { locateBusy } = storeToRefs(globe);
const { act } = globe;
const display = useDisplayStore();
const { mapDrawings } = storeToRefs(display);
function clearDrawings() {
  try {
    display.act('clearMapDrawings');
  } catch (error) {
    display.publishMapDrawings({ ...mapDrawings.value, error: error.message });
  }
}
</script>

<template>
<nav id="top-center-actions" :aria-label="t('Globe actions')">
  <MapViewSwitcher />
  <UiButton id="clear-map-drawings" :label="t('Clear all drawings')" :disabled="!mapDrawings?.count" @click="clearDrawings">
    <UiIcon name="layers_clear" :size="null" />
  </UiButton>
  <GlobeCompass @click="act('northUp')" />
  <UiButton id="my-location-view" :aria-label="locateBusy ? t('Finding your location') : t('Go to my location')" :title="locateBusy ? t('Finding your location') : t('Go to my location')" :aria-busy="locateBusy ? 'true' : undefined" :aria-disabled="locateBusy ? 'true' : undefined" @click="!locateBusy && act('locate')">
    <UiIcon name="my_location" :size="null" />
  </UiButton>
</nav>
<p v-if="mapDrawings?.error" id="map-drawing-error" role="alert">{{ mapDrawings.error }}</p>
</template>

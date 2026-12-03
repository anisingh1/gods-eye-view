<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useGlobeActionsStore } from '../../stores/globeActions.js';
import GlobeCompass from './GlobeCompass.vue';
import UiButton from '../../kit/UiButton.vue';
import UiIcon from '../../kit/UiIcon.vue';

// The shell publishes a clear under way, keeping its button focusable and
// marking it busy. Only the compass reads the per-frame camera heading.
const globe = useGlobeActionsStore();
const { clearBusy, locateBusy } = storeToRefs(globe);
const { act } = globe;
</script>

<template>
<nav id="top-center-actions" :aria-label="t('Globe actions')">
  <UiButton id="clear-selected-layers" :aria-label="clearBusy ? t('Clearing selected data layers') : t('Clear selected data layers')" :aria-disabled="clearBusy == null ? undefined : String(clearBusy)" :aria-busy="clearBusy == null ? undefined : String(clearBusy)" :title="t('Turn off all selected data layers')" @click="act('clear')">
    <UiIcon name="layers_clear" :size="null" />
  </UiButton>
  <GlobeCompass @click="act('northUp')" />
  <UiButton id="my-location-view" :aria-label="locateBusy ? t('Finding your location') : t('Go to my location')" :title="locateBusy ? t('Finding your location') : t('Go to my location')" :aria-busy="locateBusy ? 'true' : undefined" :aria-disabled="locateBusy ? 'true' : undefined" @click="!locateBusy && act('locate')">
    <UiIcon name="my_location" :size="null" />
  </UiButton>
</nav>
</template>

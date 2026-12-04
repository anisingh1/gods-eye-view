<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useGlobeActionsStore } from '../../stores/globeActions.js';
import GlobeCompass from './GlobeCompass.vue';
import MapViewSwitcher from './MapViewSwitcher.vue';
import UiButton from '../../kit/UiButton.vue';
import UiIcon from '../../kit/UiIcon.vue';

// Only the compass reads the per-frame camera heading.
const globe = useGlobeActionsStore();
const { locateBusy } = storeToRefs(globe);
const { act } = globe;
</script>

<template>
<nav id="top-center-actions" :aria-label="t('Globe actions')">
  <MapViewSwitcher />
  <GlobeCompass @click="act('northUp')" />
  <UiButton id="my-location-view" :aria-label="locateBusy ? t('Finding your location') : t('Go to my location')" :title="locateBusy ? t('Finding your location') : t('Go to my location')" :aria-busy="locateBusy ? 'true' : undefined" :aria-disabled="locateBusy ? 'true' : undefined" @click="!locateBusy && act('locate')">
    <UiIcon name="my_location" :size="null" />
  </UiButton>
</nav>
</template>

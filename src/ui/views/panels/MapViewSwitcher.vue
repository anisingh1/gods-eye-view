<script setup>
import { computed, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { useDisplayStore } from '../../stores/display.js';
import UiButton from '../../kit/UiButton.vue';
import UiIcon from '../../kit/UiIcon.vue';

const { mapSource, mapSourceControls, mapLayers } = storeToRefs(useDisplayStore());
const popup = ref(null);
const open = ref(false);
const switching = ref(false);
const selectionError = ref('');
const views = computed(() => [
  { id: 'maptiler-streets', label: t('Map'), icon: 'map' },
  { id: 'esri-imagery', label: t('Satellite'), icon: 'satellite_alt' },
  { id: 'photoreal', icon: 'public' },
].flatMap((view) => {
  const chip = mapSource.value?.chips.find(({ id }) => id === view.id);
  return chip ? [{ ...chip, ...view, label: view.label ?? chip.label }] : [];
}));
const notes = computed(() => mapLayers.value.filter((layer) => layer.note));

async function select(chip) {
  if (!chip.available || switching.value || !mapSourceControls.value) return;
  switching.value = true;
  selectionError.value = '';
  try {
    const state = await mapSourceControls.value.select(chip.id);
    if (state?.lastError) selectionError.value = state.lastError;
    else popup.value?.hidePopover?.();
  } catch (error) {
    selectionError.value = error?.message || String(error);
  } finally {
    switching.value = false;
  }
}
</script>

<template>
  <UiButton
    id="map-view-toggle"
    :label="t('Map view')"
    :aria-expanded="open"
    aria-controls="map-view-options"
    popovertarget="map-view-options"
    :class="{ warn: mapSource?.status.warn }"
    :aria-busy="switching ? 'true' : undefined"
  >
    <UiIcon name="layers" :size="null" />
  </UiButton>
  <div
    id="map-view-options"
    ref="popup"
    popover="auto"
    :aria-label="t('Map view')"
    @toggle="open = $event.newState === 'open'"
  >
    <div class="map-view-choices" role="group" :aria-label="t('Map source')">
      <UiButton
        v-for="chip in views"
        :key="chip.id"
        class="map-view-option"
        :data-map-view="chip.id"
        :pressed="Boolean(chip.active)"
        pressed-class="active"
        :disabled="!chip.available || switching || !mapSourceControls"
        :title="chip.title"
        :aria-label="chip.ariaLabel ?? chip.label"
        @click="select(chip)"
      >
        <UiIcon :name="chip.icon" :size="null" />
        <span>{{ chip.label }}</span>
        <small v-if="chip.requirement">{{ chip.requirement }}</small>
      </UiButton>
    </div>
    <p v-if="selectionError" class="map-view-error" role="alert">{{ selectionError }}</p>
    <p v-for="layer in notes" :key="layer.id" class="map-view-note" role="status">{{ layer.label }}: {{ layer.note }}</p>
  </div>
</template>

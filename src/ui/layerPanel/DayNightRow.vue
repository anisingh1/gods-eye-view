<script setup>
import { storeToRefs } from 'pinia';
import { t } from '../../i18n/index.js';
import { useDisplayStore } from '../stores/display.js';
import { applicationPinia } from '../vueRuntime.js';
import UiButton from '../kit/UiButton.vue';
import LayerIcon from '../kit/LayerIcon.vue';
import RowText from './RowText.vue';
import { BLACK_MARBLE_ENTRY } from '../../library/blackMarbleEntry.js';

const display = useDisplayStore(applicationPinia());
const { sky, nightLights } = storeToRefs(display);
</script>

<template>
  <div v-if="sky" class="data-toggle-row">
    <div class="data-toggle-top">
      <div class="data-toggle-left"
        ><LayerIcon layer-id="day-night" /><span class="data-name">{{
          t('Day & Night')
        }}</span></div
      >
      <div class="data-toggle-right">
        <UiButton
          id="day-night-toggle"
          class="data-toggle-btn"
          :class="{ active: sky.switches.lighting }"
          :pressed="sky.switches.lighting"
          :aria-label="t('Day & Night')"
          @click="
            display.act('setSkySwitch', 'lighting', !sky.switches.lighting)
          "
          >{{ sky.switches.lighting ? t('ON') : t('OFF') }}</UiButton
        >
      </div>
    </div>
    <RowText
      tag="div"
      class="data-toggle-meta"
      :text="BLACK_MARBLE_ENTRY.provider"
    />
    <div
      v-if="nightLights?.message"
      id="day-night-status"
      class="day-night-status"
      role="status"
      :class="{ 'night-lights-error': nightLights.error }"
      :title="nightLights.legend.map((item) => t(item.label)).join('\n')"
      >{{ nightLights.message }}</div
    >
  </div>
</template>

<style scoped>
.day-night-status {
  margin-top: 4px;
  color: var(--text-secondary, #a4b0bf);
  font-size: 10px;
}
.night-lights-error {
  color: var(--warning-color, #ffbd69);
}
</style>

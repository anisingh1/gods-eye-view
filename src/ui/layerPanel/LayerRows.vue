<script setup>
import RailChips from '../rail/RailChips.vue';
import RailRowList from '../rail/RailRowList.vue';
import RowRange from './RowRange.vue';
import RowSlider from './RowSlider.vue';
import RowSwitch from './RowSwitch.vue';
import RowText from './RowText.vue';
import UiButton from '../kit/UiButton.vue';
import LayerIcon from '../kit/LayerIcon.vue';
import { vClassToggle } from '../rail/classToggle.js';
import DayNightRow from './DayNightRow.vue';
import { t } from '../../i18n/index.js';
import { useRadioStore } from '../stores/radio.js';
import { applicationPinia } from '../vueRuntime.js';

const radio = useRadioStore(applicationPinia());

// The data layer rows under their group headings. LayerPanel presents every
// value; clicks reach it with the layer id, and it re-reads the live
// descriptor before acting.
defineProps({
  items: { type: Array, required: true },
  filtered: Set,
  onToggle: { type: Function, default: () => {} },
  onChip: { type: Function, default: () => {} },
  onListItem: { type: Function, default: () => {} },
  onSlider: { type: Function, default: () => {} },
  onRange: { type: Function, default: () => {} },
});
</script>

<template>
  <template v-for="item in items" :key="item.key"
    ><template v-if="item.heading"
      ><h3
        class="data-layer-group-heading"
        v-class-toggle="{
          'is-filtered': !item.dayNight && filtered?.has(item.key),
        }"
        :data-group="item.key"
        >{{ item.heading }}</h3
      ><DayNightRow v-if="item.dayNight" /></template
    ><div
      v-else
      class="data-toggle-row"
      v-class-toggle="{
        'data-toggle-row--count-line': item.count?.countLine,
        'is-filtered': filtered?.has(item.key),
      }"
      :data-layer-id="item.id"
      :data-layer-name="item.englishName"
      :data-library-entry="item.libraryEntry || undefined"
      ><div class="data-toggle-top"
        ><div class="data-toggle-left"
          ><LayerIcon :layer-id="item.id" />
          <RowText class="data-name" :text="item.name" /></div
        ><div class="data-toggle-right"
          ><RowText
            v-if="item.count"
            :class="['data-count', { 'data-count-empty': item.count.empty }]"
            :text="item.count.text"
          /><UiButton
            :class="['data-toggle-btn', item.toggle.classes]"
            :data-feed-state="item.toggle.feedState"
            :aria-disabled="String(item.toggle.ariaDisabled)"
            :aria-busy="String(item.toggle.ariaBusy)"
            :title="item.toggle.title"
            :aria-label="item.toggle.ariaLabel"
            @click="onToggle(item.id)"
            >{{ item.toggle.text }}</UiButton
          ></div
        ></div
      ><RowText tag="div" class="data-toggle-meta" :text="item.meta" />
      <div v-if="item.id === 'radio'" class="data-toggle-controls">
        <UiButton
          id="radio-favorites-list-btn"
          class="data-toggle-chip"
          :label="t('Show favorite radio stations')"
          @click="radio.act('openRadioFavorites')"
          >{{ t('Favorites') }}</UiButton
        >
      </div>
      <div
        v-if="item.keyRequirement"
        class="data-toggle-controls-info"
        role="status"
        >{{ item.keyRequirement }}</div
      >
      <template v-if="item.controls"
        ><div class="data-toggle-controls" :hidden="item.controls.hidden"
          ><RailChips
            :chips="item.controls.chips"
            :on-select="(chip) => onChip(item.id, chip.id)"
          /><RowSwitch
            v-if="item.controls.segmented"
            :segmented="item.controls.segmented"
            :on-select="(optionId) => onChip(item.id, optionId)"
          /><RowSlider
            v-if="item.controls.slider"
            :slider="item.controls.slider"
            :on-input="
              (value) => onSlider(item.id, item.controls.slider.id, value)
            "
          /><RowRange
            v-if="item.controls.range"
            :range="item.controls.range"
            :on-select="
              (end, value) =>
                onRange(item.id, item.controls.range.id, end, value)
            "
          /><div
            v-if="item.controls.info"
            class="data-toggle-controls-info"
            :title="item.controls.info.title"
            :hidden="!item.controls.info.text"
            >{{ item.controls.info.text }}</div
          ></div
        ><RailRowList
          :list="item.controls.list"
          :on-select="
            (entry) => onListItem(item.id, entry.id)
          " /></template></div
  ></template>
</template>

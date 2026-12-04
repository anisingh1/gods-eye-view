<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useLayerFinderStore } from '../stores/layerFinder.js';
import { useDisplayStore } from '../stores/display.js';
import { storeToRefs } from 'pinia';
import { t } from '../../i18n/index.js';
import UiButton from '../kit/UiButton.vue';
import RailPanel from '../rail/RailPanel.vue';
import StreetLevelPanel from './panels/StreetLevelPanel.vue';
import StreetLevelPhotoViewer from './panels/StreetLevelPhotoViewer.vue';
import DrawControls from './panels/DrawControls.vue';
import GeoImport from './panels/GeoImport.vue';
import LayerSectionIndex from './panels/LayerSectionIndex.vue';
import LayerFinder from './panels/LayerFinder.vue';
import DataLibraryBrowse from './panels/DataLibraryBrowse.vue';

const finder = useLayerFinderStore();
const display = useDisplayStore();
const { sky } = storeToRefs(display);
const toggleList = ref(null);
let detachFinderControls;
onMounted(() => {
  detachFinderControls = finder.attachControls(toggleList.value);
});
onBeforeUnmount(() => detachFinderControls?.());
</script>

<template>
  <div id="left-panel-stack" class="ui-scroll">
  <!-- Data Layer Toggle Panel -->
  <RailPanel id="data-panel" start-collapsed class="active" :title="t('DATA LAYERS')">
    <template #actions><LayerFinder part="buttons" /></template>
    <LayerFinder part="bar" />
    <div v-if="sky" class="data-toggle-row">
      <div class="data-toggle-top">
        <div class="data-toggle-left"><span class="data-name">{{ t('Day & Night') }}</span></div>
        <div class="data-toggle-right">
          <UiButton id="day-night-toggle" class="data-toggle-btn" :class="{ active: sky.switches.lighting }" :pressed="sky.switches.lighting" :aria-label="t('Day & Night')" @click="display.act('setSkySwitch', 'lighting', !sky.switches.lighting)">{{ sky.switches.lighting ? t('ON') : t('OFF') }}</UiButton>
        </div>
      </div>
    </div>
    <div id="data-toggles" ref="toggleList" class="data-toggle-list ui-scroll"></div>
    <LayerSectionIndex />
    <!-- Data Library: Browse and its dialog (src/ui/libraryBrowser.js). -->
    <DataLibraryBrowse />
  </RailPanel>

  <!-- Utilities: Directions (LayerPanel renders its row here), Draw, Import -->
  <RailPanel id="utilities-panel" start-collapsed :title="t('UTILITIES')" :hint="t('Directions, drawing and your own files')" scroll>
    <div id="utilities-toggles" class="data-toggle-list utilities-list"></div>
    <div class="utilities-tools"><DrawControls /><GeoImport /></div>
  </RailPanel>

  <!-- Street Level stays in the left tool rail. -->
  <StreetLevelPanel />
  <StreetLevelPhotoViewer />

  </div>
</template>

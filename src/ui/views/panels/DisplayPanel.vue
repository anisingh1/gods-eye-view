<script setup>
import { storeToRefs } from 'pinia';
import { computed } from 'vue';
import { t } from '../../../i18n/index.js';
import { vPanelState } from '../../rail/panelState.js';
import { vClassToggle } from '../../rail/classToggle.js';
import PanelCollapseButton from '../../rail/PanelCollapseButton.vue';
import UiPanelEdge from '../../kit/UiPanelEdge.vue';
import { availableTabs, tabTarget } from '../../contextLayerTabs.js';
import UiSegmented from '../../kit/UiSegmented.vue';
import UiSlider from '../../kit/UiSlider.js';
import { useDisplayStore } from '../../stores/display.js';
import UiButton from '../../kit/UiButton.vue';
import UiCheckbox from '../../kit/UiCheckbox.vue';
import UiIcon from '../../kit/UiIcon.vue';
import { StyleParameterRows } from '../../styleParameters.js';
import VisualPresets from './VisualPresets.vue';

// The Display panel. VisualSettings presents detection and AircraftDisplay the 3D group,
// and each publishes them; until they do, the panel shows its initial markup.
// Draw and Import live in UTILITIES (LayerPanelsView).
const display = useDisplayStore();
const { view, models3d, parameters, cockpitPortal, groups, frameRate } = storeToRefs(display);
// Cockpit takes these controls first; otherwise, while a layer they act on is
// on, they move into that layer's tab in Context.
const inContext = (id) => availableTabs.value.some((tab) => tab.id === id);
const detectionTarget = computed(() => cockpitPortal.value?.detection ?? (inContext('labels') ? tabTarget('labels') : null));
const modelsTarget = computed(() => cockpitPortal.value?.models3d ?? (inContext('aircraft') ? tabTarget('aircraft') : null));
// A control's change goes to its owner (DisplayBindings).
const act = (name, ...args) => display.act(name, ...args);
const pct = (value) => `${value}%`;
// The Frame rate row's value: the rate, or Unlimited at its last stop.
const fpsText = (row) => (row.fps === 0 ? t('Unlimited') : t('{fps} fps', { fps: row.fps }));
// The words of the on/off pill each card header draws (visual-panel.css), as
// CSS strings.
const pillWords = computed(() => ({
  '--pp-pill-on': JSON.stringify(t('ON')),
  '--pp-pill-off': JSON.stringify(t('OFF')),
}));
const detection = computed(() => view.value?.detection ?? null);
const detectButton = computed(() => detection.value?.button ?? null);
const allocation = computed(() => detection.value?.allocation ?? 'ELASTIC');
const models3dOn = computed(() => models3d.value?.pressed ?? true);
const modelsMode = computed(() => models3d.value?.mode ?? 'proximity');
const modelsOptions = computed(() => [
  { value: 'proximity', label: t('Proximity'), attrs: { id: 'models3d-mode-proximity', 'data-mode': 'proximity' } },
  { value: 'all', label: t('All'), attrs: { id: 'models3d-mode-all', 'data-mode': 'all' } },
]);
const allocationOptions = computed(() => [
  { value: 'ELASTIC', label: t('Elastic'), attrs: { id: 'detection-allocation-elastic', 'data-allocation': 'ELASTIC' } },
  { value: 'WEIGHTED', label: t('Weighted'), attrs: { id: 'detection-allocation-weighted', 'data-allocation': 'WEIGHTED' } },
]);
</script>

<template>
<!-- Post-processing toggles (top-right) -->
<div id="pp-toggles" v-panel-state="'pp-toggles'" class="panel-collapsible collapsed ui-scroll" data-panel-id="pp-toggles">
  <div class="compact pp-header-row">
    <span class="pp-header-label">{{ t('VISUAL', { context: 'panel' }) }}</span>
    <span class="panel-divider" aria-hidden="true"></span>
    <UiPanelEdge />
    <PanelCollapseButton class="pp-collapse-btn" target="pp-toggles" :name="t('VISUAL', { context: 'panel' })" sideways start-collapsed />
  </div>
  <div class="pp-panel-body ui-scroll" data-rail-scroller :style="pillWords">
  <VisualPresets />
  <!-- Teleports move shared groups into the Cockpit display popover or Context. -->
  <p class="pp-section-heading">{{ t('Overlay') }}</p>
  <Teleport :to="detectionTarget ?? 'body'" :disabled="!detectionTarget">
  <div class="pp-toggle-group">
    <UiButton class="pp-toggle-btn" :class="{ active: detectButton?.active, panoptic: detectButton?.panoptic }" :pressed="detectButton?.pressed ?? false" id="detection-toggle" @click="act('cycleDetection')" :title="t('Detection Overlay (D)')" :aria-label="detectButton?.ariaLabel ?? t('Detection overlay')">
      <span class="pp-icon">&#x25A3;</span>
      <span class="pp-label">{{ detectButton?.label ?? t('DETECT') }}</span>
    </UiButton>
    <div class="pp-slider-row detection-slider-row" :class="{ visible: detection?.rowsVisible }" id="detection-slider-row">
      <label class="pp-slider-mini-label" for="detection-density-slider">{{ t('Density') }}</label>
      <UiSlider class="pp-slider" id="detection-density-slider" @update:model-value="act('setDensity', $event)" min="0" max="100" step="25" :model-value="detection?.densityPct ?? 50" :aria-label="t('Detection label density')" />
      <span class="pp-slider-value" id="detection-density-value">{{ pct(detection?.densityPct ?? 50) }}</span>
    </div>
    <div class="pp-slider-row detection-allocation-row" :class="{ visible: detection?.rowsVisible }" id="detection-allocation-row">
      <span class="pp-slider-mini-label">{{ t('Allocation') }}</span>
      <UiSegmented class="pp-mode-seg detection-allocation-seg" item-class="pp-mode-btn" keyboard="none" :label="t('Detection label allocation')" :options="allocationOptions" :model-value="allocation" @update:model-value="act('setAllocation', $event)" />
    </div>
    <div class="pp-slider-row detection-fade-row" :class="{ visible: detection?.rowsVisible }" id="detection-fade-row">
      <label class="pp-slider-mini-label" for="detection-fade-slider">{{ t('Fade') }}</label>
      <UiSlider class="pp-slider" id="detection-fade-slider" @update:model-value="act('setFade', $event)" min="0" max="40" step="1" :model-value="detection?.fadePct ?? 7" :aria-label="t('Detection fade distance')" :title="t('World-overlay fade distance outside the keyhole as a percentage of its radius')" />
      <span class="pp-slider-value" id="detection-fade-value">{{ pct(detection?.fadePct ?? 7) }}</span>
    </div>
    <div class="pp-slider-row detection-opacity-row" :class="{ visible: detection?.rowsVisible }" id="detection-opacity-row">
      <label class="pp-slider-mini-label" for="detection-opacity-slider">{{ t('Outside') }}</label>
      <UiSlider class="pp-slider" id="detection-opacity-slider" @update:model-value="act('setOutsideOpacity', $event)" min="0" max="100" step="1" :model-value="detection?.outsideOpacityPct ?? 1" :aria-label="t('Detection opacity outside the keyhole')" :title="t('World-overlay label and card opacity beyond the fade distance')" />
      <span class="pp-slider-value" id="detection-opacity-value">{{ pct(detection?.outsideOpacityPct ?? 1) }}</span>
    </div>
  </div>
  </Teleport>
  <!-- The one shared preset-parameter surface: the active style's parameters, as VisualSettings publishes them. -->
  <Teleport :to="cockpitPortal?.parameters ?? 'body'" :disabled="!cockpitPortal?.parameters">
  <div id="param-slider-panel" v-panel-state="'param-slider-panel'" v-class-toggle="{ active: !!parameters }">
    <div class="param-panel-header">
      <span class="param-panel-title">{{ t('PARAMETERS') }}</span>
      <span class="param-panel-divider"></span>
      <PanelCollapseButton id="param-panel-collapse-btn" target="param-slider-panel" />
    </div>
    <div id="param-sliders"><StyleParameterRows v-if="parameters" :key="parameters.style" :rows="parameters.rows" :on-input="(name, value) => act('setStyleParameter', name, value)" /></div>
  </div>
  </Teleport>
  <Teleport :to="modelsTarget ?? 'body'" :disabled="!modelsTarget">
  <div class="pp-toggle-group">
    <UiButton class="pp-toggle-btn" :pressed="models3dOn" pressed-class="active" id="models3d-toggle" @click="act('toggleModels')" :title="t('Models')">
      <UiIcon class="pp-icon" name="view_in_ar" :size="null" />
      <span class="pp-label">3D</span>
    </UiButton>
    <div class="pp-slider-row" :class="{ visible: models3dOn }" id="models3d-mode-row">
      <span class="pp-slider-mini-label">{{ t('Models') }}</span>
      <UiSegmented class="pp-mode-seg" item-class="pp-mode-btn" keyboard="none" :label="t('3D model coverage')" :options="modelsOptions" :model-value="modelsMode" @update:model-value="act('setModelsMode', $event)" />
    </div>
  </div>
  </Teleport>
  <p class="pp-section-heading">{{ t('Effects') }}</p>
  <!-- Frame rate: the most frames a second the globe draws. -->
  <div v-if="frameRate" class="pp-toggle-group" id="frame-rate-group">
    <div class="pp-slider-row visible" id="frame-rate-row">
      <span class="pp-slider-mini-label">{{ t('Frame rate') }}</span>
      <UiSlider class="pp-slider" id="frame-rate-slider" @update:model-value="act('setFrameRate', $event)" :min="frameRate.min" :max="frameRate.max" :step="frameRate.step" :model-value="frameRate.stop" :aria-label="t('Frame rate')" :aria-valuetext="fpsText(frameRate)" :title="t('The most frames a second the globe draws; Unlimited draws at your display\'s rate')" />
      <span class="pp-slider-value" id="frame-rate-value">{{ fpsText(frameRate) }}</span>
    </div>
  </div>
  <!-- Groups the application adds (store `publishGroup`). -->
  <div v-for="group in groups" :key="group.id" class="pp-toggle-group" :id="`${group.id}-group`">
    <template v-for="row in group.rows" :key="row.id">
      <UiCheckbox v-if="row.kind === 'toggle'" class="pp-toggle-btn pp-scope-toggle" :title="row.title" :input-id="`${group.id}-${row.id}-toggle`" trailing :model-value="row.checked" @update:model-value="row.onChange?.($event)">
        <UiIcon v-if="row.icon" class="pp-icon" :name="row.icon" :size="null" />
        <span class="pp-label">{{ row.label }}</span>
      </UiCheckbox>
      <div v-else-if="row.kind === 'note'" class="pp-slider-row visible" :id="`${group.id}-${row.id}`">
        <span class="pp-slider-mini-label">{{ row.text }}</span>
      </div>
      <div v-else-if="row.kind === 'slider'" class="pp-slider-row visible" :id="`${group.id}-${row.id}-row`">
        <span class="pp-slider-mini-label">{{ row.label }}</span>
        <UiSlider class="pp-slider" :id="`${group.id}-${row.id}-slider`" @update:model-value="row.onChange?.($event)" :min="String(row.min)" :max="String(row.max)" :model-value="row.value" :aria-label="row.label" />
        <span class="pp-slider-value" :id="`${group.id}-${row.id}-value`">{{ pct(row.value) }}</span>
      </div>
    </template>
  </div>
  <UiButton class="pp-reset-btn" :title="t('Reset Visual to its defaults: Satellite view and labels')" @click="act('resetVisual')">
    <UiIcon name="restart_alt" :size="null" />{{ t('Reset to default') }}
  </UiButton>
</div>
</div>
</template>

<script setup>
import { storeToRefs } from 'pinia';
import { useWindInspectionStore } from '../../stores/windInspection.js';

// The inspected wind point, inside the container the wind layer renders in,
// where the marker owner (src/layers/wind/inspectionMarker.js) places it.
const { marker, temperatureHover } = storeToRefs(useWindInspectionStore());

const markerStyle =
  'position:absolute;width:18px;height:18px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 2px #153440,0 0 0 5px rgba(102,225,242,.35);transform:translate(-50%,-50%);pointer-events:none;z-index:150;';
</script>

<template>
  <Teleport v-if="marker" :to="marker.container">
    <div class="gev-wind-inspection-marker" aria-hidden="true" :hidden="!marker.visible" :style="[markerStyle, { left: `${marker.left}px`, top: `${marker.top}px` }]"></div>
  </Teleport>
  <Teleport v-if="temperatureHover" :to="temperatureHover.container">
    <div class="gev-temperature-hover" role="tooltip" :style="{
      left: `${temperatureHover.left}px`,
      top: `${temperatureHover.top}px`,
      background: temperatureHover.color,
      color: temperatureHover.textColor,
    }">{{ temperatureHover.text }}</div>
  </Teleport>
</template>

<style scoped>
.gev-temperature-hover {
  position: absolute;
  z-index: 150;
  padding: 6px 12px;
  border: 1px solid rgba(255,255,255,0.65);
  border-radius: 999px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.4);
  font: 700 14px Arial, sans-serif;
  white-space: nowrap;
  pointer-events: none;
}
</style>

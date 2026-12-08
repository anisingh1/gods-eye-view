<script setup>
import { DEFAULT_LAYER_ICON_PATH, LAYER_ICON_PATHS } from '../layerIcons.js';

defineProps({
  layerId: { type: String, required: true },
});
</script>

<template>
  <svg
    class="data-icon"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path
      :d="
        Object.hasOwn(LAYER_ICON_PATHS, layerId)
          ? LAYER_ICON_PATHS[layerId]
          : DEFAULT_LAYER_ICON_PATH
      "
    />
  </svg>
</template>

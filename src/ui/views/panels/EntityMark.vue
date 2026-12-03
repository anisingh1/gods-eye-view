<script setup>
import UiIcon from '../../kit/UiIcon.vue';
defineProps({
  icon: { type: String, required: true },
  size: { type: Number, default: null },
});
</script>

<template>
  <UiIcon class="entity-mark entity-mark--glyph" :name="icon" :size="size" />
</template>

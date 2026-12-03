<script setup>
import { computed, ref, watch } from 'vue';
import { formatNumber, t } from '../../../i18n/index.js';

const props = defineProps({
  altitudeM: { type: Number, default: null },
  tick: { type: Number, default: 0 },
  label: { type: String, default: '' },
  compact: Boolean,
});
const samples = ref([]);
watch(() => [props.tick, props.altitudeM], () => {
  if (!Number.isFinite(props.altitudeM)) return;
  samples.value = [...samples.value.slice(-59), props.altitudeM];
}, { immediate: true });
const points = computed(() => {
  const values = samples.value;
  const low = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - low);
  return values.map((value, index) => `${index * 100 / 59},${28 - (value - low) * 24 / span}`).join(' ');
});
const height = computed(() => Number.isFinite(props.altitudeM)
  ? `${formatNumber(props.altitudeM / (props.altitudeM >= 1000 ? 1000 : 1), { maximumFractionDigits: 1 })} ${props.altitudeM >= 1000 ? t('km') : t('m')}`
  : '—');
</script>

<template>
  <div class="altitude-graph" :class="{ 'altitude-graph--compact': compact }">
    <span>{{ label || t('Altitude') }}</span> <strong>{{ height }}</strong>
    <svg viewBox="0 0 100 32" width="100%" height="32" aria-hidden="true" preserveAspectRatio="none"><polyline :points="points" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" /></svg>
  </div>
</template>

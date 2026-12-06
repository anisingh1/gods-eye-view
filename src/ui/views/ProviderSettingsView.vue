<script setup>
import { storeToRefs } from 'pinia';
import { computed } from 'vue';
import { t } from '../../i18n/index.js';
import { vClassToggle } from '../rail/classToggle.js';
import { vFieldValue } from '../rail/fieldValue.js';
import { vStatusText } from '../rail/statusText.js';
import { useLocaleStore } from '../stores/locale.js';
import { useProviderSettingsStore } from '../stores/providerSettings.js';
import { useLightningLegendStore } from '../stores/lightningLegend.js';
import { useMapLegendsStore } from '../stores/mapLegends.js';
import { FEED_STATE_LABEL_KEYS } from '../layerRowState.js';
import { formatCount, formatScaleLabel, scaleTicks, unitLabel } from '../unitLabels.js';
import LocalePicker from './panels/LocalePicker.vue';
import UiButton from '../kit/UiButton.vue';
import UiCloseButton from '../kit/UiCloseButton.vue';
import UiIcon from '../kit/UiIcon.vue';

const { picker } = storeToRefs(useLocaleStore());
const { legend: lightningLegend } = storeToRefs(useLightningLegendStore());
const { legends: mapLegends } = storeToRefs(useMapLegendsStore());
const displayedLegends = computed(() => (mapLegends.value ?? []).map(legend => ({
  ...legend,
  ticks: legend.categorical === false ? legend.ticks ?? scaleTicks(legend.stops) : [],
})));
const legendTitles = computed(() => [
  ...(lightningLegend.value ? [t('Lightning density · 15 min')] : []),
  ...(mapLegends.value ?? []).map(legend => legend.title),
].join(', '));
function zeroStyle(legend) {
  const index = legend.stops.findIndex(stop => stop.label === '0');
  return legend.units === '°C' && index >= 0 && legend.stops.length > 1
    ? { left: `${index / (legend.stops.length - 1) * 100}%` }
    : null;
}
function rampStyle(legend) {
  const stops = legend.stops.map(stop =>
    stop.at == null ? stop.color : `${stop.color} ${stop.at * 100}%`,
  );
  return { background: `linear-gradient(to right, ${stops.join(',')})` };
}
// The key setup owner (src/keySetup.js) presents the chip, the dialog and its
// rows; until it does, the chip stays hidden and the dialog closed. When the
// setup endpoint is not there, the owner reports it unavailable and both go.
const { view, controls } = storeToRefs(useProviderSettingsStore());
const available = computed(() => view.value?.available !== false);
const chip = computed(() => view.value?.chip ?? null);
const dialog = computed(() => view.value?.dialog ?? { hidden: true, visible: false });

// The status line is a live region; vStatusText re-announces repeats.
const statusText = computed(() => ({
  text:
    view.value?.status ??
    t('The Google Maps key buys the photorealistic planet — everything else stacks on top.'),
  seq: view.value?.statusSeq ?? 0,
}));
const removeTitle = (title) =>
  t("Remove {title} from this app's saved keys", { title });
</script>

<template>
  <!-- POWER UP — in-app key setup. Dev-server only: src/keySetup.js reports
       it unavailable, removing both the chip and this dialog, when
       /api/setup/status is not there to answer (prod builds, LAN visitors).
       Rows are rendered from that payload, so the key registry lives in
       src/keySetupCore.mjs alone. -->
  <!-- Bottom-right HUD row: the POWER UP chip (while keys are missing) and
       the language picker, once the shell publishes it. -->
  <div id="corner-actions">
    <div v-if="lightningLegend || mapLegends?.length" id="map-legends" tabindex="0" role="region" :aria-label="legendTitles">
    <aside v-if="lightningLegend" id="lightning-legend" class="map-legend" aria-labelledby="lightning-legend-title">
      <h3 id="lightning-legend-title">{{ t('Lightning density · 15 min') }}</h3>
      <div class="lightning-legend-scale">
        <div v-for="(stop, index) in lightningLegend.stops" :key="index" class="lightning-legend-step" :title="stop.blurb">
          <span class="lightning-legend-color" :style="{ background: stop.color }" aria-hidden="true"></span>
          <span>{{ formatScaleLabel(stop.label) }}</span>
        </div>
      </div>
      <div class="lightning-legend-units">{{ lightningLegend.unitsVerbatim ? lightningLegend.units : t(lightningLegend.units) }}</div>
    </aside>
    <aside v-for="legend in displayedLegends" :key="legend.id" class="map-legend" :class="{ 'elevation-legend': legend.kind === 'elevation' }" :data-layer="legend.id" :aria-labelledby="`map-legend-title-${legend.id}`">
      <h3 :id="`map-legend-title-${legend.id}`">{{ legend.title }}</h3>
      <div v-if="legend.feedState && legend.feedState !== 'nominal'" class="map-legend-status">{{ t(FEED_STATE_LABEL_KEYS[legend.feedState]) }}</div>
      <div v-if="legend.categorical !== false" class="map-legend-scale">
        <div v-for="(stop, index) in legend.stops" :key="index" class="map-legend-step" :title="stop.blurb || undefined">
          <span class="map-legend-color" :class="{ 'elevation-legend-color': legend.kind === 'elevation' }" :style="{ background: stop.color }" aria-hidden="true"></span>
          <span>{{ stop.count == null ? stop.label : `${stop.label} ${formatCount(stop.count)}` }}</span>
        </div>
      </div>
      <template v-else>
        <div class="map-legend-ramp" :style="rampStyle(legend)" aria-hidden="true">
          <span v-if="zeroStyle(legend)" class="map-legend-zero" :style="zeroStyle(legend)"></span>
        </div>
        <div v-if="legend.ticks?.length" class="map-legend-ticks">
          <span v-for="(tick, index) in legend.ticks" :key="index" class="map-legend-tick" :style="{ left: `${tick.at * 100}%` }">{{ formatScaleLabel(tick.label) }}</span>
        </div>
        <div v-if="legend.units" class="map-legend-units"><bdi>{{ legend.unitsVerbatim ? legend.units : unitLabel(legend.units) }}</bdi></div>
      </template>
    </aside>
    </div>
    <UiButton v-if="available" id="key-setup-chip" :hidden="!chip || chip.hidden" aria-haspopup="dialog" aria-controls="key-setup" :title="chip?.title" :aria-label="chip?.title" @click="controls?.open()">
      <UiIcon name="bolt" :size="null" />
      <span data-key-setup-chip-label>{{ chip ? chip.label : t('POWER UP') }}</span>
    </UiButton>
    <LocalePicker v-if="picker" :key="picker.current" :current="picker.current" :on-select="picker.onSelect" :focus="picker.focus" />
  </div>
  <aside v-if="available" id="key-setup" role="dialog" aria-labelledby="key-setup-title" aria-describedby="key-setup-description" :hidden="dialog.hidden" v-class-toggle="{ visible: dialog.visible }" :data-ready="view?.ready ? 'true' : undefined" @transitionend="controls?.transitionEnd()">
    <div class="key-setup-scanline" aria-hidden="true"></div>
    <header class="key-setup-header">
      <span class="key-setup-kicker">{{ t('GROUND STATION · PROVIDER SETTINGS') }}</span>
      <UiCloseButton class="key-setup-close" glyph="icon" data-key-setup-close :label="t('Close key setup')" @click="controls?.close()" />
    </header>
    <h2 id="key-setup-title">{{ t('Power up the globe') }}</h2>
    <p id="key-setup-description">{{ t('The globe already flies keyless. Every key below switches on another real feed — paste one and it\'s saved into this app\'s local configuration, then the server restarts itself. Server-side keys stay on this machine; Google Maps and Cesium ion run in the browser and must be provider-restricted. Keys you configured elsewhere are shown but never touched.') }}</p>
    <div class="key-setup-rows ui-scroll" data-key-setup-rows>
      <section v-for="key in view?.rows ?? []" :key="`${key.id}:${view.generation}`" class="key-setup-row" :data-key-id="key.id" :data-set="String(key.set)" :data-managed="key.managed || undefined">
        <div class="key-setup-row-head">
          <span class="key-setup-led" aria-hidden="true"></span>
          <strong>{{ key.title }}</strong>
          <span class="key-setup-tier" :title="key.tierTitle">{{ key.tierDot }}</span>
          <span v-if="key.clientExposed" class="key-setup-exposed" :title="t('This key runs in the browser by design — restrict it at the provider (see SECURITY.md)')">{{ t('browser-side') }}</span>
          <span v-if="key.external" class="key-setup-external" :title="t('Supplied by your environment, Keychain, or launcher — change it where it was set')">{{ t('configured externally') }}</span>
          <a class="key-setup-get" :href="key.getUrl" target="_blank" rel="noopener noreferrer">{{ key.set ? t('MANAGE ↗') : t('GET KEY ↗') }}</a>
        </div>
        <p class="key-setup-unlocks">{{ key.unlocks }}</p>
        <div v-if="!key.external" class="key-setup-fields">
          <input v-for="envVar in key.envVars" :key="envVar" type="password" autocomplete="off" spellcheck="false" :data-env-var="envVar" :aria-label="envVar" :placeholder="key.set ? t('{envVar} saved — paste to replace', { envVar }) : t('paste {envVar}', { envVar })" v-field-value="view.fields[envVar] ?? ''" @input="controls?.setField(envVar, $event.target.value)" />
          <UiButton v-if="key.managed === 'file'" class="key-setup-remove" :data-key-setup-remove="JSON.stringify(key.envVars)" :title="removeTitle(key.title)" @click="controls?.remove(key.envVars)">{{ t('REMOVE') }}</UiButton>
        </div>
        <div v-if="key.id === 'openai'" class="key-setup-cloud-auth">
          <span class="key-setup-cloud-auth-state">{{ view.auth.mode === 'oauth' ? t('VOICE AUTH · CHATGPT OAUTH') : t('VOICE AUTH · API KEY') }}</span>
          <UiButton class="key-setup-cloud-auth-toggle" data-cloud-voice-auth-toggle="true" :title="view.auth.mode === 'oauth' ? t('Use OPENAI_API_KEY for the next cloud voice session') : t('Use the signed-in local ChatGPT/Codex OAuth session for the next cloud voice session')" :aria-disabled="String(view.auth.busy)" @click="controls?.toggleAuth()">{{ view.auth.mode === 'oauth' ? t('USE API KEY') : t('USE CHATGPT OAUTH') }}</UiButton>
        </div>
      </section>
    </div>
    <div class="key-setup-footer">
      <UiButton class="key-setup-apply" data-key-setup-apply :aria-disabled="view?.saving == null ? undefined : String(view.saving)" @click="controls?.apply()">{{ t('SAVE KEYS') }}</UiButton>
      <span class="key-setup-hint">{{ t('ESC to close') }}</span>
    </div>
    <p class="key-setup-note" data-key-setup-status role="status" aria-live="polite" v-status-text="statusText"></p>
  </aside>
</template>

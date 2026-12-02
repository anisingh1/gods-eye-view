<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { t } from '../../../i18n/index.js';
import { approximatePosition } from '../../distanceText.js';
import { formatCoordinatePair } from '../../coordinateText.js';
import { factFigure, factLabel, factValue, sayWords, useEntityCardStore } from '../../stores/entityCard.js';
import { contextAgeText } from '../../contextTime.js';
import { contextNeedle, contextSearchText, matchesContextSearch } from '../../contextSearch.js';
import { shownLayerName } from '../../layerNames.js';
import { reportingProviderCredit } from '../../../layers/wildlifeSightings/photoText.js';
import UiButton from '../../kit/UiButton.vue';
import UiCloseButton from '../../kit/UiCloseButton.vue';
import UiIcon from '../../kit/UiIcon.vue';
import SpotConditions from './SpotConditions.vue';

const store = useEntityCardStore();
const { card, lost, locationWithheld, tick, away, finding, located } = storeToRefs(store);
const shownTitle = computed(() => sayWords(card.value?.titleWords, card.value?.title));
const position = computed(() => {
  const current = card.value;
  if (locationWithheld.value || !Number.isFinite(current?.lat) || !Number.isFinite(current?.lon)) return '';
  if (current.obscured) return t('Location obscured to a 0.2° cell');
  const text = formatCoordinatePair(current.lat, current.lon);
  return approximatePosition(current) ? `${text} (${t('approximate')})` : text;
});
const status = computed(() => {
  void tick.value;
  const current = card.value;
  if (!current) return null;
  if (finding.value === 'finding') return { tone: 'aged', text: t('Finding it…') };
  if (finding.value === 'none') return { tone: 'lost', text: t('No reading at this time') };
  if (lost.value && located.value) return { tone: 'aged', text: t('Last reading · {age}', { age: contextAgeText(located.value.atMs - located.value.observedAtMs) }) };
  if (lost.value) return { tone: 'lost', text: t('Out of feed · last reading') };
  if (Number.isFinite(current.observedAgeMs)) return {
    tone: current.moving && current.observedAgeMs < 120_000 ? 'live' : 'aged',
    text: current.moving ? t('Live · {age}', { age: contextAgeText(current.observedAgeMs) }) : contextAgeText(current.observedAgeMs),
  };
  return current.moving ? { tone: 'live', text: t('Live') } : null;
});
const tiles = computed(() => (card.value?.headline || []).map((field) => card.value.facts.find((fact) => fact.field === field)).filter(Boolean).slice(0, 3));
const gridFacts = computed(() => {
  const facts = card.value?.facts || [];
  if (contextNeedle.value) return facts.filter((fact) => matchesContextSearch(factLabel(fact), factValue(fact), fact.value));
  const shown = new Set(tiles.value.map((fact) => fact.field));
  return facts.filter((fact) => !shown.has(fact.field) && !(card.value.operator && fact.field === 'operator'));
});
const source = computed(() => { void tick.value; return store.sourceOf(card.value); });
const ageText = computed(() => { void tick.value; const age = card.value?.observedAgeMs; return Number.isFinite(age) ? t('updated {age}', { age: contextAgeText(age) }) : ''; });
const acartiaCredit = computed(() => reportingProviderCredit(card.value?.acartiaProvider));
const failedPhoto = ref('');
const photo = computed(() => {
  const found = card.value?.photo;
  if (!found?.src || found.src === failedPhoto.value) return null;
  const credit = found.licence
    ? found.photographer ? t('Photo: {photographer} · {licence}', found) : t('Photo · {licence}', found)
    : found.photographer ? t('Photo © {photographer}', found) : '';
  return { ...found, credit };
});
const kindLine = computed(() => {
  const current = card.value;
  if (!current) return '';
  const layer = current.layerName || '';
  const plain = (text) => text.toLowerCase().replace(/s\b/g, '');
  const shown = shownLayerName(layer, current.layerId);
  return plain(layer).includes(plain(current.kind)) ? shown : `${t(current.kind)} · ${shown}`;
});
watch(() => card.value?.key, async (key, previous) => {
  if (!key || key === previous) return;
  await nextTick();
  document.getElementById('entity-card')?.closest('[data-rail-scroller]')?.scrollTo({ top: 0, behavior: 'smooth' });
});
</script>

<template>
  <Transition name="entity-card">
    <section v-if="card" id="entity-card" class="entity-card" :aria-label="t('Selected on the map')" :data-layer="card.layerId">
      <div class="entity-hero" :data-hero="photo ? 'photo' : 'none'">
        <a v-if="photo" :key="photo.src" class="entity-hero__layer entity-hero__photo is-shown" :href="photo.link || undefined" target="_blank" rel="noopener">
          <img :src="photo.src" :alt="t('Photo of {name}', { name: shownTitle })" @error="failedPhoto = photo.src" />
          <small v-if="photo.credit">{{ photo.credit }}</small>
        </a>
        <div v-else class="entity-hero__placeholder" :class="{ 'entity-hero__placeholder--bare': !tiles.length }">
          <UiIcon class="entity-hero__glyph" :name="card.icon" :size="null" />
          <div v-if="tiles.length" class="entity-hero__figures">
            <div v-for="fact in tiles" :key="fact.field" class="entity-hero__figure">
              <strong>{{ factFigure(fact).number }}<small v-if="factFigure(fact).unit">{{ factFigure(fact).unit }}</small></strong><span>{{ factLabel(fact) }}</span>
            </div>
          </div>
          <span v-else class="entity-hero__kind">{{ t(card.kind) }}</span>
        </div>
      </div>
      <header class="entity-card__head">
        <UiIcon class="entity-card__icon" :name="card.icon" :size="null" />
        <div class="entity-card__name"><span class="entity-card__kind">{{ kindLine }}</span><h3 class="entity-card__title">{{ shownTitle }}</h3><span v-if="card.operator" class="entity-card__subtitle">{{ card.operator }}</span></div>
        <UiButton v-if="away && card.moving" class="entity-card__find" data-entity-find :label="t('Find it')" :title="t('Find it')" :disabled="finding === 'finding'" @click="store.locate()"><UiIcon name="my_location" :size="null" /></UiButton>
        <UiCloseButton class="entity-card__close" glyph="icon" :label="t('Close card')" :title="t('Close card')" @click="store.clear()" />
      </header>
      <div class="entity-card__meta"><span v-if="status" class="entity-card__status" :class="`entity-card__status--${status.tone}`">{{ status.text }}</span><span v-if="position" class="entity-card__where">{{ position }}</span></div>
      <p v-if="card.description" class="entity-card__description">{{ card.description }}</p>
      <div v-if="card.warnings?.length" class="entity-card__warning" role="alert"><UiIcon name="warning" :size="null" /><span>{{ card.warnings.map((warning, index) => sayWords(card.warningWords?.[index], warning)).join(' · ') }}</span></div>
      <div v-if="photo && tiles.length && !contextNeedle" class="entity-card__tiles" :style="{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }">
        <div v-for="fact in tiles" :key="fact.field" class="entity-card__tile"><span>{{ factLabel(fact) }}</span><strong>{{ factFigure(fact).number }}<small v-if="factFigure(fact).unit">{{ factFigure(fact).unit }}</small></strong></div>
      </div>
      <p v-if="contextNeedle && !gridFacts.length" class="entity-card__no-match">{{ t('Nothing in this item’s details matches “{text}”.', { text: contextSearchText.trim() }) }}</p>
      <section v-if="gridFacts.length" class="entity-card__section">
        <h4>{{ contextNeedle ? t('Matching details') : t('Details') }}</h4>
        <dl class="entity-card__facts"><div v-for="fact in gridFacts" :key="fact.field" class="entity-card__fact" :class="{ 'entity-card__fact--wide': String(factValue(fact) ?? '').length > 18 }"><dt>{{ factLabel(fact) }}</dt><dd>{{ factValue(fact) }}</dd></div></dl>
      </section>
      <p v-if="acartiaCredit" class="entity-card__source">{{ acartiaCredit }} · {{ t('CC BY 4.0') }}</p>
      <div v-if="acartiaCredit || card.observationHref || card.wildlifeViewingGuidance" class="entity-card__attribution-links">
        <a v-if="acartiaCredit" href="https://acartia.io/" target="_blank" rel="noopener noreferrer">{{ t('Acartia') }} ↗</a>
        <a v-if="card.observationHref" :href="card.observationHref" target="_blank" rel="noopener noreferrer">{{ t('iNaturalist') }} ↗</a>
        <a v-if="card.wildlifeViewingGuidance" href="https://www.bewhalewise.org" target="_blank" rel="noopener noreferrer">{{ t('Be Whale Wise') }} ↗</a>
      </div>
      <div v-if="card.links.length" class="entity-card__links"><a v-for="link in card.links" :key="link.kind" :href="link.href" target="_blank" rel="noopener noreferrer">{{ t(link.label) }} ↗</a></div>
      <div class="entity-card__actions">
        <div class="entity-card__action-row"><UiButton class="entity-card__action" @click="store.flyTo()"><UiIcon name="my_location" :size="null" />{{ t('Fly to') }}</UiButton></div>
        <UiButton class="entity-card__action entity-card__action--ask" @click="store.ask()"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>{{ t('Ask Locus about {name}', { name: shownTitle }) }}</UiButton>
      </div>
      <slot />
      <SpotConditions v-if="Number.isFinite(card.lat) && Number.isFinite(card.lon) && !locationWithheld" :key="card.key" :lat="card.lat" :lon="card.lon" :approximate="approximatePosition(card)" :exclude-key="card.key" :settle-km="card.moving ? 25 : 1" />
      <p v-if="source" class="entity-card__source"><span>{{ t('Source') }}</span> {{ source }}<template v-if="ageText"> · {{ ageText }}</template></p>
    </section>
  </Transition>
</template>

<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import { storeToRefs } from 'pinia';
import { t } from '../../i18n/index.js';
import RailPanel from '../rail/RailPanel.vue';
import { vClassToggle } from '../rail/classToggle.js';
import { useBhoteKoshiPanelStore } from '../stores/bhoteKoshiPanel.js';
import { useContextStore } from '../stores/context.js';
import { useDisplayStore } from '../stores/display.js';
import { usePanelChromeStore } from '../stores/panelChrome.js';
import { useEntityCardStore } from '../stores/entityCard.js';
import BhoteKoshiPanel from './panels/BhoteKoshiPanel.vue';
import EntityCard from './panels/EntityCard.vue';
import ViewContext from './panels/ViewContext.vue';
import RadioPanel from './panels/RadioPanel.vue';
import UiButton from '../kit/UiButton.vue';
import UiIcon from '../kit/UiIcon.vue';
import UiSearchField from '../kit/UiSearchField.vue';
import {
  closeContextSearch,
  contextSearchOpen,
  contextSearchText,
} from '../contextSearch.js';

defineProps({
  auxiliaryPanels: { type: Boolean, default: true },
});

// ContextControls presents the nearby sites search and
// publishes them; until it does, the panel shows its initial markup.
const { view: ctx } = storeToRefs(useContextStore());
const { phoneShell } = storeToRefs(useDisplayStore());
// While the Bhote Koshi event is on, its panel is the rail's only content.
const { panel: bhotePanel } = storeToRefs(useBhoteKoshiPanelStore());
// Context is one card for whatever was picked; until something is, it says how.
const entityCards = useEntityCardStore();
const { card: entityCard } = storeToRefs(entityCards);

onMounted(() => {
  const body = globalThis.document?.body;
  if (body && globalThis.MutationObserver) {
    bodyWatch = new MutationObserver(() => {
      railCovered.value = isRailCovered();
      if (docked.value && body.classList.contains('mobile-shell'))
        setDocked(false);
    });
    bodyWatch.observe(body, {
      attributeFilter: ['class', 'data-assistant-docked'],
    });
    railCovered.value = isRailCovered();
  }
  globalThis.document?.addEventListener(
    'visibilitychange',
    updatePageVisibility,
  );
  updatePageVisibility();
});
onBeforeUnmount(() => {
  bodyWatch?.disconnect();
  globalThis.document?.removeEventListener(
    'visibilitychange',
    updatePageVisibility,
  );
  entityCards.setViewContextShown(false, null);
  // A later mount starts as the button says: not expanded, no tab classes.
  setDocked(false);
});

// Search in the header: a field that narrows what Context is showing, the
// selected item's details and every list of what is nearby or in view.
const searchInput = ref(null);
function toggleSearch() {
  if (contextSearchOpen.value) return closeContextSearch();
  contextSearchOpen.value = true;
  void nextTick(() => searchInput.value?.focus());
}
const searchHint = computed(() =>
  entityCard.value
    ? t('Search {name} and nearby', { name: entityCard.value.title })
    : t('Search what is in view'),
);

// Expanded, Context becomes a full-height column over the right edge of the
// screen, with the globe left as it is underneath. It shrinks back when the
// panel closes.
const docked = ref(false);
const { panels: chromePanels } = storeToRefs(usePanelChromeStore());
let bodyWatch = null;
function setDocked(next) {
  docked.value = next;
  const body = globalThis.document?.body;
  body?.classList.toggle('context-docked', next);
}
// These modes hide the rail or its Context panel without changing disclosure.
function isRailCovered() {
  const body = globalThis.document?.body;
  return Boolean(
    body?.classList.contains('recording-mode') ||
    body?.classList.contains('stories-mode') ||
    body?.classList.contains('ui-embed') ||
    body?.dataset.assistantDocked === 'true',
  );
}
const railCovered = ref(isRailCovered());
const pageVisible = ref(globalThis.document?.visibilityState !== 'hidden');
function updatePageVisibility() {
  pageVisible.value = globalThis.document?.visibilityState !== 'hidden';
}
// Only an open panel reads what is picked and in view; closed, it does no work.
const contextOpen = computed(
  () => chromePanels.value['global-context-panel']?.collapsed === false,
);
const inspectorMount = ref(null);
const viewContextPresent = computed(() => !entityCard.value);
const inspectorShown = computed(
  () =>
    inspectorMount.value !== null &&
    contextOpen.value &&
    viewContextPresent.value &&
    pageVisible.value &&
    !railCovered.value &&
    !bhotePanel.value &&
    (!phoneShell.value?.enabled || phoneShell.value.sheet === 'context'),
);
const inspectorTab = ref(null);
let keyboardOrigin = null;
// A keyboard selection puts focus on the card's close button. Closing the
// card returns focus to its row or the Inspector unless another card opened
// or focus moved outside Context.
async function focusKeyboardSelection(rowKey) {
  const cardKey = entityCard.value?.key;
  await nextTick();
  const close = inspectorTab.value?.querySelector('.entity-card__close');
  if (!cardKey || entityCard.value?.key !== cardKey || !close) return;
  keyboardOrigin = { rowKey, cardKey };
  close.focus();
}
watch(
  () => entityCard.value?.key,
  async (key, previous) => {
    const origin = keyboardOrigin;
    if (!origin || key === origin.cardKey) return;
    keyboardOrigin = null;
    if (
      key ||
      previous !== origin.cardKey ||
      !inspectorTab.value?.contains(document.activeElement)
    )
      return;
    await nextTick();
    if (!inspectorShown.value || entityCard.value) return;
    const inspector = inspectorTab.value?.querySelector('.view-context');
    const row = [...(inspector?.querySelectorAll('[data-row-key]') || [])].find(
      (candidate) => candidate.dataset.rowKey === origin.rowKey,
    );
    (row || inspector)?.focus();
  },
);
watch(
  [inspectorShown, inspectorMount],
  ([shown, mountId]) => entityCards.setViewContextShown(shown, mountId),
  { immediate: true, flush: 'sync' },
);
watch(
  () => chromePanels.value['global-context-panel']?.collapsed,
  (collapsed) => {
    if (collapsed && docked.value) setDocked(false);
  },
);
</script>

<template>
  <!-- Global Context is deliberately independent from the left layer accordion. -->
  <aside
    id="right-context-rail"
    class="ui-scroll"
    v-class-toggle="{ 'bhote-event-active': !!bhotePanel }"
  >
    <RailPanel
      v-if="auxiliaryPanels"
      id="weather-panel"
      hidden
      :title="t('WEATHER')"
      sideways
      rail-scroller
    >
      <template #badge
        ><span
          id="weather-panel-count"
          :aria-label="t('Active weather products')"
          >0</span
        ></template
      >
      <div id="weather-panel-body" class="ui-scroll" data-rail-scroller></div>
    </RailPanel>
    <RailPanel
      v-if="auxiliaryPanels"
      id="news-panel"
      hidden
      :title="t('NEWS')"
      sideways
      rail-scroller
    >
      <template #badge
        ><span id="news-panel-count" :aria-label="t('News items in the feed')"
          >0</span
        ></template
      >
      <div id="news-panel-body" class="ui-scroll" data-rail-scroller></div>
    </RailPanel>
    <RailPanel
      v-if="auxiliaryPanels"
      id="recent-imagery-panel"
      hidden
      :title="t('RECENT IMAGERY')"
      sideways
      rail-scroller
    >
      <template #badge
        ><span
          id="recent-imagery-panel-count"
          :aria-label="t('Imagery days in the box')"
        ></span
      ></template>
      <div
        id="recent-imagery-panel-body"
        class="ui-scroll"
        data-rail-scroller
      ></div>
    </RailPanel>
    <RailPanel
      id="global-context-panel"
      start-collapsed
      data-context-tab="view"
      :title="t('CONTEXT')"
      sideways
      scroll
      rail-scroller
    >
      <template #actions>
        <UiButton
          class="context-dock-btn"
          :pressed="Boolean(contextSearchOpen)"
          :aria-label="
            contextSearchOpen
              ? t('Close Context search')
              : t('Search in Context')
          "
          :title="
            contextSearchOpen ? t('Close search') : t('Search in Context')
          "
          @click="toggleSearch"
        >
          <UiIcon name="search" :size="null" />
        </UiButton>
        <UiButton
          class="context-dock-btn"
          :pressed="docked"
          :aria-label="
            docked
              ? t('Shrink Context back to a panel')
              : t('Expand Context to a full-height column')
          "
          :title="docked ? t('Shrink') : t('Expand')"
          @click="setDocked(!docked)"
        >
          <UiIcon
            :name="docked ? 'close_fullscreen' : 'open_in_full'"
            :size="null"
          />
        </UiButton>
      </template>
      <div class="cyber-panel-body ui-scroll" data-rail-scroller>
        <UiSearchField
          v-if="contextSearchOpen"
          ref="searchInput"
          v-model="contextSearchText"
          class="context-search"
          role="search"
          input-class="context-search__input"
          :label="searchHint"
          :placeholder="searchHint"
          autocomplete="off"
          spellcheck="false"
          :clear-label="t('Clear search')"
          clear-class="context-search__clear"
          @escape="closeContextSearch"
        />
        <!-- Sections PanelChrome owns sit outside the Inspector view, which mounts
             only while Context is open: PanelChrome finds collapsible panels once,
             at startup. -->
        <RadioPanel />
        <div class="global-context-actions"> </div>
        <div
          v-if="contextOpen"
          id="context-tab-view"
          ref="inspectorTab"
          role="region"
          :aria-label="t('Inspector')"
          :class="{
            'context-searching': contextSearchOpen && contextSearchText.trim(),
          }"
        >
          <EntityCard />
          <ViewContext
            v-if="viewContextPresent"
            @vue:mounted="inspectorMount = Symbol()"
            @vue:before-unmount="inspectorMount = null"
            @keyboard-selection="focusKeyboardSelection"
          />
        </div>
      </div>
    </RailPanel>
    <BhoteKoshiPanel />
  </aside>
</template>

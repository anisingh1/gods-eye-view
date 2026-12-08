import { inputFor } from '../../input/dispatcher.js';
import {
  RADIO_PREFIX,
  RADIO_PICK_WINDOW_PX,
  RADIO_OVERLAY_SOURCE_ID,
  HORIZON_TICK_MS,
} from './policy.js';

export function createInteraction({
  state: layerState,
  services,
  parts,
  source,
}) {
  const {
    resolvePickId,
    isOwnedByOtherLayer,
    isUnderOtherCard,
    registerPickOwner,
    unregisterPickOwner,
    clickCard,
  } = services.picking;
  const { setOverlaySourceVisible } = services.overlays;

  /**
   * The stations under a click: the pick itself, then one drill through a
   * window around it, which also catches a near miss. Both passes are the
   * click's own, so other layers reading the same click share them.
   * @param {import('../../input/dispatcher.js').ClickEvent} event
   * @returns {string[]}
   */
  function pickedRadioStationsAt(event) {
    if (!event) return [];
    // Another layer's card or label painted on top is that layer's click,
    // read once per click so every layer agrees: no station under it acts.
    if (isUnderOtherCard?.(event, [RADIO_OVERLAY_SOURCE_ID])) return [];
    const card = clickCard(event);
    if (card?.sourceId === RADIO_OVERLAY_SOURCE_ID)
      return (card.entry?.metadata?.stationIds || []).filter((id) => {
        const station = layerState._stationById.get(id);
        return (
          station &&
          parts.categories.stationMatchesRadioCategory(
            station,
            layerState._filter,
          )
        );
      });

    const stationFromPick = (picked) => {
      return parts.rendering.stationIdsFromPick(picked).filter((id) => {
        const station = layerState._stationById.get(id);
        return (
          station &&
          parts.categories.stationMatchesRadioCategory(
            station,
            layerState._filter,
          )
        );
      });
    };
    const primaryPick = event.topHit;
    const primaryStationId = stationFromPick(primaryPick);
    if (primaryStationId.length) return primaryStationId;
    const primaryId = resolvePickId(primaryPick);
    if (primaryId && isOwnedByOtherLayer('radio', primaryId)) return [];

    for (const picked of event.drill(
      16,
      RADIO_PICK_WINDOW_PX,
      RADIO_PICK_WINDOW_PX,
    )) {
      const stationId = stationFromPick(picked);
      if (stationId.length) return stationId;
    }
    return [];
  }

  function radioPresentationAllowed() {
    if (!layerState._managerLifecyclePresentation) return layerState._enabled;
    return (
      layerState._enabled &&
      layerState._managerLifecyclePresentation.lifecycleState === 'enabled' &&
      layerState._managerLifecyclePresentation.enabled &&
      !layerState._managerLifecyclePresentation.uncertain
    );
  }

  function syncRadioLifecyclePresentation() {
    const visible = radioPresentationAllowed();
    parts.rendering.setStationsShown(visible);
    setOverlaySourceVisible(RADIO_OVERLAY_SOURCE_ID, visible);
    if (visible) {
      installInteraction();
      parts.rendering.updateSelectionEntity();
      parts.rendering.updateRenderVisibility();
      parts.rendering.scheduleRadioOverlayPublish();
    } else {
      removeInteraction();
      parts.rendering.removeSelectionEntity();
    }
  }

  function installInteraction() {
    if (!layerState._viewer || layerState._clickSubscription) return;
    registerPickOwner('radio', (id) => id.startsWith(RADIO_PREFIX));
    const viewer = layerState._viewer;
    layerState._clickSubscription = inputFor(viewer).onClick((event) => {
      if (!radioPresentationAllowed()) return;
      const stationIds = pickedRadioStationsAt(event);
      selectRadioStations(stationIds);
    });
    // Polling remains bounded during flights, but a stationary camera no longer
    // rewrites every station's visibility four times per second while voice and
    // audio processing share the main thread.
    layerState._horizonTimer = setInterval(
      () => parts.rendering.updateRenderVisibility({ force: false }),
      HORIZON_TICK_MS,
    );
  }

  function selectRadioStations(ids) {
    if (!radioPresentationAllowed()) return false;
    const stationIds = ids.filter((id) => {
      const station = layerState._stationById.get(id);
      return (
        station &&
        parts.categories.stationMatchesRadioCategory(
          station,
          layerState._filter,
        )
      );
    });
    if (!stationIds.length) return false;
    if (stationIds.length > 1) {
      layerState._stationChoiceIds = [...stationIds];
      parts.presentation.emitState();
      return true;
    }
    const stationId = stationIds[0];
    parts.playback.clearPlayFallback();
    parts.selection.selectRadioStation(stationId, {
      autoplay: true,
      origin: 'user',
    });
    if (typeof document !== 'undefined') {
      document.dispatchEvent(
        new CustomEvent('gev:radio-selected', { detail: { stationId } }),
      );
    }
    return true;
  }

  function removeInteraction() {
    unregisterPickOwner('radio');
    layerState._clickSubscription?.();
    layerState._clickSubscription = null;
    if (layerState._horizonTimer) clearInterval(layerState._horizonTimer);
    layerState._horizonTimer = null;
  }
  return {
    selectRadioStations,
    pickedRadioStationAt: (event) => pickedRadioStationsAt(event)[0] ?? null,
    radioPresentationAllowed,
    syncRadioLifecyclePresentation,
    removeInteraction,
  };
}

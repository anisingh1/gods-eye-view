// Solid chrome that card placement should avoid. It composites above the
// overlay; the host needs no paint mask.
export const WORLD_OVERLAY_OCCLUDER_SELECTORS = Object.freeze([
  '#title-bar',
  '#top-center-actions',
  '#traffic-sync-chip',
  '#left-panel-stack',
  '#right-context-rail',
  '.weather-summary',
  '#pp-toggles',
  '#command-dock',
  '#gev-voice-control',
  '#cesium-credits',
  '#gev-credits',
  '.hud-top-right',
  '.hud-bottom-right',
  '#bhote-koshi-event-panel',
]);

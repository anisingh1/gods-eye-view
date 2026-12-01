/** Features retained in source but unavailable in this app configuration. */
export const DISABLED_LAYER_IDS = Object.freeze([
  'cctv',
  'alpr-cameras',
  'flights',
  'military',
  'local-adsb',
  'ais-live-vessels',
  'satellites',
  'rocket-launches',
  'bikeshare',
  'military-awareness',
]);

export const DISABLED_SOURCE_IDS = Object.freeze([
  'cctv',
  'alpr',
  'flights',
  'military',
  'vessels',
  'satellites',
  'launches',
  'bikeshare',
]);

export const DISABLED_SERVICE_IDS = Object.freeze([
  'cctv',
  'alpr',
  'aircraft',
  'military',
  'vessels',
  'satellites',
  'launches',
  'bikeshare',
]);

const disabledLayers = new Set(DISABLED_LAYER_IDS);
export const APP_VISUAL_STYLES = Object.freeze(['normal']);
const disabledStyles = new Set([
  'retro',
  'surveillance',
  'thermal',
  'anime',
  'noir',
  'crt',
  'nvg',
  'night vision',
  'flir',
]);
export const isStyleEnabledInApp = (style) =>
  !disabledStyles.has(String(style).trim().toLowerCase());
const disabledTools = new Set([
  'set_post_processing',
  'set_hud',
  'set_cyber_sonar',
  'open_stories',
  'select_nearest_aircraft',
  'control_cockpit',
  'control_cctv',
  'track_entity',
  'frame_overhead',
  'set_context_mode',
  'next_iss_pass',
  'next_satellite_pass',
  'satellites_overhead',
  'get_recent_launches',
  'aircraft_in_area',
  'find_aircraft',
  'get_aircraft_info',
  'get_aircraft_track',
  'vessels_in_area',
  'find_vessel',
  'get_vessel_track',
  'find_cctv_cameras',
  'get_cctv_snapshot',
  'find_alpr_cameras',
  'get_bike_share',
  'military_awareness',
]);
const disabledPanels = new Set(['cctv-panel', 'space-missions-panel']);
const disabledKeys = new Set(['aisstream', 'opensky', 'launch-library']);

export const isLayerEnabledInApp = (id) => !disabledLayers.has(id);
export const isToolEnabledInApp = (tool) => !disabledTools.has(tool.name);
export const isProviderEnabledInApp = (key) => !disabledKeys.has(key.id);
export const isLibraryEntryEnabledInApp = (entry) =>
  !entry.id.startsWith('cctv-') && entry.id !== 'amsterdam-traffic-cameras';

export function isSceneEnabledInApp(scene) {
  return [
    scene.layers,
    ...(scene.shots || []).map((shot) => shot.layers),
  ].every((layers) =>
    Object.entries(layers || {}).every(
      ([id, state]) =>
        isLayerEnabledInApp(id) ||
        !(typeof state === 'object' && state !== null ? state.enabled : state),
    ),
  );
}

export function enabledToolServices(services) {
  return Object.fromEntries(
    Object.entries(services).filter(
      ([id]) => !DISABLED_SERVICE_IDS.includes(id),
    ),
  );
}

/** Remove disabled layer choices without mutating reusable tool definitions. */
export function enabledTools(tools) {
  function prune(value) {
    if (Array.isArray(value)) return value.map(prune);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        key === 'properties'
          ? prune(
              Object.fromEntries(
                Object.entries(nested).filter(([name]) => name !== 'follow'),
              ),
            )
          : key === 'enum'
            ? nested.filter(
                (id) =>
                  isLayerEnabledInApp(id) &&
                  isStyleEnabledInApp(id) &&
                  !disabledPanels.has(id),
              )
            : prune(nested),
      ]),
    );
  }
  return tools.filter(isToolEnabledInApp).map((tool) => ({
    ...tool,
    ...(tool.parameters && { parameters: prune(tool.parameters) }),
    ...(tool.inputSchema && { inputSchema: prune(tool.inputSchema) }),
  }));
}

/** Reject stale AI calls and embedded views rather than claiming success. */
export function disabledActionReason(name, args = {}) {
  if (!isToolEnabledInApp({ name }))
    return 'This feature is disabled in this app.';
  function blocked(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some(blocked);
    return Object.entries(value).some(([key, nested]) => {
      if (['layerId', 'targetLayer', 'focusLayer'].includes(key))
        return disabledLayers.has(nested);
      if (key === 'panelId') return disabledPanels.has(nested);
      if (key === 'style') return !isStyleEnabledInApp(nested);
      if (key === 'follow' && nested) return true;
      if (key === 'hudVariant') return nested !== 'minimal';
      if (key === 'hudVisible') return nested !== true;
      if (key === 'hudSonar') return nested !== false;
      if (key === 'hud' && nested && typeof nested === 'object') {
        return (
          (nested.variant != null && nested.variant !== 'minimal') ||
          nested.visible === false ||
          nested.sonar === true
        );
      }
      if (key === 'layers') {
        const ids = Array.isArray(nested) ? nested : Object.keys(nested || {});
        if (ids.some((id) => disabledLayers.has(id))) return true;
      }
      return blocked(nested);
    });
  }
  return blocked(args)
    ? 'The requested feature is disabled in this app.'
    : null;
}

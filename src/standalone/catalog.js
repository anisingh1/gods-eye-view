import { createSurfaceServices } from '../app/surfaceServices.js';
import { createApplicationRequestServices } from '../services/requests.js';
import { createApplicationCatalog } from '../app/constructCatalog.js';
import { createStandaloneLayerSources } from './layerSources.js';
import { DISABLED_SOURCE_IDS, isLayerEnabledInApp } from '../featurePolicy.js';
import { useDisplayStore } from '../ui/stores/display.js';
import { applicationPinia } from '../ui/vueRuntime.js';
export { createStandaloneReferenceSources } from './layerSources.js';

/** Create fresh layer instances using the existing standalone source choices. */
export function createStandaloneCatalog({
  nepalBoundaryResolver,
  sources = {},
  streetLevelProviders,
  signal = new AbortController().signal,
  surface = createSurfaceServices({
    terrainSource: createApplicationRequestServices().terrain,
    signal,
  }),
} = {}) {
  const catalog = createApplicationCatalog({
    nepalBoundaryResolver,
    surface,
    sources: createStandaloneLayerSources({
      ...sources,
      ...Object.fromEntries(DISABLED_SOURCE_IDS.map((id) => [id, null])),
    }),
    streetLevelProviders,
    signal,
    displayParams: () => {
      const models = useDisplayStore(applicationPinia()).models3d;
      return {
        models3d: models?.pressed ?? true,
        models3dMode: models?.mode ?? 'proximity',
      };
    },
    vesselOptions: {
      maxRows: import.meta.env?.VITE_AIS_LIVE_MAX_ROWS,
      maxLabels: import.meta.env?.VITE_AIS_LIVE_LABEL_MAX_ROWS,
    },
  });
  return Object.freeze({
    ...catalog,
    getSourceAvailability: (id) =>
      isLayerEnabledInApp(id)
        ? catalog.getSourceAvailability(id)
        : {
            available: false,
            disabled: true,
            reason: 'This feature is disabled in this app.',
          },
  });
}

// Direct compatibility callers share one catalog; application startup supplies its own.
let compatibilityCatalog;
export function getStandaloneCatalog() {
  return (compatibilityCatalog ||= createStandaloneCatalog());
}

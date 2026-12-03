import { MAP_STACKS } from './catalog.js';
import { photorealUnavailableReason } from './availability.js';
import { keySetupRequirementEnvVars } from '../keySetupCore.mjs';
import { t } from '../i18n/index.js';
import { mapEngine } from './engine.js';
import { MAPTILER_CREDITS } from './streetMaps.js';

/**
 * Select sources and setup guidance without putting provider branches in the
 * controller. Each source builds its imagery and terrain through the
 * `engine` given (the scene's map engine, `engine.js`), else the one the
 * adapter provided for viewers with no renderer, when it is first shown.
 */
export function createDefaultMapSources({
  googleTileset = null,
  cesiumToken = '',
  googleApiKey = '',
  maptilerApiKey = '',
  engine = null,
} = {}) {
  const engineOf = () => engine ?? mapEngine();
  const ionToken = String(cesiumToken || '').trim();
  const hasIon = Boolean(ionToken);
  const hasGoogle = Boolean(String(googleApiKey || '').trim());
  const maptilerKey = String(maptilerApiKey || '').trim();
  const keyAccess = {
    maptiler: Boolean(maptilerKey),
  };
  const terrain = {
    id: hasIon ? 'world' : 'keyless',
    create: hasIon
      ? (request) => engineOf().terrain.world(ionToken, request)
      : (request) => engineOf().terrain.keyless(request),
  };
  return {
    defaultId: googleTileset ? 'photoreal' : 'esri-imagery',
    unknownId: 'photoreal',
    recoveryId: googleTileset ? 'photoreal' : null,
    state: { hasCesiumIonToken: hasIon },
    sources: MAP_STACKS.map((descriptor) => {
      const common = {
        descriptor,
        available: descriptor.requiresKey
          ? keyAccess[descriptor.requiresKey]
          : !descriptor.requiresIon || hasIon,
        // Read when shown, so it follows the locale.
        unavailableReason:
          descriptor.requiresIon || descriptor.requiresKey
            ? () =>
                t('Needs {envVars} — add it in Provider Settings', {
                  envVars: keySetupRequirementEnvVars(
                    descriptor.requiresKey || 'cesium-ion',
                  ),
                })
            : null,
      };
      if (descriptor.kind === 'photoreal')
        return {
          ...common,
          available: Boolean(googleTileset),
          unavailableReason: () =>
            photorealUnavailableReason(hasIon || hasGoogle),
          tileset: googleTileset,
        };
      if (descriptor.kind === 'maptiler')
        return {
          ...common,
          imagery: () => engineOf().imagery.maptiler(maptilerKey),
          terrain,
          credit: MAPTILER_CREDITS,
          tileFailureFallback: {
            id: 'esri-imagery',
            threshold: 2,
            message: t(
              'Map tile requests failed; using Esri Satellite. Check the provider key, access and quota in Provider Settings.',
            ),
          },
        };
      return {
        ...common,
        imagery: () => engineOf().imagery.esri(),
        terrain,
        tileFailureMessage: t(
          'Esri Satellite tile requests failed; check your connection or choose another map source.',
        ),
      };
    }),
  };
}

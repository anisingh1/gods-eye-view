import { TERRAIN_ENTRY } from '../../library/terrainEntry.js';
import { createLibraryTileLayer } from '../../library/layers.js';
import { createLibrarySource } from '../../library/source.js';
import { governorRequestRender } from '../../renderGovernor.js';

export function createApplicationTerrain({
  source = createLibrarySource({ entries: [TERRAIN_ENTRY] }),
  requestRender = governorRequestRender,
} = {}) {
  let maps = null;
  const layer = createLibraryTileLayer(TERRAIN_ENTRY, {
    coreId: 'terrain',
    source,
    requestRender,
    getTileset: () => maps?.getImageryHostTileset?.() ?? null,
    mapStackController: {
      subscribe: (listener) => maps?.subscribe?.(listener),
    },
  });
  return {
    ...layer,
    attachMapStackController(controller) {
      maps = controller;
    },
  };
}

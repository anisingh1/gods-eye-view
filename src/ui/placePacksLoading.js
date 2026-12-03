import { placePacksStatus } from '../data/placeBelow.js';
import { LOADING_NAME_KEYS } from './layerNames.js';

/**
 * The data layers, with the place packs as one more entry while they load
 * or after one would not load, so a batch they join ends LOAD FAILED rather
 * than LOAD COMPLETE.
 */
export function withPlacePacks(
  layers,
  { loading, failed } = placePacksStatus(),
) {
  if (!loading && !failed) return layers;
  return [
    ...layers,
    {
      id: 'place-names',
      name: LOADING_NAME_KEYS['place-names'],
      enabled: true,
      stats: { loading, error: failed ? 'Place names did not load' : null },
    },
  ];
}

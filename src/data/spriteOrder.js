/** Bottom-to-top order of the sprite layers' icon and dot sets. */
export const SPRITE_LAYER_ORDER = Object.freeze([
  'shipwrecks',
  'firms',
  'wildlife-sightings',
  'transit',
  'transit-motion',
  'rail',
  'directions',
]);

/**
 * The draw order (`SetSpec.drawOrder`) a sprite layer's set is made with:
 * its place in `SPRITE_LAYER_ORDER`, counted back from -1, so layers follow the list,
 * whichever layer was turned on first. Every set at the default order, 0
 * (selection highlights, route endpoints and the other
 * overlays), stays over all of them, as it did when the sprite sets were
 * raised to the bottom of the scene. A key not in the list gets 0.
 * @param {string} layerId - Stable sprite-order layer key.
 * @returns {number}
 */
export function spriteDrawOrder(layerId) {
  const index = SPRITE_LAYER_ORDER.indexOf(layerId);
  return index < 0 ? 0 : index - SPRITE_LAYER_ORDER.length;
}

/**
 * Trails draw strictly below every sprite layer in every renderer.
 */
export const TRAIL_DRAW_ORDER = -(SPRITE_LAYER_ORDER.length + 1);

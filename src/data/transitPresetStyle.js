/** Detection-overlay tiers for retained transit modes. */
const TIER_MODES = Object.freeze([
  'bus',
  'trolleybus',
  'tram',
  'cable_tram',
  'subway',
  'monorail',
  'rail',
  'funicular',
  'aerial_lift',
  'ferry',
  'unknown',
]);

/**
 * @param {string} mode
 * @returns {string}
 */
export function transitModeTier(mode) {
  return `transit_${TIER_MODES.includes(mode) ? mode : 'unknown'}`;
}

/** The tier keys carried by the detection color table. */
export const TRANSIT_TIER_KEYS = Object.freeze(
  TIER_MODES.map((mode) => `transit_${mode}`),
);

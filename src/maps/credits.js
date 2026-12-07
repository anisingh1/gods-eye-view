import { creditFromMarkup } from '../render/creditMarkup.js';
import { findCredits } from '../render/rendererOf.js';

/**
 * The credit of the map source actually on screen, including fallback,
 * through the renderer's credits port. Legacy markup is listed in "Data
 * attribution"; plain credit arrays preserve required inline logos and links.
 */
export function createMapCredits(viewer) {
  let offs = [];
  let current = null;
  return {
    show(value) {
      if (value === current) return;
      const credits = findCredits(viewer);
      if (!credits) return;
      for (const off of offs) off();
      const entries = Array.isArray(value)
        ? value
        : value
          ? [{ ...creditFromMarkup(value), inline: false }]
          : [];
      offs = entries.map((entry) => credits.addStatic(entry));
      current = value;
    },
    destroy() {
      this.show(null);
    },
  };
}

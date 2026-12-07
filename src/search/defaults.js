import { createDefaultPlaceSearch } from './defaultPlaceSearch.js';

export { createDefaultPlaceSearch };

// Compatibility for direct module callers. Application composition supplies its own instance.
export const defaultGeospatial = createDefaultPlaceSearch({
  resolveApiKey: () => globalThis.window?.__GOOGLE_MAPS_API_KEY__,
});

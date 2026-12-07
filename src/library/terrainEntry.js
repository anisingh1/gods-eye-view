import manifest from './terrain.json' with { type: 'json' };
import { validateLibraryManifest } from './manifest.js';

const result = validateLibraryManifest(manifest);
if (!result.ok)
  throw new TypeError(`Invalid Terrain source: ${result.errors.join(', ')}`);

/** Internal source for the permanent Terrain layer, not a library entry. */
export const TERRAIN_ENTRY = result.entry;

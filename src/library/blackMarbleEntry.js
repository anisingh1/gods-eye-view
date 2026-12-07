import manifest from './blackMarble.json' with { type: 'json' };
import { validateLibraryManifest } from './manifest.js';

const result = validateLibraryManifest(manifest);
if (!result.ok)
  throw new TypeError(
    `Invalid Black Marble source: ${result.errors.join(', ')}`,
  );

/** Internal Day & Night source, never offered as a standalone library layer. */
export const BLACK_MARBLE_ENTRY = result.entry;

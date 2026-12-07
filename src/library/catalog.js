/**
 * The Data Library catalog: every manifest in `src/library/entries/`.
 *
 * Adding an entry is one JSON file plus one import line here, and a share
 * token in `ledger.json` when the entry can be switched on (datasets and
 * tiles). `npm run library:check` fails when a file, import or token is
 * missing. Manifests are validated when this module loads, so an invalid
 * entry fails the unit suite rather than reaching a page.
 */
import { validateLibraryCatalog } from './manifest.js';
import ledgerRows from './ledger.json' with { type: 'json' };
import bkgTopplusOpen from './entries/bkg-topplus-open.json' with { type: 'json' };
import gbifOccurrenceDensity from './entries/gbif-occurrence-density.json' with { type: 'json' };
import gdacsDisasterAlerts from './entries/gdacs-disaster-alerts.json' with { type: 'json' };
import gvpHoloceneVolcanoes from './entries/gvp-holocene-volcanoes.json' with { type: 'json' };
import imfPortwatchChokepoints from './entries/imf-portwatch-chokepoints.json' with { type: 'json' };
import imfPortwatchDisruptions from './entries/imf-portwatch-disruptions.json' with { type: 'json' };
import jrcSurfaceWater from './entries/jrc-surface-water.json' with { type: 'json' };
import macrostratGeology from './entries/macrostrat-geology.json' with { type: 'json' };
import mapterhornTerrain from './entries/mapterhorn-terrain.json' with { type: 'json' };
import nasaBlackMarble from './entries/nasa-black-marble.json' with { type: 'json' };
import nasaEonetEvents from './entries/nasa-eonet-events.json' with { type: 'json' };
import wriGlobalPowerPlants from './entries/wri-global-power-plants.json' with { type: 'json' };

/** Raw manifests in file-name order; the validated form is below. */
export const LIBRARY_MANIFESTS = Object.freeze([
  bkgTopplusOpen,
  gbifOccurrenceDensity,
  gdacsDisasterAlerts,
  gvpHoloceneVolcanoes,
  imfPortwatchChokepoints,
  imfPortwatchDisruptions,
  jrcSurfaceWater,
  macrostratGeology,
  mapterhornTerrain,
  nasaBlackMarble,
  nasaEonetEvents,
  wriGlobalPowerPlants,
]);

const validated = validateLibraryCatalog(LIBRARY_MANIFESTS);
if (!validated.ok)
  throw new TypeError(
    `Invalid Data Library manifests:\n${validated.errors.join('\n')}`,
  );

/** Validated, frozen entries with defaults filled. */
export const LIBRARY_ENTRIES = Object.freeze(validated.entries);

const BY_ID = new Map(LIBRARY_ENTRIES.map((entry) => [entry.id, entry]));

/** One entry by id, or undefined. */
export function libraryEntry(id) {
  return BY_ID.get(id);
}

/** The share-link ledger rows, `[entryId, token]`, append-only. */
export const LIBRARY_LEDGER = Object.freeze(
  ledgerRows.map((row) => Object.freeze([...row])),
);

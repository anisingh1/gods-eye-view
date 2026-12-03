import { creditFromMarkup } from '../render/creditMarkup.js';
import { findCredits } from '../render/rendererOf.js';

/**
 * Per-layer data attribution registered through the renderer's credits port.
 *
 * Legal requirement (see DATA_SOURCES.md): every third-party data layer this app can
 * display carries its own license and required attribution — ODbL (OSM
 * datacenters/dams, adsb.lol, Overpass roads), CC BY-NC-SA (TeleGeography
 * cables), NASA FIRMS, USGS, City of Austin, Fintraffic (CC BY 4.0),
 * The MIT code license does NOT cover this data.
 *
 * Registered once at init in the "Data attribution" list, not on the map line.
 * That list is the app's attribution surface and DATA_SOURCES.md its index:
 * copy strings verbatim, and add a new source to both.
 */

export const OSM_CREDIT = {
  key: 'openstreetmap',
  html: 'Map and place data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">ODbL</a>)',
};
export const OPENMAPTILES_CREDIT = {
  key: 'openfreemap',
  html: 'Vector tiles: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>',
};

/** Conditional Salish Sea coverage; registered when its sightings first render. */
export const ACARTIA_CREDIT = Object.freeze({
  key: 'acartia',
  html:
    'Wildlife sightings: <a href="https://acartia.io" target="_blank" rel="noopener">Acartia</a> (CC BY 4.0; each provider credited per sighting) · ' +
    '<a href="https://www.bewhalewise.org" target="_blank" rel="noopener">Be Whale Wise</a>',
});

/**
 * Attribution entries. `html` is the credit markup; keep it minimal and
 * link out where DATA_SOURCES.md provides a canonical URL. Order roughly
 * follows DATA_SOURCES.md (live sources, then bundled snapshots).
 * @type {{ key: string, html: string }[]}
 */
export const DATA_CREDITS = [
  {
    key: 'adsblol',
    html:
      'GNSS navigation integrity: ' +
      '<a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> ' +
      '(ODbL 1.0)',
  },
  {
    key: 'usgs',
    html: 'Earthquakes: Data courtesy of the U.S. Geological Survey',
  },
  {
    key: 'openseamap',
    html:
      'Sea marks overlay: ' +
      '<a href="https://www.openseamap.org" target="_blank" rel="noopener">© OpenSeaMap contributors</a> (CC BY-SA 2.0) · ' +
      'Data © OpenStreetMap contributors (ODbL)',
  },
  {
    key: 'opensnowmap',
    html:
      'Ski pistes overlay: ' +
      '<a href="https://www.opensnowmap.org" target="_blank" rel="noopener">© www.opensnowmap.org</a> (CC BY-SA) · ' +
      'Data © OpenStreetMap contributors (ODbL)',
  },
  {
    key: 'nasa-gibs',
    html:
      'Recent imagery: We acknowledge the use of imagery provided by services from ' +
      "NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science " +
      'Data and Information System (ESDIS). ' +
      '<a href="https://gibs.earthdata.nasa.gov" target="_blank" rel="noopener">gibs.earthdata.nasa.gov</a> · ' +
      '<a href="https://lpdaac.usgs.gov/products/hlss30v002/" target="_blank" rel="noopener">HLS product page</a>',
  },
  {
    key: 'wfigs',
    html:
      'Wildfire perimeters: ' +
      '<a href="https://data-nifc.opendata.arcgis.com/" target="_blank" rel="noopener">National Interagency Fire Center (WFIGS)</a>' +
      ' · Incident information: ' +
      '<a href="https://inciweb.wildfire.gov/" target="_blank" rel="noopener">InciWeb</a>',
  },
  {
    key: 'faa-sua',
    html:
      'Prohibited & restricted airspace: ' +
      '<a href="https://adds-faa.opendata.arcgis.com/" target="_blank" rel="noopener">FAA Special Use Airspace</a>' +
      ' (prohibited and restricted zones; informational only)',
  },
  {
    key: 'inaturalist',
    html: 'Wildlife sightings: <a href="https://www.inaturalist.org" target="_blank" rel="noopener">iNaturalist</a> contributors (licences per record; photos credited on each card)',
  },
  OSM_CREDIT,
  OPENMAPTILES_CREDIT,
  {
    key: 'openaq',
    html: 'Air-quality observations: <a href="https://openaq.org/" target="_blank" rel="noopener">OpenAQ</a> and originating networks. The originating network and its licence are named in each station’s details.',
  },
  {
    key: 'eea-aqi-bands',
    html:
      'Air quality. Pollutant bands: ' +
      '<a href="https://airindex.eea.europa.eu/AQI/" target="_blank" rel="noopener">European Air Quality Index (EEA)</a> · CC BY 4.0 · colours adapted by GEV · ' +
      'Carbon monoxide: WHO air quality guidelines',
  },
  {
    key: 'us-aqi',
    html: "US AQI: computed by GEV from station readings with the US EPA's breakpoints and colours; not an official reading.",
  },
  {
    key: 'overture-military-names',
    html: 'Military area names: <a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps Foundation</a> (ODbL)',
  },
  {
    key: 'photon-geocoder',
    html: 'Keyless place search: <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon</a> (komoot)',
  },
  {
    key: 'open-meteo',
    html:
      'Cockpit current conditions: ' +
      '<a href="https://open-meteo.com/en/licence" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a> ' +
      '(CC BY 4.0)',
  },
  {
    key: 'google-news-rss',
    html:
      'Cockpit regional headlines: ' +
      '<a href="https://policies.google.com/terms" target="_blank" rel="noopener">Google News RSS</a> ' +
      '(location-matched article links; publisher terms apply)',
  },
  {
    key: 'gdelt',
    html:
      'Cockpit regional headlines: ' +
      '<a href="https://www.gdeltproject.org/about.html" target="_blank" rel="noopener">GDELT Project</a> ' +
      '(location-matched article links; publisher terms apply)',
  },
  {
    key: 'mapillary',
    html: 'Street Level: imagery © <a href="https://www.mapillary.com" target="_blank" rel="noopener">Mapillary</a> contributors, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>',
  },
  {
    key: 'google-street-view',
    html: 'Street Level: Street View imagery © <a href="https://www.google.com/streetview/" target="_blank" rel="noopener">Google</a>',
  },
  {
    key: 'kartaview',
    html: 'Street Level: imagery © <a href="https://kartaview.org" target="_blank" rel="noopener">KartaView</a> contributors, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>',
  },
  {
    key: 'panoramax',
    html: 'Street Level: imagery © <a href="https://panoramax.fr" target="_blank" rel="noopener">Panoramax</a> contributors, licence per picture',
  },
  {
    key: 'osrm-routing',
    // The service asks for its attribution to carry a "fix the map" link, so
    // a reader who spots a wrong turn can go and correct the data it came from.
    html:
      'Routing (voice routes and Directions): OSRM on the FOSSGIS servers — ' +
      '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">routing.openstreetmap.de</a> · ' +
      '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">fix the map</a>',
  },
  {
    key: 'gtfs-rt',
    html: 'Transit vehicles: operator GTFS-Realtime feeds (each operator is credited below when its vehicles are shown)',
  },
  {
    key: 'rail-gtfs-rt',
    html: 'Trains: operator realtime feeds (each operator is credited below when its trains are shown)',
  },
  {
    key: 'radio-browser',
    html:
      'Internet-radio station directory: ' +
      '<a href="https://www.radio-browser.info/" target="_blank" rel="noopener">Radio Browser</a> ' +
      '(public domain; audio delivered directly by each broadcaster)',
  },
  {
    key: 'reearth-terrain',
    html:
      'Terrain (keyless globe stacks): ' +
      '<a href="https://terrain.reearth.land" target="_blank" rel="noopener">Re:Earth Terrain</a> / ' +
      'Mapterhorn (CC BY 4.0) / EGM2008 (NGA)',
  },
  {
    key: 'weather-noaa',
    html: 'Observed weather: <a href="https://nowcoast.noaa.gov/" target="_blank" rel="noopener">NOAA nowCOAST</a> · NWS/OAR MRMS radar; NESDIS GOES and global satellite partners. <a href="https://oceanservice.noaa.gov/disclaimer.html" target="_blank" rel="noopener">Source disclaimer</a>.',
  },
  {
    key: 'weather-cyclones',
    html: 'Cyclone advisories: <a href="https://www.nhc.noaa.gov/" target="_blank" rel="noopener">NOAA/NWS NHC / CPHC</a> · Atlantic and eastern/central North Pacific; <a href="https://www.metoc.navy.mil/jtwc/jtwc.html" target="_blank" rel="noopener">Joint Typhoon Warning Center</a> · western North Pacific, North Indian Ocean, Southern Hemisphere. The NHC cone is forecast center uncertainty, not storm size.',
  },
  {
    key: 'weather-lightning',
    html: 'Lightning density: NOAA/NWS nowCOAST · derived from Vaisala NLDN/GLD360. <a href="https://ocean.weather.gov/lightning/lightning_pdd.php" target="_blank" rel="noopener">Public derived density product</a>, not raw detections.',
  },
  {
    key: 'wind-gfs',
    html:
      'Wind: resampled NOAA Global Forecast System (GFS) 10 m wind via ' +
      '<a href="https://registry.opendata.aws/noaa-gfs-bdp-pds/" target="_blank" rel="noopener">NOAA Open Data on AWS</a> ' +
      '(U.S. public domain; forecast, not observations)',
  },
  {
    key: 'ecmwf-ifs',
    html:
      'This service is based on data and products of the European Centre for Medium-Range Weather Forecasts (ECMWF). ' +
      '<a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF Open Data</a> · ' +
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. ' +
      'Modified: resampled 10 m IFS forecast vectors and animated display. ' +
      'ECMWF does not accept any liability whatsoever for any error or omission in the data, their availability, or for any loss or damage arising from their use.',
  },
  // ── Bundled snapshots ───────────────────────────────────────────
  {
    key: 'sky-background',
    html:
      'Stars: <a href="https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50" target="_blank" rel="noopener">Yale Bright Star Catalogue</a> ' +
      '(Hoffleit &amp; Warren, via CDS). Milky Way: <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noopener">ESO/S. Brunier</a> ' +
      '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; stars removed, blurred and reprojected)',
  },
  {
    key: 'dams',
    html: 'Dams: Open Infrastructure Map',
  },
  {
    key: 'firms',
    html:
      'Active fires: NASA FIRMS — we acknowledge the use of data and/or imagery ' +
      'from NASA’s Fire Information for Resource Management System ' +
      '(<a href="https://earthdata.nasa.gov/firms" target="_blank" rel="noopener">earthdata.nasa.gov/firms</a>), ' +
      'part of NASA’s Earth Observing System Data and Information System (EOSDIS)',
  },
  {
    key: 's2-ghostmaps',
    html:
      'S2 GhostMaps intel products: S2 Underground © by S2A1, ' +
      '<a href="https://github.com/s2underground/GhostMaps" target="_blank" rel="noopener">github.com/s2underground/GhostMaps</a>, ' +
      'licensed under <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>. ' +
      'Shown as published; reports are S2 assessments, not verified fact.',
  },
  {
    key: 'news',
    html:
      'News: every report is credited to its own publisher and links to the original article; ' +
      'pictures are the publishers’ own, shown from their sites with the publisher named. ' +
      'Places, categories, severity and English headlines are derived automatically, by ' +
      'bundled rules, the news provider or the configured news server, and can be wrong.',
  },
  {
    // GDELT's terms ask for a citation and a link.
    key: 'gdelt-news',
    html:
      'News, Conflicts without a news server: events and page titles from the ' +
      '<a href="https://www.gdeltproject.org/" target="_blank" rel="noopener">GDELT Project</a> ' +
      '(GDELT 2.0 events and GKG; places and categories are machine-coded)',
  },
  {
    // World News API's free plan asks for a visible "World News API" link to
    // its site; always listed, so a free-plan key is never shown without it.
    key: 'worldnewsapi',
    html:
      'News, Local without a news server: headlines from ' +
      '<a href="https://worldnewsapi.com/" target="_blank" rel="noopener">World News API</a>',
  },
  {
    key: 'shipwrecks',
    html:
      'Shipwrecks (Europe): <a href="https://emodnet.ec.europa.eu/en/human-activities" target="_blank" rel="noopener">EMODnet Human Activities</a> ' +
      '(data originator AND-International, compiled from SHOM, Ireland&rsquo;s National Monuments Service, Historic England and the Oxford Roman Economy Project), ' +
      'licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>' +
      ' · Shipwrecks (worldwide): <a href="https://www.wikidata.org/" target="_blank" rel="noopener">Wikidata</a> (CC0)',
  },
  {
    key: 'telegeography',
    html:
      'Submarine cables: © TeleGeography — ' +
      '<a href="https://www.submarinecablemap.com" target="_blank" rel="noopener">submarinecablemap.com</a> ' +
      '(CC BY-NC-SA 3.0 — NonCommercial)',
  },
];

/**
 * Conditional credits — registered via `registerDynamicCredit` only when the
 * corresponding capability actually activates (deliberately NOT part of
 * DATA_CREDITS, which is always-on). TomTom terms require attribution when
 * their flow data is displayed; keyless installs never show it, so the
 * credit only appears once live traffic-flow mode activates.
 * @type {{ key: string, html: string }}
 */
export const TOMTOM_CREDIT = {
  key: 'tomtom',
  html:
    'Traffic flow data © ' +
    '<a href="https://www.tomtom.com" target="_blank" rel="noopener">TomTom</a>',
};

/** Registered when the News layer shows a Liveuamap report (only with
 * LIVEUAMAP_API_KEY set and no news server). */
export const LIVEUAMAP_CREDIT = {
  key: 'liveuamap',
  html:
    'News, Conflicts: mapped reports from ' +
    '<a href="https://liveuamap.com/" target="_blank" rel="noopener">Liveuamap</a>',
};

/** Registered when the first Natural Earth region or state/province outline
 * resolves (public domain — no attribution required; credited as a courtesy). */
export const NATURAL_EARTH_CREDIT = {
  key: 'natural-earth',
  html:
    'Country, state/province and physical region boundaries from ' +
    '<a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a> (public domain)',
};

/** Registered when a name from the bundled Wikidata places packs is first
 * shown (CC0 — no attribution required; credited as a courtesy). */
export const WIKIDATA_PLACES_CREDIT = {
  key: 'wikidata-places',
  html:
    'City, town and village names from ' +
    '<a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a> (CC0)',
};

/** Registered when the first bundled US county or place outline resolves
 * (public domain — credited as a courtesy). */
export const US_CENSUS_CREDIT = {
  key: 'us-census-counties',
  html:
    'US county and place boundaries from the ' +
    '<a href="https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html" target="_blank" rel="noopener">U.S. Census Bureau</a> (public domain)',
};

/** Registered when the first bundled Who's On First neighborhood outline
 * resolves. The link leads to the pack's per-source credits and licences and
 * says how the boundaries were modified. */
export const WOF_CREDIT = {
  key: 'wof-neighborhoods',
  html:
    'Neighborhood boundaries: ' +
    '<a href="https://whosonfirst.org/docs/licenses/" target="_blank" rel="noopener">Who\'s On First</a> and contributors, simplified (' +
    '<a href="https://github.com/bilawalsidhu/gods-eye-view/blob/main/src/data/local_data/wof_neighborhoods/ATTRIBUTION.md" target="_blank" rel="noopener">sources and licences</a>)',
};

/** Registered when a voice place search (a configured Overpass) first shows places. */
export const OSM_PLACES_CREDIT = {
  key: 'osm-places',
  html:
    'Places found by voice: ' +
    '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> ' +
    '(ODbL 1.0)',
};

/**
 * Per-feed transit credit, registered the first time that feed's vehicles
 * render (see `src/data/transitFeeds.js` for the license of each).
 *
 * Two optional registry fields serve licences that ask for more than a name:
 * `sourceUrl` links the attribution to the publisher (Warsaw asks for a link
 * to its API), and `creditDated` adds the UTC date of the data, from the feed
 * header or else the fetch time (Warsaw and Poznań ask for the download or
 * update date). A dated credit is keyed by its date, so a new day registers a
 * new line instead of keeping yesterday's.
 * @param {{ id: string, attribution: string, license: string, licenseUrl: string,
 *   sourceUrl?: string, creditDated?: boolean }} feed
 * @param {{ feedTimestamp?: number|null, fetchedAt?: number|null }} [snapshot]
 *   `feedTimestamp` in epoch seconds, `fetchedAt` in epoch ms.
 * @returns {{ key: string, html: string }}
 */
export function transitFeedCredit(feed, snapshot = null) {
  const escape = (text) =>
    String(text)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const source = feed.sourceUrl
    ? `<a href="${escape(feed.sourceUrl)}" target="_blank" rel="noopener">${escape(feed.attribution)}</a>`
    : escape(feed.attribution);
  const dataMs = Number.isFinite(snapshot?.feedTimestamp)
    ? snapshot.feedTimestamp * 1000
    : snapshot?.fetchedAt;
  const date =
    feed.creditDated === true && Number.isFinite(dataMs) && dataMs > 0
      ? new Date(dataMs).toISOString().slice(0, 10)
      : null;
  return {
    key: date ? `transit-${feed.id}-${date}` : `transit-${feed.id}`,
    html:
      `Transit (${source}${date ? `, data of ${date}` : ''}): ` +
      `<a href="${escape(feed.licenseUrl)}" target="_blank" rel="noopener">${escape(feed.license)}</a>`,
  };
}

/**
 * Per-feed rail credit, registered the first time that feed's trains render
 * (see `src/data/railFeeds.js` for the licence of each).
 * @param {{ id: string, attribution: string, license: string, licenseUrl: string }} feed
 * @returns {{ key: string, html: string }}
 */
export function railFeedCredit(feed) {
  const transit = transitFeedCredit(feed);
  return {
    key: `rail-${feed.id}`,
    html: transit.html.replace(/^Transit \(/, 'Trains ('),
  };
}

/** Registered when the Bhote Koshi event reconstruction activates. */
export const BHOTE_KOSHI_CREDIT = {
  key: 'bhote-koshi-2026',
  html:
    'Bhote Koshi 2026 event imagery and derived reconstruction: ' +
    '<a href="https://vantor.com/company/open-data-program" target="_blank" rel="noopener">Vantor Open Data</a> ' +
    'and <a href="https://github.com/geo-pera/bhotekoshi-2026-reconstruction" target="_blank" rel="noopener">GeoPera</a> ' +
    '(CC BY-NC 4.0); terrain © Re:Earth / Mapterhorn (CC BY 4.0)',
};

/** Registered when the scene-friendly Nepal incident locator activates. */
export const BHOTE_KOSHI_LOCATOR_CREDIT = {
  key: 'bhote-koshi-locator',
  html:
    'Flood corridor derived from the ' +
    '<a href="https://github.com/geo-pera/bhotekoshi-2026-reconstruction/blob/main/vectors/river_centerline.geojson" target="_blank" rel="noopener">GeoPera river centerline</a> ' +
    '(CC BY-NC 4.0)',
};

/** A link, its whole element. */
const LINK = /<a\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/a\s*>/gi;
/**
 * The separators text between two links can break at; it breaks at its
 * last. A semicolon ending a character reference is not one. A full stop
 * after an abbreviation reads as one, so keep "Dr." and "e.g." out of the
 * text between links.
 */
const SEPARATOR = /\s*(?:[,·—–]|(?<!&#?\w+);)\s*|\.\s+|\s+(?=\()/g;

/**
 * A credit's markup as the renderer's credits, one link each: the
 * contract's credit carries one link, so markup with several becomes one
 * credit per link, shown together in order. The text between two links
 * breaks at its last separator (a comma, semicolon, dot or dash, a full
 * stop, or before an opening bracket); closing brackets right after a link
 * stay with it, and a break's comma, semicolon, dot or dash is dropped.
 * @param {string} html
 * @returns {import('../render/contract/credits').Credit[]}
 */
export function creditsFromMarkup(html) {
  const markup = String(html);
  const pieces = [''];
  let at = 0;
  for (const link of markup.matchAll(LINK)) {
    let gap = markup.slice(at, link.index);
    if (at > 0) {
      const close = /^[)\]]*/.exec(gap)[0];
      gap = gap.slice(close.length);
      const cut = [...gap.matchAll(SEPARATOR)].at(-1);
      const before = cut ? gap.slice(0, cut.index) : '';
      const stop = cut && cut[0].trimStart().startsWith('.') ? '.' : '';
      pieces[pieces.length - 1] += close + before + stop;
      pieces.push(cut ? gap.slice(cut.index + cut[0].length) : gap);
    } else pieces[0] += gap;
    pieces[pieces.length - 1] += link[0];
    at = link.index + link[0].length;
  }
  pieces[pieces.length - 1] += markup.slice(at);
  return pieces
    .map((piece) => ({ ...creditFromMarkup(piece), inline: false }))
    .filter((credit) => credit.text);
}

/** Add a data credit to the attribution list through the renderer. */
function addDataCredit(viewer, credit, { catalog = false } = {}) {
  const credits = findCredits(viewer);
  if (!credits) return false;
  for (const one of creditsFromMarkup(credit.html))
    credits.addStatic(catalog ? { ...one, catalog: true } : one);
  return true;
}

/** @type {Set<string>} Keys of dynamic credits already registered this session. */
const _dynamicCreditKeys = new Set();

/**
 * Register a conditional credit at the moment its data source activates.
 * Idempotent per `credit.key`; lands in the active section of the Sources
 * list through the renderer's credits port.
 * @param {object} viewer — the scene object the renderer is bound to
 * @param {{ key: string, html: string }} credit — e.g. `TOMTOM_CREDIT`
 * @returns {boolean} True when the credit is (now) registered.
 */
export function registerDynamicCredit(viewer, credit) {
  if (!viewer || !credit?.key || !credit?.html) return false;
  if (_dynamicCreditKeys.has(credit.key)) return Boolean(findCredits(viewer));
  if (!addDataCredit(viewer, credit)) return false;
  _dynamicCreditKeys.add(credit.key);
  return true;
}

/**
 * Register every per-layer data credit through the renderer's credits
 * port. Safe to call once at init. Credits are static catalog entries
 * listed under "All sources", not on the map's credit line.
 * @param {object} viewer — the scene object the renderer is bound to
 */
export function registerDataCredits(viewer, credits = DATA_CREDITS) {
  if (!viewer) return;
  for (const credit of credits)
    addDataCredit(viewer, credit, { catalog: true });
}

/** The credits registered under each replaceable key: viewer, markup, and their removers. */
const _replaceableCredits = new WeakMap();
/**
 * Register `credit`, replacing what an earlier call registered under its
 * key (a source whose wording changes, such as a model run's year).
 * @returns {boolean} True when the credit is (now) registered.
 */
export function replaceDynamicCredit(viewer, credit) {
  if (!viewer || !credit?.key || !credit?.html) return false;
  const credits = findCredits(viewer);
  if (!credits) return false;
  let byKey = _replaceableCredits.get(viewer);
  if (!byKey) {
    byKey = new Map();
    _replaceableCredits.set(viewer, byKey);
  }
  const held = byKey.get(credit.key);
  if (held?.html === credit.html) return true;
  if (held) for (const off of held.offs) off?.();
  const offs = creditsFromMarkup(credit.html).map((one) =>
    credits.addStatic(one),
  );
  byKey.set(credit.key, { html: credit.html, offs });
  return true;
}

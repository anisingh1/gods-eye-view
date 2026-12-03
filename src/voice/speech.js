/**
 * Voice result envelope: what a tool result should SAY and what it should
 * SHOW, composed by code rather than by prompt prose.
 *
 *   { say, display, referents?, schedule? }
 *
 * - `say` is one short spoken line (≤25 words, numbers verbatim). Material
 *   caveats are folded in as one or two words ("stale", "feed unavailable").
 *   `null` means the model continues naturally with nothing extra to say.
 * - `display` is for the voice card and is never read aloud unless the user
 *   asks why, how sure, or which source.
 * - `referents` number the things the card lists, so "the second one" can
 *   resolve later.
 * - `schedule` is `speak` (default) or `silent` (a lookup the model uses to
 *   continue, not something to read back).
 *
 * Builders are small pure functions keyed by tool name. Tools without one are
 * returned unchanged.
 *
 * Only `display` and plan/progress labels are UI text (t()). `say`,
 * `identityLine`, spoken progress lines and the tool result stay English for
 * the model; the card shows them through the shown* helpers.
 */

import { voiceLayer } from './layerManifest.js';
import {
  formatDate,
  getLocale,
  msg,
  t,
  tn,
  translateKnown,
} from '../i18n/index.js';
import {
  layerNameForId,
  shownLayerName,
  sourceLabel,
} from '../ui/layerNames.js';
import { localizePlaceName } from '../ui/placeNames.js';
import { CITY_POIS } from '../cityPois.js';
import { formatQuantity } from '../ui/unitLabels.js';

const LAYER_NOUNS = Object.freeze({
  earthquakes: 'earthquakes',
  'local-firms': 'fires',
  'osm-places': 'places',
});

export const MAX_ANALYST_HEADLINE = 64;

export function analystNounFor(layerKeys) {
  const keys = [...new Set((layerKeys || []).filter(Boolean))];

  if (keys.length !== 1) return 'results';
  const key = keys[0];
  return LAYER_NOUNS[key] || voiceLayer(key)?.aliases?.[0] || 'results';
}

/** The count/scope headline shared by the analyst card and spoken answer. */
export function analystHeadline(result) {
  const keys = (result?.coverage?.layersQueried || []).map(
    (layer) => layer.layerKey,
  );
  const count = Number(result?.count) || 0;
  const floor = result?.complete === false ? 'At least ' : '';
  return spokenLabel(
    `${floor}${count.toLocaleString('en-US')} ${analystNounFor(keys)} ${result?.scopeLabel || ''}`,
    MAX_ANALYST_HEADLINE,
  );
}

/** Feed states that change what a spoken answer means. */
const MATERIAL_FEED_TAGS = Object.freeze({
  stale: 'stale',
  degraded: 'degraded',
  unavailable: 'feed unavailable',
});

const MAX_LABEL = 48;

/**
 * Collapse whitespace and bound a label. Other characters stay: the card keeps
 * the bidi isolates of a right-to-left headline.
 */
export function boundedLabel(value, max) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Collapse whitespace and control characters, and bound a spoken label. */
export function spokenLabel(value, max = MAX_LABEL) {
  return boundedLabel(
    String(value ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' '),
    max,
  );
}

function listPhrase(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

function roundedKm(km) {
  const value = Number(km);
  if (!Number.isFinite(value)) return null;
  return value < 10 ? Number(value.toFixed(1)) : Math.round(value);
}

/** The card's distance, in the active language: "2,5 км". */
function shownKm(km) {
  const value = roundedKm(km);
  return value === null ? null : formatQuantity(value, 'km');
}

/** Sources as the card lists them. */
function shownSources(source) {
  return source ? [{ label: sourceLabel(source) }] : [];
}
const FIRE_LABEL = /^Fire · FRP (\S+) MW$/;

/** An entity label as the card shows it, in the active language. */
export function shownEntityLabel(label) {
  const fire = FIRE_LABEL.exec(label ?? '');
  return fire ? t('Fire · FRP {frp} MW', { frp: fire[1] }) : label;
}

/*
 * Tool errors stay English in the result (the model reads them). The card
 * translates the known ones; the English must match gevActions exactly.
 */
const KNOWN_ERRORS = new Map(
  [
    msg('Could not enable the requested layer'),
    msg('Could not disable the requested layer'),
    msg('Radio layer unavailable'),
    msg('Camera navigation is unavailable in the current view'),
    msg('Camera navigation policy unavailable'),

    msg('Could not arrive at the requested place'),

    // show_street_level
    msg('Latitude must be within ±90° and longitude within ±180°'),
    msg('Street Level is unavailable'),
    msg('No street-level imagery source is configured'),
    msg('Street Level could not be enabled'),
    msg('Street Level changed while it looked for imagery'),
    msg('Aim the view at a street'),
  ].map((text) => [text, text]),
);

/** The imagery filters an empty street-level result names, as its chips say them. */
function shownImageryFilters(label) {
  return [
    label.includes('360°') ? '360°' : null,
    label.includes('flat-photo') ? t('FLAT') : null,
    label.includes('SINCE') ? t('SINCE') : null,
  ]
    .filter(Boolean)
    .join(', ');
}

const ERROR_PATTERNS = [
  [
    /^(.+) is enabled, but its destination refresh did not complete$/,
    ([, layer]) =>
      t('{layer} is enabled, but its destination refresh did not complete', {
        layer: shownLayerName(layer),
      }),
  ],
  [
    /^(.+) is enabled, but (.+) is unavailable$/,
    ([, layer, source]) =>
      t('{layer} is enabled, but {source} is unavailable', {
        layer: shownLayerName(layer),
        source: sourceLabel(source),
      }),
  ],
  [
    /^Could not arrive at (.+)$/,
    ([, place]) =>
      t('Could not arrive at {place}', { place: localizePlaceName(place) }),
  ],
  [
    /^(.+) is no longer loaded$/,
    ([, name]) => t('{name} is no longer loaded', { name }),
  ],
  [
    /^Unknown target layer: (.*)$/,
    ([, target]) => t('Unknown target layer: {target}', { target }),
  ],
  // show_street_level: the filter clause first, around the reason it extends.
  [
    /^(.+) with the (.+ filters?) on$/,
    ([, reason, filters]) =>
      t('{reason} (filters on: {filters})', {
        reason: shownError(reason),
        filters: shownImageryFilters(filters),
      }),
  ],
  [
    /^(.+) is not a street-level imagery source here$/,
    ([, source]) =>
      t('{source} is not a street-level imagery source here', { source }),
  ],
  [
    /^(.+) needs its key$/,
    ([, source]) =>
      t('{source} needs its key', { source: translateKnown(source) }),
  ],
  [
    /^(.+) needs the (.+) map, which is not available$/,
    ([, source, map]) =>
      t('{source} needs the {map} map, which is not available', {
        source: translateKnown(source),
        map: map === 'photoreal' ? 'Google 3D' : map,
      }),
  ],
  [
    /^(.+) could not be switched on$/,
    ([, source]) =>
      t('{source} could not be switched on', {
        source: translateKnown(source),
      }),
  ],
  [
    /^(.+) is not available on this map$/,
    ([, source]) =>
      t('{source} is not available on this map', {
        source: translateKnown(source),
      }),
  ],
  [
    /^(.+) imagery could not be opened$/,
    ([, source]) =>
      t('{source} imagery could not be opened', {
        source: translateKnown(source),
      }),
  ],
  [
    /^(.+) has no position to look for imagery at$/,
    ([, place]) =>
      t('{place} has no position to look for imagery at', {
        place: localizePlaceName(place),
      }),
  ],
  [
    /^No (.+) imagery near (.+)$/,
    ([, source, place]) =>
      t('No {source} imagery near {place}', {
        source: translateKnown(source),
        place: localizePlaceName(place),
      }),
  ],
];

/** A tool error as the card shows it. */
function shownError(error) {
  if (typeof error !== 'string' || !error) return null;
  const known = KNOWN_ERRORS.get(error);
  if (known) return t(known);
  for (const [pattern, show] of ERROR_PATTERNS) {
    const match = pattern.exec(error);
    const shown = match ? show(match) : null;
    if (shown) return shown;
  }
  return translateKnown(error);
}

// The card wraps a failed result's lines rather than cutting them: a
// translated error runs longer than the English (voiceCardPresentation).
function errorLines(result) {
  return [shownError(result?.error)].filter(Boolean);
}

function sentence(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function feedTag(state) {
  return MATERIAL_FEED_TAGS[state] || null;
}

/** Feed states as the card shows them; the state values stay English. */
const FEED_STATE_LABELS = Object.freeze({
  nominal: msg('nominal'),
  loading: msg('loading'),
  degraded: msg('degraded'),
  stale: msg('stale'),
  partial: msg('partial'),
  fallback: msg('fallback'),
  unavailable: msg('unavailable'),
});

function feedStateLabel(state) {
  const key = FEED_STATE_LABELS[state];
  return key ? t(key) : state;
}

/** A feed chip only when the state is worth seeing; nominal is the default. */
function feedChips(state) {
  return state && state !== 'nominal' ? [{ label: feedStateLabel(state) }] : [];
}

/** '{label} on' / '{label} off' as the card shows it. */
function switchedTitle(label, on) {
  return on ? t('{label} on', { label }) : t('{label} off', { label });
}

/** Two shown items joined, or the one item. */
function shownPair(items) {
  return items.length === 2
    ? t('{first} and {second}', { first: items[0], second: items[1] })
    : items[0] || '';
}

/** A preset city id (`sf`, `nyc`) as its English name; any other value unchanged. */
function presetPlaceName(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return Object.hasOwn(CITY_POIS, id) ? CITY_POIS[id].name : value;
}

// A place as the card shows it: a preset city in the interface language,
// whether the call named it ("Tokyo") or gave its id ("tokyo", "nyc").
function shownPlace(value, max) {
  return localizePlaceName(displayName(presetPlaceName(value), max));
}

/** Ids such as `austin` or `local-firms` read as names on screen. */
function displayName(value, max) {
  const label = spokenLabel(value, max);
  return /^[a-z0-9-]+$/.test(label)
    ? label
        .split('-')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')
    : label;
}

function layerLabel(result) {
  return spokenLabel(result?.label || result?.layerId || 'Layer');
}

/** The layer as the card names it, in the active language. */
function shownLayerLabel(result) {
  const name = shownLayerName(result?.label, result?.layerId);
  return spokenLabel(name || t('Layer'));
}

/* ---------------- per-tool builders ---------------- */

function setLayerVisibility(result, args = {}) {
  const label = layerLabel(result);
  if (result?.cancelled) return null;
  if (!result?.ok) {
    const wanted = args.enabled === false ? 'off' : 'on';
    return {
      say: `Couldn't turn ${wanted} ${label}.`,
      display: { title: shownLayerLabel(result), lines: errorLines(result) },
    };
  }
  const on = result.enabled !== false;
  const tag = on ? feedTag(result.feedState) : null;
  const say =
    tag === 'feed unavailable'
      ? `${label} on, but its feed is unavailable.`
      : sentence(`${label} ${on ? 'on' : 'off'}${tag ? `, ${tag}` : ''}`);
  return {
    say,
    display: {
      title: switchedTitle(shownLayerLabel(result), on),
      chips: on ? feedChips(result.feedState) : [],
      sources: shownSources(result.source),
    },
  };
}

function flyToLocation(result) {
  const label = spokenLabel(result?.label || result?.query || 'there');
  const title =
    spokenLabel(localizePlaceName(result?.label || result?.query)) ||
    t('there');
  if (result?.cancelled) return null;
  if (!result?.ok) {
    return {
      say: sentence(`Couldn't find ${label}`),
      display: { title, lines: errorLines(result) },
    };
  }
  return {
    say: sentence(result.arrived ? `Over ${label}` : `Flying to ${label}`),
    display: {
      title,
      lines: result.rangeM
        ? [
            t('Camera range {range}', {
              range: shownKm(result.rangeM / 1000),
            }),
          ]
        : [],
    },
  };
}

/** Month and year an image was captured, or ''. */
function capturedMonth(capturedAt) {
  const ms = Number(capturedAt);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  try {
    // Dates are UTC months (Google: the first of the month).
    return formatDate(new Date(ms), {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return '';
  }
}

function showStreetLevel(result) {
  // `location` is the flight's own result on a failed flight; its label is
  // the place, never the object.
  const place = spokenLabel(
    result?.label ||
      (typeof result?.location === 'string'
        ? result.location
        : result?.location?.label) ||
      'there',
  );
  const source = spokenLabel(result?.providerName || 'Street Level');
  // The card in the interface language; the spoken line stays English.
  const shownSource = result?.providerName
    ? spokenLabel(result.providerName)
    : t('Street Level');
  // The view centre is a phrase, not a place name: the card says it in the
  // interface language.
  const shown = result?.atViewCentre
    ? t('the view centre')
    : spokenLabel(localizePlaceName(result?.label || '')) || place;
  if (result?.cancelled) return null;
  if (!result?.ok) {
    let say;
    if (result?.stage === 'location') say = `Couldn't find ${place}.`;
    else if (result?.stage === 'map')
      say = `${source} needs the Google 3D map, which isn't available.`;
    else if (result?.stage === 'key')
      say = result?.keyRejected
        ? `${source} refused its key.`
        : `${source} needs its key.`;
    else if (result?.stage === 'layer') say = "Couldn't turn on Street Level.";
    else if (result?.stage === 'view')
      say = 'Street-level photos are hidden in this view. Leave it first.';
    else if (result?.stage === 'imagery' && result?.aim === 'sky')
      say = 'Aim the middle of the view at a street first.';
    else if (result?.stage === 'imagery' && result?.filter?.label)
      say = `No ${source} imagery near ${place} with the ${result.filter.label} on.`;
    else if (result?.stage === 'imagery' && result?.noImagery === true)
      say = `No ${source} imagery near ${place}.`;
    // A service or viewer failure is not missing coverage.
    else if (result?.stage === 'imagery')
      say = `${source} could not open imagery near ${place}.`;
    else say = `Couldn't open ${source}.`;
    return {
      say,
      display: {
        title: shownSource,
        lines: errorLines(result),
        sources: [],
      },
    };
  }
  if (result.armed === true)
    return {
      say: sentence(`${source} is ready at ${place}: press OPEN to load it`),
      display: {
        title: shownSource,
        lines: [shown, t('Press OPEN to load the photo')],
        sources: [{ label: shownSource }],
      },
    };
  const title = spokenLabel(result.title || '', 60);
  const month = capturedMonth(result.capturedAt);
  return {
    say: sentence(`${source} at ${title || place}`),
    display: {
      title: shownSource,
      lines: [
        title || shown,
        month ? t('Captured {month}', { month }) : null,
      ].filter(Boolean),
      sources: [{ label: shownSource }],
    },
  };
}
function getEntityContext(result) {
  const selected = result?.selected;
  if (!result?.ok || !selected) return null;
  const title = spokenLabel(selected.name || selected.id || 'Selection');
  return {
    say: null,
    display: {
      title: spokenLabel(shownEntityLabel(title)),
      lines: [
        selected.layerName
          ? shownLayerName(selected.layerName, selected.layerId)
          : null,
      ].filter(Boolean),
      sources: shownSources(selected.source),
    },
  };
}

function getCurrentViewState(result) {
  if (!result?.ok) return null;
  const heightM = Number(result.camera?.heightM);
  const metres = Math.round(heightM);
  const height = Number.isFinite(heightM)
    ? metres >= 1000
      ? `${Math.round(heightM / 1000).toLocaleString('en-US')} km up`
      : `${metres} m up`
    : null;
  const layers = Array.isArray(result.layers) ? result.layers : [];
  const enabled = layers.filter((layer) => layer.enabled !== false);
  const names = enabled.map((layer) => spokenLabel(layer.name || layer.id, 24));
  const tagged = enabled
    .filter((layer) => feedTag(layer.feedState))
    .map(
      (layer) =>
        `${spokenLabel(layer.name || layer.id, 24)} ${feedTag(layer.feedState)}`,
    );
  const style = spokenLabel(result.style || 'normal', 20);
  const parts = [
    height ? `Camera ${height}` : null,
    `${style} style`,
    names.length
      ? `${listPhrase(names.slice(0, 4))}${names.length > 4 ? ` and ${names.length - 4} more` : ''} on`
      : 'no layers on',
    tagged.length ? listPhrase(tagged.slice(0, 2)) : null,
  ];
  return {
    say: parts
      .filter(Boolean)
      .map((part) => sentence(part[0].toUpperCase() + part.slice(1)))
      .join(' '),
    display: {
      title: t('View state'),
      lines: enabled.map(
        (layer) =>
          `${spokenLabel(shownLayerName(layer.name, layer.id), 32)} · ${layer.count ?? 0} · ${feedStateLabel(layer.feedState || 'nominal')}`,
      ),
    },
    schedule: 'silent',
  };
}

function annotateMap(result) {
  const failed = (
    Array.isArray(result?.failedLabels) ? result.failedLabels : []
  )
    .map((label) => spokenLabel(label, 40))
    .filter(Boolean);
  const drawn = (Array.isArray(result?.items) ? result.items : []).filter(
    (item) => item?.ok,
  );
  const referents = drawn.map((item, index) => ({
    n: index + 1,
    id: item.id || null,
    label: spokenLabel(item.label || item.target || `Mark ${index + 1}`),
    latitude: item.latitude,
    longitude: item.longitude,
  }));
  const parts = [];
  if (failed.length)
    parts.push(`Couldn't place ${listPhrase(failed.slice(0, 3))}.`);
  if (result?.ok && result.routeFallback)
    parts.push('That line is straight-line distance, not a street route.');
  if (result?.capped) parts.push('The map is full. Clear it first?');
  return {
    // Successful marks are not announced; the model keeps explaining.
    say: parts.length ? parts.join(' ') : null,
    display: {
      title: result?.ok
        ? tn(drawn.length, 'Marked {count} place', 'Marked {count} places')
        : t('Nothing marked'),
      // The numbered referents list the marks; lines stay for extra facts.
      lines: [],
      notes: [
        ...(failed.length
          ? [t('Not found: {places}', { places: failed.join(', ') })]
          : []),
        ...(result?.outlinePending ? [t('Tracing outlines')] : []),
      ],
    },
    referents,
  };
}

function analystQuery(result) {
  if (!result?.ok || result.cancelled) return null;
  const headline = analystHeadline(result);
  const state =
    result.feedState ||
    result.feedProvenance?.overall ||
    result.coverage?.feedProvenance?.overall;
  const tag = feedTag(state);
  const scope = spokenLabel(result.scopeLabel || '', 96);
  const answer =
    tag === 'feed unavailable'
      ? sentence(
          `Feed unavailable${scope ? ` ${scope}` : ''}; no authoritative count${result.complete === false ? ', retained coverage is a lower bound' : ''}`,
        )
      : sentence(`${headline}${tag ? `, ${tag}` : ''}`);
  const unanswered = (Array.isArray(result.unanswered) ? result.unanswered : [])
    .map((layer) => spokenLabel(layer, 24))
    .filter(Boolean);
  const missing = unanswered.length
    ? `Partial; ${listPhrase(unanswered.slice(0, 2))}${unanswered.length > 2 ? ` and ${unanswered.length - 2} more` : ''} not answered.`
    : 'Partial answer.';
  return {
    say: `${answer}${result.partial ? ` ${missing}` : ''}`,
  };
}

/** Default builders by tool name. */
export const SPEECH_BUILDERS = Object.freeze({
  set_layer_visibility: setLayerVisibility,
  fly_to_location: flyToLocation,
  show_street_level: showStreetLevel,
  get_entity_context: getEntityContext,
  get_current_view_state: getCurrentViewState,
  annotate_map: annotateMap,
  analyst_query: analystQuery,
});

/**
 * Attach `say`/`display`/`referents`/`schedule` to a tool result. A result that
 * has no builder, is not an object, or makes its builder throw is returned
 * unchanged, so speech composition can never break an action.
 */
export function attachVoiceResult(
  name,
  result,
  args = {},
  builders = SPEECH_BUILDERS,
) {
  const builder = builders?.[name];
  if (typeof builder !== 'function' || !result || typeof result !== 'object')
    return result;
  let envelope;
  try {
    envelope = builder(result, args);
  } catch {
    return result;
  }
  if (!envelope) return result;
  const out = { ...result };
  if ('say' in envelope) out.say = envelope.say ?? null;
  if (envelope.identityLine) out.identityLine = envelope.identityLine;
  if (envelope.display) out.display = envelope.display;
  if (envelope.referents?.length) out.referents = envelope.referents;
  if (envelope.schedule) out.schedule = envelope.schedule;
  return out;
}

/* ---------------- plan steps and progress lines ---------------- */

function annotationTargets(args) {
  const list = Array.isArray(args?.annotations) ? args.annotations : [];
  return list
    .map((spec) =>
      spokenLabel(
        spec?.label ||
          spec?.target ||
          spec?.points
            ?.map((point) => point?.target)
            .filter(Boolean)
            .join(' → '),
        40,
      ),
    )
    .filter(Boolean);
}

/** Street-level sources as a plan step names them. */
const STREET_LEVEL_SOURCE_NAMES = Object.freeze({
  google: 'Street View',
  mapillary: 'Mapillary',
  kartaview: 'KartaView',
  panoramax: 'Panoramax',
});

// Plan-step labels for the other tools in actionSchemas. A tool missing here
// shows its raw name in English only.
const STEP_TITLES = Object.freeze({
  zoom_to_globe: msg('Zoom out to globe'),
  show_data_layers_menu: msg('Open data layers'),
  set_panel_open: msg('Open or close a panel'),
  set_voice_inactivity_timeout: msg('Voice inactivity timeout'),
  set_detection: msg('Adjust detection overlay'),
  set_map_stack: msg('Change map stack'),
  control_scene: msg('Control scene'),
  control_radio: msg('Control radio'),
  clear_annotations: msg('Clear marks'),
  move_camera: msg('Move camera'),
  fly_route: msg('Fly route'),
  analyst_query: msg('Analyst query'),
});

/** A short on-screen label for one tool call in the voice card's plan. */
export function planStepLabel(name, args = {}) {
  if (Object.hasOwn(STEP_TITLES, name)) return t(STEP_TITLES[name]);
  switch (name) {
    case 'annotate_map': {
      const targets = annotationTargets(args);
      if (!targets.length) return t('Mark the map');
      const shown = shownPair(targets.slice(0, 2));
      return targets.length > 2
        ? t('Mark {targets} +{more}', {
            targets: shown,
            more: targets.length - 2,
          })
        : t('Mark {targets}', { targets: shown });
    }
    case 'fly_to_location': {
      const place = args.query || args.locationId;
      return place
        ? t('Fly to {place}', { place: shownPlace(place, 40) })
        : t('Fly to Location');
    }

    case 'show_street_level': {
      const source = STREET_LEVEL_SOURCE_NAMES[args.provider];
      const query = String(args.query || '').trim();
      // A pointed or numbered thing is found later (deixis): no place yet.
      if (query.toLowerCase() === 'pointer' || args.referent != null)
        return source || t('Street Level');
      // "This spot" and "the view centre" are phrases, not place names:
      // each is a message of its own, worded in the grammar of the language.
      if (query) {
        const place = shownPlace(query, 32);
        return source
          ? t('{source} at {place}', { source, place })
          : t('Street level at {place}', { place });
      }
      // Coordinates count only as a pair, as show_street_level reads them.
      if (args.latitude != null && args.longitude != null)
        return source
          ? t('{source} at this spot', { source })
          : t('Street level at this spot');
      return source
        ? t('{source} at the view centre', { source })
        : t('Street level at the view centre');
    }
    case 'set_layer_visibility': {
      const on = args.enabled !== false;
      const label =
        layerNameForId(args.layerId) ||
        (args.layerId ? displayName(args.layerId, 32) : '');
      // "Layer" alone is a noun the languages inflect the state for.
      if (!label) return on ? t('Layer on') : t('Layer off');
      return switchedTitle(label, on);
    }
    case 'adjust_camera_zoom':
      return args.direction === 'out' ? t('Zoom out') : t('Zoom in');
    case 'get_entity_context':
      return t('Read the view');
    case 'get_current_view_state':
      return t('Check view state');

    case 'resolve_area': {
      const place = args.query
        ? shownPlace(args.query, args.around ? 32 : 36)
        : '';
      if (args.around)
        return place
          ? t('Area around {place}', { place })
          : t('Area around landmark');
      if (args.draw)
        return place ? t('Outline {place}', { place }) : t('Outline area');
      return place ? t('Find {place}', { place }) : t('Find area');
    }
    case 'find_imagery':
      return t('Find recent imagery');
    case 'osm_query':
      return args.what
        ? t('Find {what}', { what: spokenLabel(args.what, 32) })
        : t('Find places');
    default:
      // A tool with no label: its name in English, "Action" elsewhere.
      return getLocale() === 'en'
        ? spokenLabel(String(name || 'Action').replace(/_/g, ' '), 40)
        : t('Action');
  }
}

/**
 * The spoken subject of a tool call for "Still working on …", or '' when the
 * call has no natural one.
 */
export function narrationLabel(name, args = {}) {
  switch (name) {
    case 'annotate_map':
      return annotationTargets(args)[0] || '';
    case 'fly_to_location':
      return displayName(
        presetPlaceName(args.query || args.locationId || ''),
        32,
      );

    case 'show_street_level':
      return shownPlace(args.query || '', 32);
    case 'resolve_area':
      return displayName(args.query || '', 32);
    case 'find_imagery':
      return 'the imagery';
    case 'osm_query':
      return spokenLabel(args.what || '', 32);
    default:
      return '';
  }
}

/** The place show_street_level reports when it names none. */
export const VIEW_CENTRE_LABEL = 'the view centre';

/** On-screen labels for progress steps. */
const STEP_LABELS = Object.freeze({
  resolve: msg('Finding places'),
  outline: msg('Tracing outline'),
  search: msg('Looking up place'),
  fly: msg('Flying'),
  layer: msg('Turning on layer'),

  map: msg('Switching map'),
  imagery: msg('Opening imagery'),
  draw: msg('Drawing outline'),
  catalog: msg('Searching imagery catalog'),
  drape: msg('Loading imagery'),
  osm: msg('Searching OpenStreetMap'),
});

/** On-screen label for a progress step. */
export function progressStepLabel(step, label) {
  const base = STEP_LABELS[step]
    ? t(STEP_LABELS[step])
    : step
      ? spokenLabel(step, 24)
      : t('Working');
  // The join is a catalog string so each language spaces its colon. The
  // view centre is a phrase show_street_level reports in English, not a name.
  const state =
    label === VIEW_CENTRE_LABEL ? t('the view centre') : spokenLabel(label, 32);
  return label ? t('{name}: {state}', { name: base, state }) : base;
}

/**
 * Spoken progress line for a slow tool's current step, or null when the step
 * should stay silent. Lines are code-authored: no hedges, no invented facts.
 */
export function progressLine(step, label) {
  const place = spokenLabel(label, 32);
  switch (step) {
    case 'resolve':
      return place ? `Finding ${place} on the map.` : 'Finding those places.';
    case 'search':
      return place ? `Looking up ${place}.` : null;
    case 'draw':
      return place ? `Outlining ${place}.` : null;
    case 'catalog':
      return 'Searching the imagery catalog.';
    case 'drape':
      return 'Loading the image.';
    case 'osm':
      return place
        ? `Searching OpenStreetMap for ${place}.`
        : 'Searching OpenStreetMap.';
    case 'fly':
      return place ? `Heading to ${place}.` : null;
    case 'layer':
      return place ? `Turning on ${place}.` : null;

    case 'map':
      return place === 'photoreal'
        ? 'Switching to Google 3D.'
        : 'Switching the map.';
    case 'imagery':
      return place ? `Looking for imagery at ${place}.` : null;
    case 'still':
      return place ? `Still working on ${place}.` : 'Still working on it.';
    default:
      return null;
  }
}

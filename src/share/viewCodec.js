/**
 * Compact share-view codec, format version 1.
 *
 * A shared view travels as a short code in a link's path, `/share/<code>`. The
 * code is base64url text for one version byte, protobuf-style tag-length-value
 * fields and a one-byte CRC-8 check. Settings equal to their default are
 * omitted, and the decoder fills them back in from the same defaults table the
 * encoder reads. Older decoders skip fields they do not know, so new fields
 * never break old links or old apps.
 *
 * The rules that keep links valid forever (field numbers, codes and defaults
 * are permanent) are in docs/SHARE-LINK-FORMAT.md. Read them before changing
 * anything in this file.
 *
 * Pure: no DOM, no Cesium. The long `#v=2&lat=…` form is still parsed by
 * sharelink.js; legacyShareState.js converts between the two.
 */

import {
  LAYER_STATE_REGISTRY,
  LAYER_STATE_TOKEN_ALPHABET,
  REGISTRY_BY_ID,
  normalizeLayerState,
  optionSpecs,
} from '../data/layerState.js';
import {
  migrateDetectionState,
  normalizeAllocationStrategy,
} from '../data/detectionPolicy.js';

import { isWorldTime } from '../time/worldClock.js';

import {
  MAX_ZIGZAG_MAGNITUDE,
  ShareWireError,
  WIRE_LEN,
  WIRE_VARINT,
  WireReader,
  WireWriter,
  asciiText,
  decodeBase64Url,
  asciiBytes,
  crc8,
  encodeBase64Url,
  unzigzag,
  zigzag,
} from './wire.js';
import { clamp } from '../geo/vector.js';

/** First payload byte. Bump only for a change older decoders must refuse. */
export const SHARE_VIEW_FORMAT_VERSION = 1;
/** Input bound, checked before any decoding work (1536 payload bytes). */
export const MAX_SHARE_VIEW_CHARS = 2048;

/** Created-at and observed-at seconds are stored relative to this instant. */
export const SHARE_VIEW_EPOCH_S = Date.UTC(2026, 0, 1) / 1000;

/** Coordinates are stored as integer multiples of this many degrees (≈11 m). */
const COORDINATE_SCALE = 1e4;
const MAX_ALTITUDE_M = 1e9;

const NAME_GRAMMAR = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_OPTION_VALUE_CHARS = 256;

const freezeAll = (rows) =>
  Object.freeze(rows.map((row) => Object.freeze(row)));
export const SHARE_VIEW_ENUMS = Object.freeze({
  viewKind: Object.freeze(['place']),
  style: Object.freeze(['normal']),
  mapStack: Object.freeze([
    'photoreal',
    'bing-aerial', // Retired: preserve the frozen wire-code slots.
    'bing-labels',
    'esri-imagery',
    'osm', // Retired: preserve wire code 4 for existing links.
    'maptiler-streets',
    'tomtom-map', // Retired: preserve wire code 6 for existing links.
  ]),
  detectionMode: Object.freeze(['OFF', 'SPARSE', 'BALANCED', 'DENSE']),
  detectionAllocation: Object.freeze(['ELASTIC', 'WEIGHTED']),
});

/**
 * Shareable panels, numbered permanently. `collapsed` and `pinned` are the
 * frozen meaning of an omitted entry (the layout a fresh session shows today),
 * not a live default: if the app's default moves, this table does not.
 * `token` is the panel's letter in the long form's `ui` parameter.
 * Numbers 0 and 1 (`c`, `l`) named the command dock's Visual Presets and
 * Location trays, which no layout shows any more: links that carry them still
 * decode, and the app has no panel to apply them to.
 */
export const SHARE_VIEW_PANELS = freezeAll([
  {
    number: 0,
    id: 'control-panel',
    token: 'c',
    pinnable: true,
    collapsed: true,
  },
  {
    number: 1,
    id: 'location-bar',
    token: 'l',
    pinnable: true,
    collapsed: true,
  },
  { number: 2, id: 'data-panel', token: 'd', pinnable: false, collapsed: true },

  {
    number: 4,
    id: 'recent-imagery-panel',
    token: 'i',
    pinnable: false,
    collapsed: false,
  },
  {
    number: 5,
    id: 'street-level-panel',
    token: 't',
    pinnable: false,
    collapsed: true,
  },
  {
    number: 6,
    id: 'radio-panel',
    token: 'r',
    pinnable: false,
    collapsed: true,
  },
  {
    number: 7,
    // Retired Authoring panel: keep its slot frozen for existing share links.
    id: 'scene-panel',
    token: 's',
    pinnable: false,
    collapsed: true,
  },
  {
    number: 8,
    id: 'global-context-panel',
    token: 'g',
    pinnable: false,
    collapsed: true,
  },
  // Retired Visual panel: keep its slot frozen for existing share links.
  { number: 9, id: 'pp-toggles', token: 'p', pinnable: false, collapsed: true },
]);
const PANEL_BY_NUMBER = new Map(SHARE_VIEW_PANELS.map((p) => [p.number, p]));
const PANEL_BY_ID = new Map(SHARE_VIEW_PANELS.map((p) => [p.id, p]));

/**
 * The default of a setting a style applies when it is selected: the value
 * comes from SHARE_VIEW_STYLE_DEFAULTS for the view's style, so a view that
 * keeps its style's look costs nothing for it.
 */
export const BY_STYLE = 'by-style';

/**
 * What an omitted layer option means, per option owner and key. Frozen like
 * every other default here: it is today's app default, and it stays even if
 * that default moves (the long form learned this with `models3d`). A new
 * option needs an entry before it ships; until it has one it is always
 * written explicitly.
 */
export const SHARE_VIEW_LAYER_OPTION_ABSENT = Object.freeze({
  'air-quality': Object.freeze({ view: 'aqi' }),

  'local-firms': Object.freeze({ minFrp: 0, confidence: 'all' }),
  traffic: Object.freeze({ roadMode: null, lines: false, dots: true }),
  'weather-radar': Object.freeze({ opacity: 'strong' }),
  'weather-satellite': Object.freeze({
    infrared: 100,
    opacity: 'strong',
    product: 'clouds-regional',
  }),
  wind: Object.freeze({
    model: 'gfs',
    overlay: 'none',
    units: 'km/h',
    paused: false,
  }),
  temperature: Object.freeze({ model: 'gfs' }),
  pressure: Object.freeze({ model: 'gfs' }),

  'recent-imagery': Object.freeze({
    west: null,
    south: null,
    east: null,
    north: null,
    a: null,
    b: null,
    mode: 0,
    split: 50,
    viirs: false,
  }),
  'street-level': Object.freeze({
    mapillary: true,
    providerSwitches: '',
    pano: 'all',
    sinceDays: 0,
  }),
  radio: Object.freeze({ filter: 'all', volume: 0.8 }),
  rail: Object.freeze({
    transit: true,
    local: true,
    regional: true,
    national: true,
    international: true,
  }),
  // Retired layer: keep its frozen historical omitted-option meaning.
  'wildlife-sightings': Object.freeze({ confirmed: false, taxa: 'all' }),
});

/** The frozen meaning of an omitted option; unlisted options are always written. */
function layerOptionAbsentValue(ownerId, spec) {
  const owner = SHARE_VIEW_LAYER_OPTION_ABSENT[ownerId];
  return owner && Object.hasOwn(owner, spec.key) ? owner[spec.key] : undefined;
}

/**
 * The top-level field registry. Numbers are permanent and never reused; a
 * retired field stays listed with `retired: true`. Defaults are the frozen
 * meaning of an omitted field. Types:
 *   uint    unsigned varint            sint   zigzag varint
 *   angle   whole degrees in [0, 360), stored as zigzag of (-180, 180]
 *   coord   zigzag varint of degrees × 1e4
 *   enum    varint code from SHARE_VIEW_ENUMS, or LEN text for other names
 *   epoch   zigzag varint of seconds since SHARE_VIEW_EPOCH_S
 *   flags   varint bitset, see SHARE_VIEW_FLAGS
 *   bytes   LEN, structure documented per field
 */
export const SHARE_VIEW_FIELDS = freezeAll([
  { number: 1, key: 'view', type: 'enum', enum: 'viewKind', default: 'place' },
  { number: 2, key: 'lat', type: 'coord', default: 0 },
  { number: 3, key: 'lon', type: 'coord', default: 0 },
  { number: 4, key: 'alt', type: 'sint', default: 800 },
  { number: 5, key: 'heading', type: 'angle', default: 0 },
  { number: 6, key: 'pitch', type: 'sint', default: -35 },
  { number: 7, key: 'roll', type: 'angle', default: 0 },
  { number: 8, key: 'sharedAtMs', type: 'epoch', default: null },

  { number: 10, key: 'layerState', type: 'bytes', default: null },
  { number: 11, key: 'layerOptions', type: 'bytes', default: null },
  { number: 12, key: 'panelState', type: 'bytes', default: null },

  { number: 14, key: 'style', type: 'enum', enum: 'style', default: 'normal' },
  {
    number: 15,
    key: 'mapStack',
    type: 'enum',
    enum: 'mapStack',
    default: 'photoreal',
  },

  {
    number: 20,
    key: 'detectionMode',
    type: 'enum',
    enum: 'detectionMode',
    default: BY_STYLE,
  },
  { number: 21, key: 'detectionDensity', type: 'uint', default: BY_STYLE },
  {
    number: 22,
    key: 'detectionAllocation',
    type: 'enum',
    enum: 'detectionAllocation',
    default: BY_STYLE,
  },
  { number: 23, key: 'detectionFadePct', type: 'uint', default: BY_STYLE },
  {
    number: 24,
    key: 'detectionOutsideOpacityPct',
    type: 'uint',
    default: BY_STYLE,
  },

  { number: 28, key: 'worldTime', type: 'epoch', default: null },
  // Data Library entries switched on, as their two-character ledger tokens
  // concatenated (src/library/ledger.json). Absent means none.
  { number: 29, key: 'library', type: 'bytes', default: null },
]);
const FIELD_BY_KEY = new Map(SHARE_VIEW_FIELDS.map((f) => [f.key, f]));
const fieldNumber = (key) => FIELD_BY_KEY.get(key).number;

/** The default of a field or flag for a view in `style`. */
function defaultOf(entry, style) {
  if (entry.default !== BY_STYLE) return entry.default;
  const defaults =
    SHARE_VIEW_STYLE_DEFAULTS[style] ?? SHARE_VIEW_STYLE_DEFAULTS.normal;
  return defaults[entry.key];
}
export function createDefaultShareViewState() {
  const state = { view: { kind: 'place' } };
  for (const field of SHARE_VIEW_FIELDS) {
    if (field.key === 'view' || field.key === 'layerOptions') continue;
    state[field.key] = structuredClone(defaultOf(field, 'normal'));
  }
  return state;
}

/* ------------------------------------------------------------------ */
/* Normalization: the one canonical state both directions agree on.    */
/* ------------------------------------------------------------------ */

/** The most Data Library tokens a share carries (the library's own cap). */
export const SHARE_LIBRARY_MAX_TOKENS = 64;
const LIBRARY_TOKEN = /^[0-9a-z]{2}$/;

/**
 * Data Library share tokens from a `lib=` value (`ab.cd`) or a token list:
 * unique, two base-36 characters each, at most SHARE_LIBRARY_MAX_TOKENS.
 * Malformed tokens are skipped. Null or undefined stays null (no field).
 * @param {string|string[]|null|undefined} value
 * @returns {string[]|null}
 */
export function normalizeLibraryTokens(value) {
  if (value === null || value === undefined) return null;
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string' && value.length <= 3 * SHARE_LIBRARY_MAX_TOKENS
      ? value.split('.')
      : [];
  const tokens = [];
  for (const token of list) {
    if (typeof token !== 'string' || !LIBRARY_TOKEN.test(token)) continue;
    if (!tokens.includes(token)) tokens.push(token);
    if (tokens.length === SHARE_LIBRARY_MAX_TOKENS) break;
  }
  return tokens;
}

const finite = (value) =>
  typeof value === 'number'
    ? Number.isFinite(value)
    : typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value));

// `+ 0` turns -0 into 0, which is what the decoder produces.
function intOr(value, fallback, min, max) {
  return finite(value)
    ? clamp(Math.round(Number(value)), min, max) + 0
    : fallback;
}

function wrapAngle(value, fallback = 0) {
  if (!finite(value)) return fallback;
  return ((Math.round(Number(value)) % 360) + 360) % 360;
}

function latitudeOr(value, fallback) {
  if (!finite(value)) return fallback;
  return (
    Math.round(clamp(Number(value), -90, 90) * COORDINATE_SCALE) /
      COORDINATE_SCALE +
    0
  );
}

function longitudeOr(value, fallback) {
  if (!finite(value)) return fallback;
  let lon = Number(value);
  // Wrap before scaling, so a huge finite input cannot overflow to NaN.
  if (lon < -180 || lon > 180) lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return Math.round(lon * COORDINATE_SCALE) / COORDINATE_SCALE + 0;
}

function epochMsOr(value) {
  if (!finite(value)) return null;
  const seconds = Math.floor(Number(value) / 1000);
  return seconds >= 1 && Number.isSafeInteger(seconds * 1000)
    ? seconds * 1000
    : null;
}

function nameOr(value, fallback) {
  return typeof value === 'string' && NAME_GRAMMAR.test(value)
    ? value
    : fallback;
}

export const SHARE_VIEW_STYLE_DEFAULTS = Object.freeze({
  normal: Object.freeze({
    detectionMode: 'DENSE',
    detectionDensity: 75,
    detectionAllocation: 'ELASTIC',
    detectionFadePct: 7,
    detectionOutsideOpacityPct: 1,
  }),
});

function normalizePanelState(panelState) {
  if (!panelState || !Array.isArray(panelState.specs)) return null;
  const byId = new Map();
  for (const spec of panelState.specs) {
    if (spec && PANEL_BY_ID.has(spec.id) && typeof spec.collapsed === 'boolean')
      byId.set(spec.id, spec);
  }
  const specs = [];
  for (const panel of SHARE_VIEW_PANELS) {
    const spec = byId.get(panel.id);
    if (!spec) continue;
    specs.push({
      id: panel.id,
      collapsed: spec.collapsed,
      pinned:
        panel.pinnable && typeof spec.pinned === 'boolean' ? spec.pinned : null,
    });
  }
  return specs.length ? { specs } : null;
}

export function normalizeShareViewState(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const d = createDefaultShareViewState();
  const detection = migrateDetectionState(
    typeof source.detectionMode === 'string' && source.detectionMode
      ? source.detectionMode
      : d.detectionMode,
    finite(source.detectionDensity)
      ? Number(source.detectionDensity)
      : d.detectionDensity,
    d.detectionDensity,
  );
  return {
    view: { kind: 'place' },
    lat: latitudeOr(source.lat, d.lat),
    lon: longitudeOr(source.lon, d.lon),
    alt: intOr(source.alt, d.alt, -MAX_ALTITUDE_M, MAX_ALTITUDE_M),
    heading: wrapAngle(source.heading, d.heading),
    pitch: intOr(source.pitch, d.pitch, -90, 90),
    roll: wrapAngle(source.roll, d.roll),
    style: 'normal',
    mapStack: nameOr(source.mapStack, d.mapStack),
    detectionMode: detection.enabled ? detection.profile : 'OFF',
    detectionDensity: detection.densityPct,
    detectionAllocation: normalizeAllocationStrategy(
      source.detectionAllocation,
      d.detectionAllocation,
    ),
    detectionFadePct: intOr(source.detectionFadePct, d.detectionFadePct, 0, 40),
    detectionOutsideOpacityPct: intOr(
      source.detectionOutsideOpacityPct,
      d.detectionOutsideOpacityPct,
      0,
      100,
    ),
    layerState: source.layerState
      ? normalizeLayerState(source.layerState)
      : null,
    panelState: normalizePanelState(source.panelState),
    library: normalizeLibraryTokens(source.library),
    sharedAtMs: epochMsOr(source.sharedAtMs),
    worldTime: isWorldTime(source.worldTime)
      ? Math.floor(source.worldTime / 1000) * 1000
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Token and id helpers.                                               */
/* ------------------------------------------------------------------ */

/**
 * The permanent number of a layer-state token: one character is its index in
 * the base-36 alphabet, two characters are 36 + first × 36 + second. The
 * token ledger never reassigns a token, so neither does this.
 */
export function layerTokenNumber(token) {
  const a = LAYER_STATE_TOKEN_ALPHABET.indexOf(token[0]);
  if (token.length === 1) return a;
  return 36 + a * 36 + LAYER_STATE_TOKEN_ALPHABET.indexOf(token[1]);
}

export function layerTokenFromNumber(number) {
  const base = LAYER_STATE_TOKEN_ALPHABET.length;
  if (number < base) return LAYER_STATE_TOKEN_ALPHABET[number];
  const rest = number - base;
  if (rest >= base * base) return null;
  return (
    LAYER_STATE_TOKEN_ALPHABET[Math.floor(rest / base)] +
    LAYER_STATE_TOKEN_ALPHABET[rest % base]
  );
}

const REGISTRY_BY_TOKEN = new Map(
  LAYER_STATE_REGISTRY.map((entry) => [entry.token, entry]),
);
const charNumber = (char) => LAYER_STATE_TOKEN_ALPHABET.indexOf(char);
const CANONICAL_INTEGER = /^(0|-?[1-9]\d{0,14})$/;

/* ------------------------------------------------------------------ */
/* Encoder.                                                            */
/* ------------------------------------------------------------------ */

function writeEnum(writer, field, value) {
  const code = SHARE_VIEW_ENUMS[field.enum].indexOf(value);
  if (code >= 0) writer.uintField(field.number, code);
  else writer.textField(field.number, value);
}

function encodeLayers(writer, layerState, impliedLayerId) {
  const bitset = [];
  for (const id of layerState.enabledLayerIds) {
    if (id === impliedLayerId) continue;
    const number = layerTokenNumber(REGISTRY_BY_ID.get(id).token);
    const byte = Math.floor(number / 8);
    while (bitset.length <= byte) bitset.push(0);
    bitset[byte] |= 1 << (number % 8);
  }
  writer.bytesField(fieldNumber('layerState'), bitset);
  const blob = new WireWriter();
  for (const [ownerId, options] of Object.entries(layerState.options)) {
    const ownerToken = REGISTRY_BY_ID.get(ownerId).token;
    for (const spec of optionSpecs(ownerId)) {
      const current = options[spec.key];
      if (current === null || current === layerOptionAbsentValue(ownerId, spec))
        continue;
      const value = spec.encode(options[spec.key]);
      blob.varint(layerTokenNumber(ownerToken));
      const isInteger =
        CANONICAL_INTEGER.test(value) &&
        Math.abs(Number(value)) <= MAX_ZIGZAG_MAGNITUDE;
      blob.varint(charNumber(spec.token) * 2 + (isInteger ? 0 : 1));
      if (isInteger) blob.varint(zigzag(Number(value)));
      else {
        const bytes = asciiBytes(value);
        blob.varint(bytes.length);
        blob.bytes.push(...bytes);
      }
    }
  }
  if (blob.bytes.length)
    writer.bytesField(fieldNumber('layerOptions'), blob.finish());
}

const triState = (value) => (value === null ? 0 : value ? 2 : 1);

function encodePanels(writer, panelState) {
  const byId = new Map(panelState.specs.map((spec) => [spec.id, spec]));
  const blob = new WireWriter();
  for (const panel of SHARE_VIEW_PANELS) {
    const spec = byId.get(panel.id);
    const defaultPinned = panel.pinnable ? false : null;
    if (
      spec &&
      spec.collapsed === panel.collapsed &&
      spec.pinned === defaultPinned
    )
      continue;
    const collapsed = spec ? triState(spec.collapsed) : 0;
    const pinned = spec ? triState(spec.pinned) : 0;
    blob.varint(panel.number * 16 + collapsed * 4 + pinned);
  }
  writer.bytesField(fieldNumber('panelState'), blob.finish());
}
const coordinateInt = (degrees) => Math.round(degrees * COORDINATE_SCALE);
const signedAngle = (degrees) => (degrees > 180 ? degrees - 360 : degrees);
const epochSeconds = (ms) => ms / 1000 - SHARE_VIEW_EPOCH_S;

/** The base64url text for `bytes` followed by their CRC-8. */
function sealPayload(bytes) {
  const sealed = new Uint8Array(bytes.length + 1);
  sealed.set(bytes);
  sealed[bytes.length] = crc8(bytes);
  return encodeBase64Url(sealed);
}
export function encodeShareView(input) {
  const state = normalizeShareViewState(input);
  const writer = new WireWriter();
  writer.bytes.push(SHARE_VIEW_FORMAT_VERSION);
  for (const field of SHARE_VIEW_FIELDS) {
    switch (field.key) {
      case 'view':
        break;
      case 'lat':
      case 'lon':
        if (state[field.key] !== field.default)
          writer.sintField(field.number, coordinateInt(state[field.key]));
        break;
      case 'heading':
      case 'roll':
        if (state[field.key] !== field.default)
          writer.sintField(field.number, signedAngle(state[field.key]));
        break;
      case 'sharedAtMs':
      case 'worldTime':
        if (state[field.key] !== null)
          writer.sintField(field.number, epochSeconds(state[field.key]));
        break;
      case 'layerState':
        if (state.layerState) encodeLayers(writer, state.layerState);
        break;
      case 'layerOptions':
        break;
      case 'panelState':
        if (state.panelState) encodePanels(writer, state.panelState);
        break;
      case 'library':
        if (state.library !== null)
          writer.textField(field.number, state.library.join(''));
        break;
      default:
        if (state[field.key] === defaultOf(field, 'normal')) break;
        if (field.type === 'enum') writeEnum(writer, field, state[field.key]);
        else if (field.type === 'sint')
          writer.sintField(field.number, state[field.key]);
        else writer.uintField(field.number, state[field.key]);
    }
  }
  return sealPayload(writer.finish());
}

/* ------------------------------------------------------------------ */
/* Decoder.                                                            */
/* ------------------------------------------------------------------ */

/** Collects every field, code or entry a v1 decoder did not understand. */
class UnknownLog {
  constructor() {
    this.entries = [];
  }
  field(scope, field, wireType) {
    this.entries.push({ scope, field, wireType });
  }
  code(scope, code) {
    this.entries.push({ scope, code });
  }
}

/**
 * Read one message's fields, enforcing each known field's wire types and
 * rejecting repeats, skipping (and logging) unknown fields.
 * `known` maps field number → allowed wire types.
 */
function readMessage(reader, known, scope, unknown) {
  const values = new Map();
  while (!reader.done) {
    const { field, wireType } = reader.tag();
    const allowed = known.get(field);
    if (!allowed) {
      unknown.field(scope, field, wireType);
      reader.skip(wireType);
      continue;
    }
    if (!allowed.includes(wireType))
      throw new ShareWireError('wire-type-mismatch', `${scope}.${field}`);
    if (values.has(field))
      throw new ShareWireError('duplicate-field', `${scope}.${field}`);
    values.set(
      field,
      wireType === WIRE_LEN
        ? { len: reader.lengthDelimited() }
        : { varint: reader.varint() },
    );
  }
  return values;
}

const WIRE_TYPES_BY_TYPE = Object.freeze({
  uint: [WIRE_VARINT],
  sint: [WIRE_VARINT],
  angle: [WIRE_VARINT],
  coord: [WIRE_VARINT],
  epoch: [WIRE_VARINT],
  flags: [WIRE_VARINT],
  enum: [WIRE_VARINT, WIRE_LEN],
  bytes: [WIRE_LEN],
});
const TOP_LEVEL_WIRE_TYPES = new Map(
  SHARE_VIEW_FIELDS.filter((f) => !f.retired).map((f) => [
    f.number,
    WIRE_TYPES_BY_TYPE[f.type],
  ]),
);

const unz = unzigzag;
const CLOSED_ENUMS = new Set(['detectionMode', 'detectionAllocation']);

function readEnum(entry, field, unknown) {
  if (!entry) return undefined;
  if (entry.len) {
    const text = asciiText(entry.len.rest());
    // Detection settings are closed sets the app interprets; an unknown name
    // must not reach the long form's lenient migration (which turns it ON).
    if (
      CLOSED_ENUMS.has(field.key) &&
      !SHARE_VIEW_ENUMS[field.enum].includes(text)
    ) {
      unknown.code(`enum:${field.key}`, text);
      return undefined;
    }
    return text;
  }
  const name = SHARE_VIEW_ENUMS[field.enum][entry.varint];
  if (name === undefined) unknown.code(`enum:${field.key}`, entry.varint);
  return name;
}

function decodeLayers(bitsReader, optionsReader, unknown) {
  const enabledLayerIds = [];
  const bits = bitsReader.rest();
  for (let byte = 0; byte < bits.length; byte += 1) {
    for (let bit = 0; bit < 8; bit += 1) {
      if (!(bits[byte] & (1 << bit))) continue;
      const number = byte * 8 + bit;
      const entry = REGISTRY_BY_TOKEN.get(layerTokenFromNumber(number));
      if (entry) enabledLayerIds.push(entry.id);
      else unknown.code('layer', number);
    }
  }
  const options = {};
  const seen = new Set();
  const reader = optionsReader;
  while (reader && !reader.done) {
    const layerNumber = reader.varint();
    const key = reader.varint();
    let value;
    if (key % 2 === 0) value = String(unz(reader.varint()));
    else {
      const length = reader.varint();
      if (length > MAX_OPTION_VALUE_CHARS || length > reader.end - reader.pos)
        throw new ShareWireError('truncated', 'layer option');
      value = asciiText(reader.bytes.slice(reader.pos, reader.pos + length));
      reader.pos += length;
    }
    const slot = `${layerNumber}.${Math.floor(key / 2)}`;
    if (seen.has(slot)) throw new ShareWireError('duplicate-entry', slot);
    seen.add(slot);
    // Options are filed under their owner layer only (never a mirror such as
    // `military`), so each option has exactly one spelling.
    const layerEntry = REGISTRY_BY_TOKEN.get(layerTokenFromNumber(layerNumber));
    const ownerId =
      layerEntry?.optionOwner === layerEntry?.id
        ? layerEntry?.optionOwner
        : null;
    const optionToken = LAYER_STATE_TOKEN_ALPHABET[Math.floor(key / 2)];
    const spec = ownerId
      ? optionSpecs(ownerId).find(
          (candidate) => candidate.token === optionToken,
        )
      : null;
    const decoded = spec ? spec.decode(value) : null;
    if (decoded === null || decoded === undefined) {
      unknown.code('layer-option', slot);
      continue;
    }
    options[ownerId] ??= {};
    options[ownerId][spec.key] = decoded;
  }
  // Fill every option the payload did not carry with ITS frozen meaning, not
  // the app's current default (normalization would substitute that).
  for (const ownerId of Object.keys(SHARE_VIEW_LAYER_OPTION_ABSENT)) {
    options[ownerId] ??= {};
    for (const spec of optionSpecs(ownerId)) {
      if (!Object.hasOwn(options[ownerId], spec.key))
        options[ownerId][spec.key] = layerOptionAbsentValue(ownerId, spec);
    }
  }
  return normalizeLayerState({ enabledLayerIds, options });
}

function decodePanels(reader, unknown) {
  const entries = new Map();
  while (!reader.done) {
    const value = reader.varint();
    const number = Math.floor(value / 16);
    if (entries.has(number))
      throw new ShareWireError('duplicate-entry', `panel ${number}`);
    entries.set(number, {
      collapsed: Math.floor(value / 4) % 4,
      pinned: value % 4,
    });
  }
  for (const [number, entry] of entries) {
    if (
      !PANEL_BY_NUMBER.has(number) ||
      entry.collapsed === 3 ||
      entry.pinned === 3
    )
      unknown.code('panel', number);
  }
  const specs = [];
  for (const panel of SHARE_VIEW_PANELS) {
    const entry = entries.get(panel.number);
    if (entry) {
      // 0 is "no opinion"; 3 is a value from a newer format, also ignored.
      if (entry.collapsed === 0 || entry.collapsed === 3 || entry.pinned === 3)
        continue;
      specs.push({
        id: panel.id,
        collapsed: entry.collapsed === 2,
        pinned:
          panel.pinnable && entry.pinned !== 0 ? entry.pinned === 2 : null,
      });
    } else {
      specs.push({
        id: panel.id,
        collapsed: panel.collapsed,
        pinned: panel.pinnable ? false : null,
      });
    }
  }
  return { specs };
}

/**
 * Decode a share code (the `<code>` in `/share/<code>`).
 *
 * Returns `{ ok: true, state, unknownFields?, fallback? }` with a normalized
 * state, or `{ ok: false, reason }`. It never throws. A code whose check byte
 * does not match is rejected (`checksum`), so a mistyped code never opens a
 * different view. `unknownFields` lists what a newer encoder wrote that this
 * decoder skipped; `fallback` says why a view that asked to follow something
 * opens as a place at its camera instead. A created-at time in the future
 * (after `nowMs`) is dropped.
 */
export function decodeShareView(code, { nowMs = Date.now() } = {}) {
  try {
    if (typeof code !== 'string') return { ok: false, reason: 'not-a-string' };
    if (code.length > MAX_SHARE_VIEW_CHARS)
      return { ok: false, reason: 'too-long' };
    const sealed = decodeBase64Url(code);
    if (sealed.length < 2) return { ok: false, reason: 'truncated' };
    const bytes = sealed.subarray(0, sealed.length - 1);
    if (crc8(bytes) !== sealed[sealed.length - 1])
      return { ok: false, reason: 'checksum' };
    if (bytes[0] !== SHARE_VIEW_FORMAT_VERSION)
      return { ok: false, reason: 'unsupported-version' };
    const unknown = new UnknownLog();
    const fields = readMessage(
      new WireReader(bytes, 1),
      TOP_LEVEL_WIRE_TYPES,
      'view',
      unknown,
    );
    const get = (key) => fields.get(fieldNumber(key));

    const raw = {};
    for (const field of SHARE_VIEW_FIELDS) {
      const entry = fields.get(field.number);
      if (
        !entry ||
        field.type === 'bytes' ||
        field.type === 'flags' ||
        field.key === 'view'
      )
        continue;
      if (field.type === 'enum')
        raw[field.key] = readEnum(entry, field, unknown);
      else if (field.type === 'coord')
        raw[field.key] = unz(entry.varint) / COORDINATE_SCALE;
      else if (field.type === 'sint' || field.type === 'angle')
        raw[field.key] = unz(entry.varint);
      else if (field.type === 'uint') raw[field.key] = entry.varint;
    }
    for (const key of ['lat', 'lon']) {
      raw[key] ??= 0;
      if (Math.abs(raw[key]) > (key === 'lat' ? 90 : 180))
        return { ok: false, reason: 'out-of-range' };
    }

    if (raw.style !== undefined && raw.style !== 'normal')
      unknown.code('enum:style', raw.style);
    if (raw.mapStack !== undefined && !NAME_GRAMMAR.test(raw.mapStack))
      unknown.code('enum:mapStack', raw.mapStack);

    let createdAtS = null;
    if (get('sharedAtMs')) {
      createdAtS = SHARE_VIEW_EPOCH_S + unz(get('sharedAtMs').varint);
      const ms = createdAtS * 1000;
      raw.sharedAtMs =
        createdAtS >= 1 && Number.isSafeInteger(ms) && ms <= nowMs ? ms : null;
    }
    // The world time the link was made at, when it was away from live. It
    // may lie ahead of the link's creation (a forecast) or of now.
    if (get('worldTime')) {
      const ms = (SHARE_VIEW_EPOCH_S + unz(get('worldTime').varint)) * 1000;
      raw.worldTime = isWorldTime(ms) ? ms : null;
    }

    if (get('layerState'))
      raw.layerState = decodeLayers(
        get('layerState').len,
        get('layerOptions')?.len ?? null,
        unknown,
      );
    else if (get('layerOptions'))
      unknown.code('layer-option', 'without-layers');
    if (get('panelState'))
      raw.panelState = decodePanels(get('panelState').len, unknown);
    if (get('library')) {
      const text = asciiText(get('library').len.rest());
      const tokens = text.match(/.{1,2}/g) || [];
      for (const token of tokens)
        if (!LIBRARY_TOKEN.test(token)) unknown.code('library', token);
      raw.library = normalizeLibraryTokens(tokens);
    }
    if (
      unknown.entries.some(
        (entry) => entry.scope === 'view' && entry.field === 13,
      )
    )
      return { ok: false, reason: 'unsupported-view-kind' };
    const viewEntry = get('view');
    if (
      viewEntry &&
      (viewEntry.len
        ? asciiText(viewEntry.len.rest()) !== 'place'
        : viewEntry.varint !== 0)
    )
      return { ok: false, reason: 'unsupported-view-kind' };

    const state = normalizeShareViewState(raw);
    const result = { ok: true, state };
    if (unknown.entries.length) result.unknownFields = unknown.entries;

    return result;
  } catch (error) {
    if (error instanceof ShareWireError)
      return { ok: false, reason: error.reason };
    return { ok: false, reason: 'internal-error' };
  }
}

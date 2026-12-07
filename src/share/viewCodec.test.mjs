import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYER_STATE_REGISTRY,
  LAYER_STATE_TOKEN_ALPHABET,
  LAYER_STATE_TOKEN_RESERVATIONS,
  REGISTERED_LAYER_IDS,
  createDefaultLayerState,
  optionSpecs,
} from '../data/layerState.js';
import { VIEW_MAPS } from '../view/index.js';

import { ALLOCATION_STRATEGIES } from '../data/detectionPolicy.js';

import {
  pick,
  randomLayerState,
  rng,
} from '../testSupport/shareViewFixtures.mjs';

import { decodePanelStateParams } from '../sharelink.js';
import {
  WIRE_FIXED32,
  WIRE_FIXED64,
  WireWriter,
  crc8,
  decodeBase64Url,
  encodeBase64Url,
} from './wire.js';
import {
  MAX_SHARE_VIEW_CHARS,
  SHARE_VIEW_ENUMS,
  SHARE_VIEW_EPOCH_S,
  SHARE_VIEW_FIELDS,
  BY_STYLE,
  SHARE_VIEW_STYLE_DEFAULTS,
  SHARE_VIEW_LAYER_OPTION_ABSENT,
  SHARE_VIEW_PANELS,
  createDefaultShareViewState,
  decodeShareView,
  encodeShareView,
  layerTokenFromNumber,
  layerTokenNumber,
  normalizeLibraryTokens,
  normalizeShareViewState,
} from './viewCodec.js';

const NOW_MS = Date.UTC(2026, 9, 26, 12, 0, 0);
const decode = (hash) => decodeShareView(hash, { nowMs: NOW_MS });
/** The payload bytes of a code, without its check byte. */
const payloadBytes = (code) => decodeBase64Url(code).slice(0, -1);
/** The code for payload bytes: base64url of the bytes and their CRC-8. */
const hashOf = (bytes) => encodeBase64Url([...bytes, crc8(bytes)]);

/** Decode and require success, returning the result. */
function decodeOk(hash) {
  const result = decode(hash);
  assert.equal(result.ok, true, `decode failed: ${result.reason}`);
  return result;
}

function assertRoundTrip(state) {
  const hash = encodeShareView(state);
  const result = decodeOk(hash);
  assert.deepEqual(result.state, normalizeShareViewState(state));
  assert.equal(result.unknownFields, undefined);
  assert.equal(result.fallback, undefined);
  assert.equal(encodeShareView(result.state), hash, 'encoding is canonical');
  return hash;
}

function randomState(random) {
  const int = (min, max) => min + Math.floor(random() * (max - min + 1));
  const maybe = (p, value) => (random() < p ? value : undefined);
  return {
    lat: int(-900000, 900000) / 1e4,
    lon: int(-1800000, 1800000) / 1e4,
    alt: pick(random, [800, int(-400, 50000), int(0, 40_000_000)]),
    heading: int(0, 359),
    pitch: int(-90, 90),
    roll: pick(random, [0, int(0, 359)]),
    detectionMode: maybe(0.6, pick(random, SHARE_VIEW_ENUMS.detectionMode)),
    detectionDensity: maybe(0.6, pick(random, [0, 25, 50, 75, 100])),
    detectionAllocation: maybe(0.4, pick(random, ALLOCATION_STRATEGIES)),
    detectionFadePct: maybe(0.5, int(0, 40)),
    detectionOutsideOpacityPct: maybe(0.5, int(0, 100)),
    mapStack: maybe(0.5, pick(random, [...VIEW_MAPS, 'future-map'])),
    layerState: random() < 0.7 ? randomLayerState(random) : null,
    panelState:
      random() < 0.6
        ? {
            specs: SHARE_VIEW_PANELS.filter(() => random() < 0.8).map(
              (panel) => ({
                id: panel.id,
                collapsed: random() < 0.5,
                pinned: panel.pinnable
                  ? pick(random, [true, false, null])
                  : null,
              }),
            ),
          }
        : null,
    sharedAtMs: maybe(0.7, int(1, 2_100_000_000) * 1000),
    worldTime: maybe(0.5, int(1, 2_100_000_000) * 1000),
    library:
      random() < 0.5
        ? ['00', ...['1z', '0a'].filter(() => random() < 0.5)]
        : null,
  };
}

test('an all-default view is the version byte and its check byte', () => {
  const hash = encodeShareView(createDefaultShareViewState());
  assert.equal(hash, 'AQc');
  assert.deepEqual(decodeOk(hash).state, normalizeShareViewState({}));
  assert.deepEqual(normalizeShareViewState({}), createDefaultShareViewState());
});

test('each setting costs bytes only when it differs from its default', () => {
  const base = payloadBytes(encodeShareView({})).length;
  const changes = {
    lat: 10,
    lon: 10,
    alt: 900,
    heading: 1,
    pitch: -36,
    roll: 1,
    sharedAtMs: NOW_MS,
    mapStack: 'maptiler-streets',
    detectionMode: 'SPARSE',
    detectionDensity: 100,
    detectionAllocation: 'WEIGHTED',
    detectionFadePct: 8,
    detectionOutsideOpacityPct: 2,
    worldTime: NOW_MS,
  };
  const defaults = createDefaultShareViewState();
  for (const [key, value] of Object.entries(changes)) {
    assert.equal(
      payloadBytes(encodeShareView({ [key]: defaults[key] })).length,
      base,
      key + ' at its default is omitted',
    );
    const changed = { [key]: value };
    if (key === 'detectionMode') changed.detectionDensity = 75;
    assert.ok(
      payloadBytes(assertRoundTrip(changed)).length > base,
      key + ' is encoded',
    );
  }
});

test('every registered field round-trips at once', () => {
  const layerState = createDefaultLayerState();
  layerState.enabledLayerIds = [
    'local-firms',
    'transit',
    'radio',
    'recent-imagery',
    'street-level',
  ];
  Object.assign(layerState.options['local-firms'], {
    minFrp: 50,
    confidence: 'all',
  });
  Object.assign(layerState.options.radio, {
    filter: 'genre:jazz & blues',
    volume: 0.35,
  });
  Object.assign(layerState.options['recent-imagery'], {
    west: -12345678,
    east: 12345678,
    south: -8505110,
    north: 8505110,
    a: 'S30:2026-09-18',
    b: 'VIIRS:2025-01-02',
    mode: 2,
    split: 37,
    viirs: true,
  });
  Object.assign(layerState.options['street-level'], {
    mapillary: false,
    providerSwitches: 'abc-1*def-0',
    sinceDays: 365,
  });
  const state = {
    lat: -33.8568,
    lon: 151.2153,
    alt: 12000,
    heading: 270,
    pitch: -12,
    roll: 2,
    detectionMode: 'SPARSE',
    detectionDensity: 100,
    detectionAllocation: 'WEIGHTED',
    detectionFadePct: 16,
    detectionOutsideOpacityPct: 5,
    mapStack: 'esri-imagery',
    layerState,
    panelState: {
      specs: SHARE_VIEW_PANELS.map((panel) => ({
        id: panel.id,
        collapsed: !panel.collapsed,
        pinned: panel.pinnable ? true : null,
      })),
    },
    sharedAtMs: NOW_MS,
    worldTime: NOW_MS - 6 * 3_600_000,
    library: ['00', '0a'],
  };
  const normalized = normalizeShareViewState(state);
  for (const key of Object.keys(state))
    assert.notDeepEqual(
      normalized[key],
      createDefaultShareViewState()[key] ?? undefined,
      key,
    );
  assertRoundTrip(state);
});

test('generated states round-trip exactly and encode canonically', () => {
  const random = rng(0x5eed);
  for (let i = 0; i < 1500; i += 1) {
    const state = randomState(random);
    const hash = encodeShareView(state);
    const result = decodeShareView(hash, { nowMs: Number.MAX_SAFE_INTEGER });
    assert.equal(result.ok, true, `case ${i}: ${result.reason}`);
    assert.deepEqual(result.state, normalizeShareViewState(state), `case ${i}`);
    assert.equal(encodeShareView(result.state), hash, `case ${i} canonical`);
    assert.ok(hash.length < MAX_SHARE_VIEW_CHARS, `case ${i} size`);
  }
});

test('normalization is idempotent', () => {
  const random = rng(42);
  for (let i = 0; i < 300; i += 1) {
    const once = normalizeShareViewState(randomState(random));
    assert.deepEqual(normalizeShareViewState(once), once);
  }
});

test('precision: coordinates 1e-4 degrees, angles and lengths whole units', () => {
  const { state } = decodeOk(
    encodeShareView({
      lat: 30.26724,
      lon: -97.74316,
      alt: 600.6,
      heading: 15.4,
      pitch: -30.5,
      roll: 359.6,
    }),
  );
  assert.equal(state.lat, 30.2672);
  assert.equal(state.lon, -97.7432);
  assert.equal(state.alt, 601);
  assert.equal(state.heading, 15);
  assert.equal(state.pitch, -30);
  assert.equal(state.roll, 0, '359.6 rounds to 360, which is 0');
  // Angles wrap into [0, 360) and are stored as the nearer signed turn.
  assert.equal(decodeOk(encodeShareView({ heading: -10 })).state.heading, 350);
  assert.equal(payloadBytes(encodeShareView({ heading: 350 })).length, 3);
  // Out-of-range input is clamped or wrapped, never rejected.
  const wild = decodeOk(
    encodeShareView({ lat: 95, lon: 190, pitch: -120 }),
  ).state;
  assert.deepEqual([wild.lat, wild.lon, wild.pitch], [90, -170, -90]);
});

test('defaults travel as frozen meanings for retained settings', () => {
  assert.deepEqual(SHARE_VIEW_ENUMS.viewKind, ['place']);
  assert.deepEqual(SHARE_VIEW_ENUMS.style, ['normal']);
  assert.deepEqual(SHARE_VIEW_ENUMS.mapStack, [
    'photoreal',
    'bing-aerial',
    'bing-labels',
    'esri-imagery',
    'osm',
    'maptiler-streets',
    'tomtom-map',
  ]);
  for (const [mapStack, code] of [
    ['esri-imagery', 3],
    ['osm', 4],
    ['maptiler-streets', 5],
    ['tomtom-map', 6],
  ]) {
    const bytes = [1, ...new WireWriter().uintField(15, code).finish()];
    assert.equal(decodeOk(hashOf(bytes)).state.mapStack, mapStack);
    assert.deepEqual([...payloadBytes(encodeShareView({ mapStack }))], bytes);
  }
  assert.deepEqual(SHARE_VIEW_ENUMS.detectionAllocation, [
    ...ALLOCATION_STRATEGIES,
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(SHARE_VIEW_STYLE_DEFAULTS)), {
    normal: {
      detectionMode: 'DENSE',
      detectionDensity: 75,
      detectionAllocation: 'ELASTIC',
      detectionFadePct: 7,
      detectionOutsideOpacityPct: 1,
    },
  });
});

test('the field registry is well formed and permanent', () => {
  const numbers = SHARE_VIEW_FIELDS.map((f) => f.number);
  assert.equal(new Set(numbers).size, numbers.length);
  assert.equal(
    new Set(SHARE_VIEW_FIELDS.map((f) => f.key)).size,
    numbers.length,
  );
  assert.deepEqual(
    SHARE_VIEW_FIELDS.map((f) => [f.number, f.key, f.default]),
    [
      [1, 'view', 'place'],
      [2, 'lat', 0],
      [3, 'lon', 0],
      [4, 'alt', 800],
      [5, 'heading', 0],
      [6, 'pitch', -35],
      [7, 'roll', 0],
      [8, 'sharedAtMs', null],
      [10, 'layerState', null],
      [11, 'layerOptions', null],
      [12, 'panelState', null],
      [14, 'style', 'normal'],
      [15, 'mapStack', 'photoreal'],
      [20, 'detectionMode', BY_STYLE],
      [21, 'detectionDensity', BY_STYLE],
      [22, 'detectionAllocation', BY_STYLE],
      [23, 'detectionFadePct', BY_STYLE],
      [24, 'detectionOutsideOpacityPct', BY_STYLE],
      [28, 'worldTime', null],
      [29, 'library', null],
    ],
  );
  for (const retired of [9, 13, 16, 17, 18, 19, 25, 26, 27, 30])
    assert.equal(numbers.includes(retired), false, 'reserved field ' + retired);
  assert.deepEqual(
    SHARE_VIEW_PANELS.map((p) => [p.number, p.id]),
    [
      [0, 'control-panel'],
      [1, 'location-bar'],
      [2, 'data-panel'],
      [4, 'recent-imagery-panel'],
      [5, 'street-level-panel'],
      [6, 'radio-panel'],
      [7, 'scene-panel'],
      [8, 'global-context-panel'],
      [9, 'pp-toggles'],
    ],
  );
  assert.equal(
    new Set(SHARE_VIEW_PANELS.map((p) => p.token)).size,
    SHARE_VIEW_PANELS.length,
  );
  for (const retired of [3, 10, 11])
    assert.equal(
      SHARE_VIEW_PANELS.some((p) => p.number === retired),
      false,
    );
});

test('the panel table agrees with the long form’s panel tokens', () => {
  for (const panel of SHARE_VIEW_PANELS) {
    const decoded = decodePanelStateParams(
      new URLSearchParams(`v=2&ui=${panel.token}.c.1_${panel.token}.p.1`),
    );
    assert.deepEqual(decoded.specs, [
      { id: panel.id, collapsed: true, pinned: panel.pinnable ? true : null },
    ]);
  }
});

test('every layer option has a frozen absent meaning', () => {
  for (const entry of LAYER_STATE_REGISTRY) {
    if (!entry.optionOwner) continue;
    for (const spec of optionSpecs(entry.optionOwner)) {
      assert.ok(
        Object.hasOwn(
          SHARE_VIEW_LAYER_OPTION_ABSENT[entry.optionOwner] || {},
          spec.key,
        ),
        `${entry.optionOwner}.${spec.key} needs an entry in SHARE_VIEW_LAYER_OPTION_ABSENT`,
      );
    }
  }
  // Global must be explicit because an omitted satellite product meant regional.
  const layerState = createDefaultLayerState();
  layerState.enabledLayerIds = [...REGISTERED_LAYER_IDS];
  const bytes = payloadBytes(assertRoundTrip({ layerState }));
  assert.equal(
    bytes.includes(0x5a),
    true,
    'current Global default is explicit',
  );
});

test('compact links preserve the EUMETSAT satellite source', () => {
  const layerState = createDefaultLayerState();
  layerState.enabledLayerIds = ['weather-satellite'];
  layerState.options['weather-satellite'].product = 'clouds-eumetsat';
  assertRoundTrip({ layerState });
});

test('compact links migrate omitted and explicit retired satellite settings', () => {
  const layerNumber = layerTokenNumber('o');
  const bitset = new Uint8Array(Math.floor(layerNumber / 8) + 1);
  bitset[Math.floor(layerNumber / 8)] = 1 << (layerNumber % 8);
  for (const explicit of [false, true]) {
    const writer = new WireWriter();
    writer.bytes.push(1);
    writer.bytesField(10, bitset);
    if (explicit) {
      const options = new WireWriter();
      for (const [token, value] of [
        ['o', 'l'],
        ['p', 'r'],
        ['i', 'a'],
      ]) {
        options.varint(layerNumber);
        options.varint(LAYER_STATE_TOKEN_ALPHABET.indexOf(token) * 2 + 1);
        options.varint(1);
        options.bytes.push(value.charCodeAt(0));
      }
      writer.bytesField(11, options.finish());
    }
    const restored = decodeOk(hashOf(writer.finish())).state;
    assert.deepEqual(restored.layerState.enabledLayerIds, [
      'weather-satellite',
    ]);
    assert.deepEqual(restored.layerState.options['weather-satellite'], {
      product: 'clouds',
      opacity: 'strong',
      infrared: 100,
    });
    assertRoundTrip(restored);
  }
});

test('layer tokens map to permanent numbers covering the whole ledger', () => {
  for (const token of Object.values(LAYER_STATE_TOKEN_RESERVATIONS)) {
    assert.equal(layerTokenFromNumber(layerTokenNumber(token)), token);
  }
  for (const token of ['0', '9', 'a', 'z', '00', '0z', 'zz'])
    assert.equal(layerTokenFromNumber(layerTokenNumber(token)), token);
  assert.equal(layerTokenNumber('00'), 36);
  assert.equal(layerTokenFromNumber(36 + 36 * 36), null);
  const numbers = LAYER_STATE_REGISTRY.map((e) => layerTokenNumber(e.token));
  assert.equal(new Set(numbers).size, numbers.length);
});

test('layer sets: absent, explicitly empty and populated stay distinct', () => {
  assert.equal(
    decodeOk(encodeShareView({ layerState: null })).state.layerState,
    null,
  );
  const empty = decodeOk(
    encodeShareView({ layerState: createDefaultLayerState() }),
  ).state.layerState;
  assert.deepEqual(empty, createDefaultLayerState());
  const all = createDefaultLayerState();
  all.enabledLayerIds = [...REGISTERED_LAYER_IDS];
  assertRoundTrip({ layerState: all });
});

test('panels: only differences from the frozen layout are written', () => {
  const defaults = {
    specs: SHARE_VIEW_PANELS.map((p) => ({
      id: p.id,
      collapsed: p.collapsed,
      pinned: p.pinnable ? false : null,
    })),
  };
  const base = payloadBytes(encodeShareView({})).length;
  assert.equal(
    payloadBytes(assertRoundTrip({ panelState: defaults })).length,
    base + 2,
  );
  const oneChanged = structuredClone(defaults);
  oneChanged.specs[3].collapsed = !oneChanged.specs[3].collapsed;
  assert.equal(
    payloadBytes(assertRoundTrip({ panelState: oneChanged })).length,
    base + 3,
  );
  // A partial panel list (an older link) keeps its gaps as "no opinion".
  const partial = {
    specs: [{ id: 'radio-panel', collapsed: false, pinned: null }],
  };
  assert.deepEqual(
    decodeOk(encodeShareView({ panelState: partial })).state.panelState,
    partial,
  );
});

test('a created-at time in the future is dropped, like the long form’s `at`', () => {
  const hash = encodeShareView({ sharedAtMs: NOW_MS + 60_000 });
  assert.equal(decode(hash).state.sharedAtMs, null);
  assert.equal(
    decodeShareView(hash, { nowMs: NOW_MS + 60_000 }).state.sharedAtMs,
    NOW_MS + 60_000,
  );
  // Times on either side of the format epoch survive.
  for (const ms of [1000, (SHARE_VIEW_EPOCH_S - 86400) * 1000, NOW_MS])
    assert.equal(
      decode(encodeShareView({ sharedAtMs: ms })).state.sharedAtMs,
      ms,
    );
});

test('a code is the bare base64url payload; URL forms are not codes', () => {
  const code = encodeShareView({ lat: 51.5, lon: -0.12 });
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  for (const form of [`#${code}`, `s=${code}`, `/share/${code}`])
    assert.equal(decode(form).ok, false, form);
});

/* ---------------- forward compatibility ---------------- */

/** Append raw fields to an encoded hash, as a newer encoder would. */
function withExtraFields(hash, write) {
  const writer = new WireWriter();
  writer.bytes.push(...payloadBytes(hash));
  write(writer);
  return hashOf(writer.finish());
}

test('unknown top-level fields of every wire type are skipped and reported', () => {
  const state = {
    lat: 48.8584,
    lon: 2.2945,
    layerState: { enabledLayerIds: ['transit'] },
  };
  const hash = encodeShareView(state);
  const future = withExtraFields(hash, (w) => {
    w.uintField(40, 123456);
    w.bytesField(41, [9, 9, 9, 0xff, 0]);
    w.tag(42, WIRE_FIXED32).bytes.push(1, 2, 3, 4);
    w.tag(43, WIRE_FIXED64).bytes.push(1, 2, 3, 4, 5, 6, 7, 8);
    w.sintField(2000, -5);
  });
  const result = decodeOk(future);
  assert.deepEqual(result.state, decodeOk(hash).state);
  assert.deepEqual(
    result.unknownFields.map((u) => [u.scope, u.field, u.wireType]),
    [
      ['view', 40, 0],
      ['view', 41, 2],
      ['view', 42, 5],
      ['view', 43, 1],
      ['view', 2000, 0],
    ],
  );
});

test('unknown layer, panel and enum codes are skipped and reported', () => {
  const writer = new WireWriter();
  writer.bytes.push(1);
  writer.sintField(2, 100000);
  writer.bytesField(10, [...Array(20).fill(0), 1]);
  writer.bytesField(12, new WireWriter().varint(12 * 16 + 4 + 1).finish());
  writer.uintField(14, 99);
  const result = decodeOk(hashOf(writer.finish()));
  assert.equal(result.state.style, 'normal');
  assert.deepEqual(result.state.layerState.enabledLayerIds, []);
  assert.deepEqual(
    result.unknownFields.map((u) => [u.scope, u.field ?? u.code]),
    [
      ['enum:style', 99],
      ['layer', 160],
      ['panel', 12],
    ],
  );
});

test('entity-follow and unknown view kinds are refused explicitly', () => {
  const base = encodeShareView({ lat: 35.6762, lon: 139.6503, alt: 2500 });
  for (const kind of [1, 7, 'thing', 'future-view']) {
    const code = withExtraFields(base, (writer) => {
      if (typeof kind === 'number') writer.uintField(1, kind);
      else writer.textField(1, kind);
    });
    assert.deepEqual(decode(code), {
      ok: false,
      reason: 'unsupported-view-kind',
    });
  }
  for (const field of [1, 2, 3, 4]) {
    const oldEntity = withExtraFields(base, (writer) =>
      writer.bytesField(13, new WireWriter().uintField(field, 12345).finish()),
    );
    assert.deepEqual(decode(oldEntity), {
      ok: false,
      reason: 'unsupported-view-kind',
    });
  }
});

test('map enum names outside the code table travel as text and unknown styles stay inert', () => {
  const { state, unknownFields } = decodeOk(
    encodeShareView({ mapStack: 'future-map' }),
  );
  assert.equal(state.mapStack, 'future-map');
  assert.equal(unknownFields, undefined);
  const style = new WireWriter();
  style.bytes.push(1);
  style.textField(14, 'sepia');
  const result = decodeOk(hashOf(style.finish()));
  assert.equal(result.state.style, 'normal');
  assert.deepEqual(result.unknownFields, [
    { scope: 'enum:style', code: 'sepia' },
  ]);
});

test('retired styles and visual fields never restore configurable visuals', () => {
  for (const style of [1, 2, 3, 4, 5, 6, 'snow', 'thermal', 'noir']) {
    const writer = new WireWriter();
    writer.bytes.push(1);
    if (typeof style === 'number') writer.uintField(14, style);
    else writer.textField(14, style);
    for (const field of [9, 16, 17, 18, 19, 25, 26, 30])
      writer.uintField(field, 1);
    writer.bytesField(27, [1, 2]);
    const result = decodeOk(hashOf(writer.finish()));
    assert.deepEqual(result.state, createDefaultShareViewState());
    assert.deepEqual(
      result.unknownFields
        .filter((entry) => entry.field !== undefined)
        .map((entry) => entry.field),
      [9, 16, 17, 18, 19, 25, 26, 30, 27],
    );
  }
});

/* ---------------- integrity ---------------- */

test('malformed input is rejected with a reason, never thrown', () => {
  const good = payloadBytes(
    encodeShareView({
      lat: 10,
      lon: 20,
      layerState: { enabledLayerIds: ['transit'] },
    }),
  );
  const cases = {
    'not-a-string': [null, undefined, 42, {}],
    'too-long': ['A'.repeat(MAX_SHARE_VIEW_CHARS + 1)],
    'bad-base64': ['AQ==', 'A*Q', 'AQAAA', 's=AQc', '#AQc'],
    empty: [''],
    // A lone byte has no room for a check byte.
    truncated: ['AQ'],
    checksum: [
      encodeBase64Url([1, crc8([1]) ^ 1]),
      encodeBase64Url([...good, (crc8(good) + 1) % 256]),
    ],
    'unsupported-version': [hashOf([0]), hashOf([2, 8, 1])],
    'truncated ': [
      hashOf(good.slice(0, good.length - 1)),
      hashOf([1, 0x10]), // field 2 varint with no value
      hashOf([1, 0x52, 0x7f, 1]), // field 10 claims 127 bytes
      hashOf([1, 0x52, 0xff, 0xff, 0xff, 0x7f]), // absurd length
    ],
    'varint-overflow': [
      hashOf([1, 0x10, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]),
    ],
    'non-canonical-varint': [hashOf([1, 0x10, 0x82, 0x00])],
    'bad-wire-type': [hashOf([1, 0x13]), hashOf([1, 0x16])],
    'bad-field-number': [hashOf([1, 0x00])],
    'wire-type-mismatch': [
      hashOf([1, 0x12, 0x01, 0x00]),
      hashOf([1, 0x50, 0x01]),
    ],
    'duplicate-field': [hashOf([1, 0x10, 0x02, 0x10, 0x04])],
    'duplicate-entry': [hashOf([1, 0x62, 0x02, 0x31, 0x31])],
    'out-of-range': [
      hashOf([1, ...new WireWriter().sintField(2, 900001).finish()]),
    ],
    'bad-text': [
      hashOf([1, ...new WireWriter().bytesField(14, [0xc3, 0xa9]).finish()]),
    ],
  };
  for (const [label, inputs] of Object.entries(cases)) {
    const reason = label.trim();
    for (const input of inputs) {
      const result = decodeShareView(input, { nowMs: NOW_MS });
      assert.deepEqual(
        result,
        { ok: false, reason },
        `${reason}: ${String(input).slice(0, 40)}`,
      );
    }
  }
});

test('every truncation and single-byte corruption of real payloads is handled', () => {
  const random = rng(7);
  for (let i = 0; i < 60; i += 1) {
    const bytes = payloadBytes(encodeShareView(randomState(random)));
    for (let cut = 1; cut < bytes.length; cut += 1) {
      const result = decode(hashOf(bytes.slice(0, cut)));
      assert.equal(typeof result.ok, 'boolean');
    }
    for (let j = 0; j < 40; j += 1) {
      const corrupt = Uint8Array.from(bytes);
      corrupt[1 + Math.floor(random() * (corrupt.length - 1))] = Math.floor(
        random() * 256,
      );
      const result = decode(hashOf(corrupt));
      assert.equal(typeof result.ok, 'boolean');
      if (result.ok)
        assert.deepEqual(normalizeShareViewState(result.state), result.state);
    }
  }
});

/* ---------------- sizes ---------------- */

test('size: a camera-only place view', () => {
  const hash = assertRoundTrip({
    lat: 48.8584,
    lon: 2.2945,
    alt: 1200,
    heading: 120,
    pitch: -25,
  });
  assert.equal(hash.length, 24);
  const copied = assertRoundTrip({
    lat: 48.8584,
    lon: 2.2945,
    alt: 1200,
    heading: 120,
    pitch: -25,
    sharedAtMs: NOW_MS,
  });
  assert.equal(copied.length, 31);
});

test('the check byte rejects every single-character typo', () => {
  const ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const random = rng(0xc0de);
  let typos = 0;
  for (let i = 0; i < 40; i += 1) {
    const code = encodeShareView(randomState(random));
    for (let at = 0; at < code.length; at += 1) {
      for (const char of ALPHABET) {
        if (char === code[at]) continue;
        const typo = code.slice(0, at) + char + code.slice(at + 1);
        const result = decode(typo);
        assert.equal(result.ok, false, `${code} → ${typo}`);
        typos += 1;
      }
    }
  }
  assert.ok(typos > 50_000);
});

/* ---------------- review regressions ---------------- */

test('unknown detection names fall back to their defaults and are reported', () => {
  const writer = new WireWriter();
  writer.bytes.push(1);
  writer.textField(20, 'FUTURE').textField(22, 'GREEDY');
  const result = decodeOk(hashOf(writer.finish()));
  assert.equal(result.state.detectionMode, 'DENSE');
  assert.equal(result.state.detectionAllocation, 'ELASTIC');
  assert.deepEqual(result.unknownFields, [
    { scope: 'enum:detectionMode', code: 'FUTURE' },
    { scope: 'enum:detectionAllocation', code: 'GREEDY' },
  ]);
});

test('extreme and negative-zero numbers normalize to values the decoder returns', () => {
  assert.ok(Number.isFinite(normalizeShareViewState({ lon: 1e305 }).lon));
  assertRoundTrip({ lon: 1e305, lat: -1e305 });
  for (const state of [
    { lat: -0.00001 },
    { lon: -0.00001 },
    { alt: -0.2 },
    { pitch: -0.2 },
  ]) {
    assertRoundTrip(state);
    for (const value of Object.values(normalizeShareViewState(state)))
      assert.equal(Object.is(value, -0), false);
  }
});

test('reserved panels and future panel values are skipped, not applied', () => {
  const writer = new WireWriter();
  writer.bytes.push(1);
  writer.bytesField(
    12,
    new WireWriter()
      .varint(3 * 16 + 4 + 1)
      .varint(10 * 16 + 4 + 1)
      .varint(11 * 16 + 4 + 1)
      .varint(0 * 16 + 2 * 4 + 3)
      .finish(),
  );
  const result = decodeOk(hashOf(writer.finish()));
  assert.deepEqual(result.state.panelState, {
    specs: SHARE_VIEW_PANELS.filter(
      (panel) => panel.id !== 'control-panel',
    ).map((panel) => ({
      id: panel.id,
      collapsed: panel.collapsed,
      pinned: panel.pinnable ? false : null,
    })),
  });
  assert.equal(result.unknownFields.length, 4);
});

test('air-quality compact links retain the view and open on the US AQI by default', () => {
  const defaults = createDefaultLayerState();
  defaults.enabledLayerIds = ['air-quality'];
  assert.deepEqual(
    decodeOk(encodeShareView({ layerState: defaults })).state.layerState
      .options['air-quality'],
    { view: 'aqi' },
  );
  for (const view of ['PM2.5', 'PM10', 'O3', 'NO2', 'SO2', 'CO']) {
    const layerState = createDefaultLayerState();
    layerState.enabledLayerIds = ['air-quality'];
    layerState.options['air-quality'] = { view };
    assert.deepEqual(
      decodeOk(assertRoundTrip({ layerState })).state.layerState.options[
        'air-quality'
      ],
      { view },
    );
  }
});

test('the world time is written only away from live, and may lie ahead', () => {
  const at = (worldTime) =>
    decodeShareView(encodeShareView({ sharedAtMs: NOW_MS, worldTime }), {
      nowMs: NOW_MS,
    }).state.worldTime;
  assert.equal(at(null), null);
  assert.equal(at(NOW_MS - 3_600_000), NOW_MS - 3_600_000);
  // A forecast moment ahead of the link's creation is kept.
  assert.equal(at(NOW_MS + 86_400_000), NOW_MS + 86_400_000);
  // Before the 2026 epoch too: the field is zigzag.
  assert.equal(at(Date.UTC(2024, 0, 1)), Date.UTC(2024, 0, 1));
  // Past what a Date can hold: dropped, so the link opens live.
  assert.equal(at(8.8e15), null);
  assert.ok(
    encodeShareView({ sharedAtMs: NOW_MS, worldTime: NOW_MS - 1000 }).length >
      encodeShareView({ sharedAtMs: NOW_MS }).length,
  );
});

test('Data Library tokens round-trip and malformed ones are skipped', () => {
  const state = { lat: 1, lon: 2, library: ['00', '1z', '0a'] };
  const decoded = decodeShareView(encodeShareView(state));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.state.library, ['00', '1z', '0a']);
  // None on: no field, and the decoder reads no tokens.
  const none = decodeShareView(encodeShareView({ lat: 1, lon: 2 }));
  assert.equal(none.state.library, null);
  assert.deepEqual(normalizeLibraryTokens('01.!!.01.zz'), ['01', 'zz']);
  assert.equal(normalizeLibraryTokens(null), null);
  assert.deepEqual(normalizeLibraryTokens('x'.repeat(500)), []);
});

test('an explicitly empty Data Library selection has a canonical round trip', () => {
  assertRoundTrip({ library: [] });
});

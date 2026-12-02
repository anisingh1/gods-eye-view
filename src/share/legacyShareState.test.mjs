import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShareLinkManager } from '../sharelink.js';

import { VIEW_MAPS } from '../view/index.js';
import {
  HAL_EXAMPLE_HASH,
  pick,
  randomLayerState,
  rng,
} from '../testSupport/shareViewFixtures.mjs';
import {
  SHARE_VIEW_PANELS,
  decodeShareView,
  encodeShareView,
} from './viewCodec.js';
import {
  LEGACY_SHARE_STATE_KEYS,
  fromLegacyShareState,
  toLegacyShareState,
} from './legacyShareState.js';
import { bindFakeCesiumCamera } from '../testSupport/fakeCameraPort.mjs';

const DEG = Math.PI / 180;

function stubViewer(camera = {}) {
  return {
    camera: {
      changed: { addEventListener: () => () => {} },
      positionCartographic: camera.position ?? {
        latitude: 0,
        longitude: 0,
        height: 0,
      },
      heading: camera.heading ?? 0,
      pitch: camera.pitch ?? 0,
      roll: camera.roll ?? 0,
    },
  };
}

/** The long form's own parser, run on `hash`. */
function parseLegacy(hash) {
  const body = hash.startsWith('#') ? hash : `#${hash}`;
  globalThis.window = {
    location: { hash: body, href: `http://localhost/${body}` },
  };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(stubViewer()));
  const parsed = manager.parseInitialHash();
  manager.destroy();
  return parsed;
}

/**
 * The parsed state as a view: restore bookkeeping removed, and headings and
 * rolls wrapped into [0, 360) — the codec's one normalization of values the
 * long-form generator writes (Cesium can round 359.6° up to `roll=360`).
 */
function comparable(parsed) {
  const out = {};
  for (const key of LEGACY_SHARE_STATE_KEYS) out[key] = parsed[key];
  for (const key of ['heading', 'roll'])
    out[key] = ((out[key] % 360) + 360) % 360;
  return out;
}

/** Legacy hash → parsed state → codec → parsed state, asserting equality. */
function assertLegacyRoundTrip(hash) {
  const parsed = parseLegacy(hash);
  assert.ok(parsed, `long form parses: ${hash}`);
  const state = fromLegacyShareState(parsed);
  const encoded = encodeShareView(state);
  const decoded = decodeShareView(encoded, { nowMs: Date.now() });
  assert.equal(decoded.ok, true, decoded.reason);
  assert.deepEqual(decoded.state, state, 'codec state survives');
  assert.deepEqual(
    toLegacyShareState(decoded.state),
    comparable(parsed),
    'parsed long-form state survives',
  );
  return { parsed, state, encoded };
}

test('a retained real-session example survives the round trip compactly', () => {
  const { parsed, state, encoded } = assertLegacyRoundTrip(HAL_EXAMPLE_HASH);
  assert.equal(encoded, 'ARCg-SQYrah3ILAJKB4wO1IFAAAIAAFaAyAeZGIAKg');
  assert.equal(encoded.length, 42);
  assert.ok(encoded.length * 2 < HAL_EXAMPLE_HASH.length);
  assert.equal(parsed.roll, 360);
  assert.equal(state.roll, 0);
  assert.deepEqual(state.layerState.enabledLayerIds, [
    'local-firms',
    'transit',
  ]);
  assert.equal(state.layerState.options['local-firms'].minFrp, 50);
  assert.equal(state.layerState.options.wind.overlay, 'none');
  assert.deepEqual(
    state.panelState.specs.find((s) => s.id === 'recent-imagery-panel'),
    { id: 'recent-imagery-panel', collapsed: false, pinned: null },
  );
});

test('legacy unsupported visuals are ignored, never restored', () => {
  const normal = parseLegacy('v=2&lat=1&lon=2&dm=DENSE&dd=75');
  const retired = parseLegacy(
    'v=2&lat=1&lon=2&dm=DENSE&dd=75&style=thermal&sp=s.90&bloom=1&bi=80&bv=1&sharpen=0&si=1&hud=cyber&hv=0&hs=1&cr=1&sc=1&scf=80&sco=90&sce=99',
  );
  assert.deepEqual(fromLegacyShareState(retired), fromLegacyShareState(normal));
  const expected = toLegacyShareState(fromLegacyShareState(normal));
  assert.deepEqual(toLegacyShareState(fromLegacyShareState(retired)), expected);
  for (const key of [
    'styleParams',
    'bloom',
    'bloomIntensity',
    'bloomVersion',
    'sharpen',
    'sharpenIntensity',
    'hudVariant',
    'hudVisible',
    'hudSonar',
    'celestialRing',
    'scopeEnabled',
    'scopeFeatherPct',
    'scopeOpacityPct',
    'scopeTerminusPct',
  ])
    assert.equal(Object.hasOwn(retired, key), false, key);
  assert.equal(retired.style, 'normal');
});

test('links from earlier long-form versions keep retained settings', () => {
  for (const hash of [
    'lat=10&lon=20',
    'lat=37.7749&lon=-122.4194&alt=800&heading=0&pitch=-35&dm=BALANCED&dd=50&da=elastic&kf=16&ko=0&map=photoreal',
    'v=2&lat=1&lon=2&l=j.w&lo=w.f.50',
    'v=2&lat=1&lon=2&l=',
    'v=2&lat=1&lon=2&l=k.r&lo=r.f.g-jazz_r.v.35',
    'v=2&lat=1&lon=2&ui=i.c.0',
    'v=2&lat=1&lon=2&dm=GOD&dd=10&at=1767225600',
  ])
    assertLegacyRoundTrip(hash);
  const old = fromLegacyShareState(parseLegacy('lat=10&lon=20'));
  assert.deepEqual(
    [old.detectionOutsideOpacityPct, old.detectionFadePct],
    [5, 16],
  );
});

/** A long-form link written by the real generator from random live state. */
function generatedLegacyHash(random) {
  const int = (min, max) => min + Math.floor(random() * (max - min + 1));
  globalThis.window = { location: { hash: '', href: 'http://localhost/' } };
  const manager = new ShareLinkManager(
    bindFakeCesiumCamera(
      stubViewer({
        position: {
          latitude: (int(-899999, 899999) / 1e4) * DEG,
          longitude: (int(-1799999, 1799999) / 1e4) * DEG,
          height: pick(random, [int(-50, 3000), int(0, 30_000_000)]),
        },
        heading: int(0, 359) * DEG + (random() < 0.1 ? 0.99 * DEG : 0),
        pitch: int(-90, 0) * DEG,
        roll: pick(random, [0, 359.7 * DEG, int(0, 359) * DEG]),
      }),
    ),
  );
  manager.onDisplayChange({
    detectionMode: pick(random, ['OFF', 'SPARSE', 'BALANCED', 'DENSE']),
    detectionDensity: pick(random, [0, 25, 50, 75, 100]),
    detectionAllocation: pick(random, ['ELASTIC', 'WEIGHTED']),
    detectionFadePct: int(0, 40),
    detectionOutsideOpacityPct: int(0, 100),
    mapStack: pick(random, VIEW_MAPS),
  });
  if (random() < 0.8) {
    const layerState = randomLayerState(random);
    manager.setLayerStateProvider(() => layerState);
  }
  if (random() < 0.8) {
    const panelState = {
      specs: SHARE_VIEW_PANELS.filter(() => random() < 0.9).map((panel) => ({
        id: panel.id,
        collapsed: random() < 0.7,
        ...(panel.pinnable ? { pinned: random() < 0.3 } : {}),
      })),
    };
    manager.setPanelStateProvider(() => panelState);
  }
  const params = manager._buildHashParams();
  if (random() < 0.7)
    params.set('at', String(int(1_600_000_000, Math.floor(Date.now() / 1000))));
  manager.destroy();
  return params.toString();
}

test('links written by the long-form generator survive the compact form', () => {
  const random = rng(0xc0dec);
  let totalLegacy = 0;
  let totalCompact = 0;
  for (let i = 0; i < 400; i += 1) {
    const hash = generatedLegacyHash(random);
    const { encoded } = assertLegacyRoundTrip(hash);
    totalLegacy += hash.length;
    totalCompact += encoded.length;
  }
  // Even random states, far from defaults, are under half the length.
  assert.ok(
    totalCompact * 2 < totalLegacy,
    `${totalCompact} vs ${totalLegacy}`,
  );
});

test('the converter ignores non-objects and restore bookkeeping', () => {
  // A malformed v2 layer list is reported by the long-form parser; the view
  // itself simply has no layer set.
  const invalid = parseLegacy('v=2&lat=1&lon=2&l=j.unknown');
  assert.equal(invalid.layerStateInvalid, true);
  assert.equal(fromLegacyShareState(invalid).layerState, null);
  assert.equal(fromLegacyShareState(null), null);
  const parsed = parseLegacy(HAL_EXAMPLE_HASH);
  assert.ok(parsed.restoreAuthority);
  const state = fromLegacyShareState(parsed);
  assert.equal(Object.hasOwn(state, 'restoreAuthority'), false);
  assert.equal(Object.hasOwn(state, 'layerStateInvalid'), false);
});

test('the converter knows every key of the long form’s parsed state', () => {
  // A key the converter does not list would silently drop out of share codes.
  globalThis.window = { location: { hash: '', href: 'http://localhost/' } };
  const manager = new ShareLinkManager(bindFakeCesiumCamera(stubViewer({})));
  const parsed = manager._parseShareHash('v=2&lat=1&lon=2');
  assert.deepEqual(
    Object.keys(parsed).sort(),
    [...LEGACY_SHARE_STATE_KEYS].sort(),
  );
  manager.destroy();
});

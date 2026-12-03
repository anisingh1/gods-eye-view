/**
 * Conversion between the long share-link form's parsed state (what
 * `ShareLinkManager.parseInitialHash()` returns for `#v=2&lat=…`) and the
 * compact share-view state of viewCodec.js.
 *
 * The two use the same field names; the compact form adds `view`.
 */

import { normalizeShareViewState } from './viewCodec.js';

/** Fields of the long form's parsed state, in its own order. */
export const LEGACY_SHARE_STATE_KEYS = Object.freeze([
  'lat',
  'lon',
  'alt',
  'heading',
  'pitch',
  'roll',
  'style',
  'detectionMode',
  'detectionDensity',
  'detectionAllocation',
  'detectionFadePct',
  'detectionOutsideOpacityPct',
  'mapStack',
  'layerState',
  'layerStateInvalid',
  'panelState',
  'library',
  'sharedAtMs',
]);

/**
 * A compact share-view state from a parsed long-form state. Restore bookkeeping
 * (`restoreAuthority`, `layerStateInvalid`) is not part of a view.
 */
export function fromLegacyShareState(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const picked = {};
  for (const key of LEGACY_SHARE_STATE_KEYS) {
    if (key !== 'layerStateInvalid' && Object.hasOwn(parsed, key))
      picked[key] = parsed[key];
  }
  return normalizeShareViewState(picked);
}

/**
 * The parsed long-form state for a compact share-view state, ready for
 * `ShareLinkManager.applyState`.
 */
export function toLegacyShareState(input) {
  const state = normalizeShareViewState(input);
  const legacy = {};
  for (const key of LEGACY_SHARE_STATE_KEYS) legacy[key] = state[key];
  legacy.layerStateInvalid = false;
  return legacy;
}

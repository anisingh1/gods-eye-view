/**
 * Detection-overlay tier key for a traffic contact's flow bucket. Brackets
 * retain the congestion classification alongside the in-scene dot colors
 * (veh_jam / veh_slow / veh_free / veh_nodata).
 *
 * Callers pass 'sim' for LIVE-mode roads TomTom has no data for; in
 * keyless mode they must pass null so contacts keep the stock 'vehicle'
 * tier — the keyless experience stays byte-identical.
 *
 * @param {'free'|'slow'|'jam'|'sim'|null|undefined} bucket - Flow bucket.
 * @returns {string|null} Tier key, or null (no override → stock 'vehicle').
 */
export function trafficBucketTier(bucket) {
  if (bucket === 'free' || bucket === 'slow' || bucket === 'jam')
    return `veh_${bucket}`;
  if (bucket === 'sim') return 'veh_nodata';
  return null;
}

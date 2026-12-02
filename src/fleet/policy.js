export const MODEL_ADD_M = 3000;
export const MODEL_KEEP_M = 3600;
export const MODEL_ALT_CEIL_M = 30000 + MODEL_KEEP_M;
export const MODEL_MAX = 150;
export const MODEL_MAX_ALL = 350;

/** Shared true-size fleet model handover and bounded rendering cadence. */
export const FLEET_MODEL_POLICY = Object.freeze({
  altitudeCeilingM: MODEL_ALT_CEIL_M,
  cap: MODEL_MAX,
  capAll: MODEL_MAX_ALL,
  addM: MODEL_ADD_M,
  keepM: MODEL_KEEP_M,
  intervalMs: 80,
});

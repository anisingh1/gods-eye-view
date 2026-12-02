import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LOCAL_OVERLAY_COHORT_LIMIT } from '../data/localGeojsonCore.js';
import { FIRMS_AMBIENT_COHORT_LIMIT } from '../data/firmsLabels.js';

import { AMBIENT_CARD_COLLISION_CAPACITY } from './worldOverlay.js';

import { RADIO_OVERLAY_COHORT_LIMIT } from '../data/radio.js';
import { CABLE_REFERENCE_LABEL_WINNER_CAP } from '../layers/submarineCables/index.js';
import { AIR_QUALITY_OVERLAY_COHORT_LIMIT } from '../layers/airQuality/model.js';
import { isCalibratedAllocationRuntime } from '../../scripts/run-unit-tests.mjs';

/** GC-bracketed steady-frame budgets for retained overlay sources and detection. */
const WORKLOADS = [
  {
    name: 'below collision capacity',
    entries: 60,
    candidates: 60,
    maxBytesPerFrame: 4100,
    saturated: false,
  },
  {
    name: 'above collision capacity',
    entries: 250,
    candidates: 250,
    maxBytesPerFrame: 13_000,
    saturated: true,
  },
  {
    name: 'with both local infrastructure sources live',
    profile: 'local-infrastructure',
    entries: LOCAL_OVERLAY_COHORT_LIMIT * 2,
    candidates: LOCAL_OVERLAY_COHORT_LIMIT * 2,
    maxBytesPerFrame: 49_000,
    saturated: true,
  },
  {
    name: 'with infrastructure, FIRMS, cable labels and radio live',
    profile: 'all-live-radio',
    entries:
      LOCAL_OVERLAY_COHORT_LIMIT * 2 +
      FIRMS_AMBIENT_COHORT_LIMIT +
      RADIO_OVERLAY_COHORT_LIMIT +
      1 +
      CABLE_REFERENCE_LABEL_WINNER_CAP,
    candidates:
      LOCAL_OVERLAY_COHORT_LIMIT * 2 +
      FIRMS_AMBIENT_COHORT_LIMIT +
      RADIO_OVERLAY_COHORT_LIMIT +
      1 +
      CABLE_REFERENCE_LABEL_WINNER_CAP,
    maxBytesPerFrame: 182_000,
    maxBytesPerCandidatePerFrame: 225,
    saturated: true,
    ambientCardCapacity: AMBIENT_CARD_COLLISION_CAPACITY,
  },
  {
    name: 'with infrastructure and FIRMS live',
    profile: 'phase3-firms',
    entries: LOCAL_OVERLAY_COHORT_LIMIT * 2 + FIRMS_AMBIENT_COHORT_LIMIT,
    candidates: LOCAL_OVERLAY_COHORT_LIMIT * 2 + FIRMS_AMBIENT_COHORT_LIMIT,
    maxBytesPerFrame: 53_600,
    saturated: true,
    ambientCardCapacity: AMBIENT_CARD_COLLISION_CAPACITY,
  },

  {
    // Cables publish up to 160 ambient labels, saturating the 96 collision slots.
    // This row isolates their cost. The all-live aggregate covers their interactions.
    // Node 24.19 measures a median of 17,015 B/frame (106.3 B/candidate). The 19,000
    // budget gives ~11.7% headroom and the shared 154 B/candidate ceiling applies.
    name: 'with the bounded submarine-cable reference cohort',
    profile: 'submarine-cables',
    entries: CABLE_REFERENCE_LABEL_WINNER_CAP,
    candidates: CABLE_REFERENCE_LABEL_WINNER_CAP,
    maxBytesPerFrame: 19_000,
    saturated: true,
  },
  {
    // The air-quality station cohort on its own. Measured standalone rather
    // than stacked on the Phase-5 host (the submarine-cable precedent): these
    // stations are sparse and, with the single registered provider,
    // continental, so what matters is its own cohort cost.
    //
    // Re-measured against the current worker: median 3,900 B/frame, max 4,114,
    // and 85.7 B/candidate at the ceiling — inside the shared 154 B/candidate
    // bound, so no per-source exception is taken. The 5,200 frame budget
    // carries 26.4% headroom over the measured maximum.
    name: 'with the air-quality station cohort live',
    profile: 'air-quality',
    entries: AIR_QUALITY_OVERLAY_COHORT_LIMIT,
    candidates: AIR_QUALITY_OVERLAY_COHORT_LIMIT,
    maxBytesPerFrame: 5_200,
    saturated: true,
  },
  {
    name: 'with the Dense detection lane active over 5,000 observations',
    profile: 'phase6-detection',
    entries: 5_000,
    candidates: 5_000,
    maxBytesPerFrame: 700_000,
    detectionLabelBudget: 56,
    saturated: false,
  },
];

/** Scale-invariant ceiling shared by every production-shape workload. */
const MAX_BYTES_PER_CANDIDATE_PER_FRAME = 154;

const WORKER_PATH = fileURLToPath(
  new URL('./worldOverlayAllocation.worker.mjs', import.meta.url),
);

const CALIBRATED_ALLOCATION_RUNTIME = isCalibratedAllocationRuntime();

function runAllocationProbe(entryCount, profile = 'generic') {
  // Compile hot functions synchronously so the gate measures the calibrated
  // top optimization tier even when the parent unit suite is CPU-saturated.
  // With concurrent recompilation, the fixed frame warmup races TurboFan and
  // this worker nondeterministically measures a lower tier instead.
  const result = spawnSync(
    process.execPath,
    ['--expose-gc', '--no-concurrent-recompilation', WORKER_PATH],
    {
      encoding: 'utf8',
      timeout: 180_000,
      env: {
        ...process.env,
        GEV_ALLOC_ENTRIES: String(entryCount),
        GEV_ALLOC_PROFILE: profile,
      },
    },
  );
  if (result.error)
    throw new Error(`probe failed to spawn: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `probe exited with ${result.status}: ${String(result.stderr).slice(0, 400)}`,
    );
  }
  const line = String(result.stdout).trim().split('\n').filter(Boolean).at(-1);
  if (!line) throw new Error('probe produced no output');
  let payload;
  try {
    payload = JSON.parse(line);
  } catch (error) {
    throw new Error(`probe output was not JSON: ${error.message}`);
  }
  if (payload.ok !== true)
    throw new Error(`probe unavailable: ${payload.reason}`);
  return payload;
}

for (const workload of WORKLOADS) {
  test(`steady moving-source frames stay in budget ${workload.name}`, (t) => {
    if (!CALIBRATED_ALLOCATION_RUNTIME) {
      return t.skip(
        `allocation budgets are calibrated for Node 24 or 26; running ${process.versions.node}`,
      );
    }
    const payload = runAllocationProbe(workload.entries, workload.profile);

    // Workload guards: a probe that stopped painting, stopped re-solving, or
    // quietly shrank its cohort would report a flattering number for the wrong
    // reason. Painted count is deliberately NOT pinned to the entry count.
    assert.equal(payload.entryCount, workload.entries);
    assert.equal(
      payload.candidateCount,
      workload.candidates,
      'bounded cohorts changed unexpectedly',
    );
    assert.equal(payload.profile, workload.profile || 'generic');
    if (workload.ambientCardCapacity != null) {
      assert.equal(payload.ambientCardCapacity, workload.ambientCardCapacity);
    }
    if (workload.detectionLabelBudget != null) {
      assert.equal(
        payload.detectionCollectiveLabelBudget,
        workload.detectionLabelBudget,
      );
      assert.equal(
        payload.detectionSelectedCount,
        workload.detectionLabelBudget,
      );
    }
    assert.ok(payload.paintedCount > 0, 'probe painted nothing');
    assert.ok(payload.solveCount > 0, 'probe never exercised an arbiter solve');
    assert.ok(payload.measuredFrames >= 400, 'probe measured too few frames');
    if (workload.saturated) {
      assert.ok(
        payload.paintedCount < payload.candidateCount,
        'workload was supposed to exceed the domain collision capacity',
      );
    }

    const report =
      `${payload.candidateCount} candidates / ${payload.paintedCount} painted` +
      `, median ${payload.medianBytesPerFrame.toFixed(0)} B/frame` +
      ` (max ${payload.maxBytesPerFrame.toFixed(0)})` +
      `, median ${payload.medianBytesPerCandidatePerFrame.toFixed(1)} B/candidate/frame` +
      ` over ${payload.measuredFrames} frames and ${payload.solveCount} solves` +
      `; chunks: ${payload.chunkBytesPerFrame.map((value) => value.toFixed(0)).join(', ')}`;

    assert.ok(
      payload.medianBytesPerFrame <= workload.maxBytesPerFrame,
      `world-overlay steady frame exceeded ${workload.maxBytesPerFrame} B/frame: ${report}`,
    );
    assert.ok(
      payload.medianBytesPerCandidatePerFrame <=
        (workload.maxBytesPerCandidatePerFrame ??
          MAX_BYTES_PER_CANDIDATE_PER_FRAME),
      `world-overlay steady frame exceeded ${
        workload.maxBytesPerCandidatePerFrame ??
        MAX_BYTES_PER_CANDIDATE_PER_FRAME
      } B/candidate: ${report}`,
    );
  });
}

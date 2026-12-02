import { bindOverlayPorts } from '../testSupport/fakeOverlayPorts.mjs';
import * as Cesium from 'cesium';
import {
  AMBIENT_CARD_COLLISION_CAPACITY,
  destroyWorldOverlay,
  getWorldOverlayDiagnostics,
  initWorldOverlay,
  setOverlayEntries,
} from './worldOverlay.js';
import {
  LOCAL_OVERLAY_COHORT_LIMIT,
  createLocalInfrastructureOverlayEntry,
} from '../data/localGeojsonCore.js';
import {
  FIRMS_AMBIENT_COHORT_LIMIT,
  FIRMS_OVERLAY_SOURCE_ID,
} from '../data/firmsLabels.js';
import { applyFirmsOverlayPolicy } from '../testSupport/firmsLayer.mjs';

import {
  AIR_QUALITY_OVERLAY_COHORT_LIMIT,
  AIR_QUALITY_OVERLAY_COLLISION_CAPACITY,
  AIR_QUALITY_OVERLAY_SOURCE_ID,
  createAirQualityOverlayEntry,
} from '../layers/airQuality/model.js';

import {
  createRadioClusterOverlayEntry,
  createRadioSelectedOverlayEntry,
  RADIO_OVERLAY_COHORT_LIMIT,
  RADIO_OVERLAY_SOURCE_ID,
  RADIO_OVERLAY_SOURCE_OPTIONS,
} from '../data/radio.js';
import {
  CABLE_OVERLAY_COLLISION_CAPACITY,
  CABLE_OVERLAY_SOURCE_ID,
  CABLE_REFERENCE_LABEL_WINNER_CAP,
  createCableOverlayEntry,
} from '../layers/submarineCables/index.js';
import {
  destroyDetection,
  getDetectionDiagnostics,
  initDetection,
  setDetectionTuning,
  setMode as setDetectionMode,
} from '../data/detection.js';
import { withEntityRecord } from '../data/entityRecords.js';

/**
 * @module worldOverlayAllocation.worker
 * @description GC-bracketed allocation probe for the world-overlay steady
 * frame. Runs as a `node --expose-gc` child so the unit gate can assert a
 * bytes-per-painted-entry-per-frame budget without requiring `--expose-gc`
 * on the whole test runner. Emits one JSON line on stdout.
 *
 * The workload is deterministic: a fixed-seed grid of moving entries, a
 * non-recording Canvas2D stub (so the probe measures the overlay and not the
 * harness), and a fixed virtual clock stepped at 16 ms per frame.
 */

const ENTRY_COUNT = Number(process.env.GEV_ALLOC_ENTRIES) || 60;
const PROFILE = process.env.GEV_ALLOC_PROFILE || 'generic';
// Long enough for every frame-path function to reach the top optimizing tier
// (V8 boxes intermediate doubles below TurboFan, which is not the steady state
// a 60 fps browser session ever sits in).
const WARMUP_FRAMES = 3000;
// Measured frames are split into GC-bracketed chunks. A chunk's heap delta is
// (allocated - collected), so a chunk can only ever UNDER-report; the reported
// median is immune to a single anomalous chunk, and the maximum is the
// tightest sound estimate of the steady rate.
const CHUNK_FRAMES = 48;
const CHUNK_COUNT = 10;
const STABILIZATION_CHUNKS = 6;
const FRAME_MS = 16;
const VIEWPORT_WIDTH = 1600;
const VIEWPORT_HEIGHT = 900;

/** Deterministic 32-bit LCG so the workload never varies between runs. */
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Canvas2D stub that records nothing; recording would dominate the delta. */
function silentContext() {
  return {
    font: '',
    filter: 'none',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    measureText(text) {
      return { width: String(text).length * 6 };
    },
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    rect() {},
    clip() {},
    roundRect() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillRect() {},
    fillText() {},
    drawImage() {},
  };
}

function installMockEnvironment({ width, height, dpr }) {
  const byId = new Map();
  const ctx = silentContext();
  let currentTime = 0;
  Object.defineProperty(globalThis, 'performance', {
    configurable: true,
    value: { now: () => currentTime },
  });
  Date.now = () => currentTime;
  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
    roundRect() {}
    arcTo() {}
    closePath() {}
  };

  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.id = '';
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this.dataset = {};
      this.hidden = false;
      this.width = 0;
      this.height = 0;
      this.clientWidth = width;
      this.clientHeight = height;
      this._rect = { left: 0, top: 0, width, height };
    }

    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      if (child.id) byId.set(child.id, child);
      return child;
    }

    insertBefore(child) {
      return this.appendChild(child);
    }

    setAttribute(name, value) {
      if (name === 'id') this.id = String(value);
      else this[name] = String(value);
      if (this.id) byId.set(this.id, this);
    }

    getBoundingClientRect() {
      return this._rect;
    }

    getContext() {
      return this.tagName === 'CANVAS' ? ctx : null;
    }

    querySelector(selector) {
      const wanted = selector.slice(1);
      for (const child of this.children) if (child.id === wanted) return child;
      return null;
    }

    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(
          (child) => child !== this,
        );
      }
      if (this.id) byId.delete(this.id);
      this.parentElement = null;
    }

    get nextSibling() {
      return null;
    }
  }

  const body = new MockElement('body');
  body.classList = {
    contains() {
      return false;
    },
  };
  const document = {
    body,
    createElement(tagName) {
      return new MockElement(tagName);
    },
    getElementById(id) {
      return byId.get(id) || null;
    },
    querySelector(selector) {
      return byId.get(selector.slice(1)) || null;
    },
    querySelectorAll(selector) {
      const element = selector.startsWith('#')
        ? byId.get(selector.slice(1))
        : null;
      return element ? [element] : [];
    },
  };

  const window = {
    devicePixelRatio: dpr,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle() {
      return { display: 'block', visibility: 'visible', opacity: '1' };
    },
  };

  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.document = document;
  globalThis.window = window;

  const container = new MockElement('div');
  container.id = 'cesiumContainer';
  body.appendChild(container);

  // Array-backed so raising a frame allocates nothing: the harness floor has
  // to stay far below the budget the gate asserts.
  class MockEvent {
    constructor() {
      this.listeners = [];
    }

    addEventListener(listener) {
      this.listeners.push(listener);
      return () => {
        this.listeners.length = 0;
      };
    }

    raise() {
      for (let i = 0; i < this.listeners.length; i++) this.listeners[i]();
    }
  }

  const postRender = new MockEvent();
  const viewer = {
    container,
    canvas: { clientWidth: width, clientHeight: height },
    camera: {
      positionWC: new Cesium.Cartesian3(0, 0, 10_000_000),
      positionCartographic: { height: 1000 },
      viewMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
      frustum: {
        projectionMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
      },
      moveEnd: new MockEvent(),
    },
    scene: { postRender, requestRender() {} },
  };
  bindOverlayPorts(viewer);

  return {
    viewer,
    postRender,
    advanceTime(ms) {
      currentTime += ms;
    },
  };
}

function buildWorkload(count) {
  const random = makeRandom(0x5eed1234);
  const positions = [];
  const drifts = [];
  const entries = [];
  // A roughly 16:9 grid spanning the frustum, so the cohort keeps the same
  // on-screen density whatever the entry count is.
  const columns = Math.max(1, Math.ceil(Math.sqrt((count * 16) / 9)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const spanX = columns > 1 ? 1.72 / (columns - 1) : 0;
  const spanY = rows > 1 ? 1.64 / (rows - 1) : 0;
  for (let index = 0; index < count; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const baseX = -0.86 + column * spanX;
    const baseY = -0.82 + row * spanY;
    positions.push(new Cesium.Cartesian3(baseX, baseY, 0));
    drifts.push({
      baseX,
      baseY,
      phase: random() * Math.PI * 2,
      rate: 0.35 + random() * 0.4,
    });
    const position = positions[index];
    entries.push({
      id: `mover-${index}`,
      position: () => position,
      variant: 'label',
      // i18n-ignore: benchmark fixture
      title: `TRK ${1000 + index}`,
      details: [`ALT ${10_000 + index * 25}`],
      priority: index % 7,
      interactive: true,
      horizonCull: false,
      edgeFade: 'none',
      collisionGroup: 'movers',
    });
  }
  return { entries, positions, drifts };
}

function buildLocalInfrastructureWorkload(count) {
  const workload = buildWorkload(count);
  const split = Math.ceil(count / 2);
  const datacenters = [];
  const dams = [];
  for (let index = 0; index < workload.entries.length; index++) {
    const sourceId = index < split ? 'local-datacenters' : 'local-dams';
    const isDatacenter = sourceId === 'local-datacenters';
    const entry = createLocalInfrastructureOverlayEntry({
      id: `${isDatacenter ? 'dc' : 'dam'}-${index}`,
      layerId: sourceId,
      position: workload.entries[index].position,
      properties: isDatacenter
        ? {
            tags: {
              name: `DC ${1000 + index}`,
              operator: `Operator ${index % 17}`,
              'capacity:it_load': `${20 + (index % 40)} MW`,
            },
          }
        : {
            name: `Dam ${1000 + index}`,
            tags: { associated_river: `River ${index % 23}` },
          },
      priority: index % 7,
      accent: isDatacenter ? '#00ffff' : '#0088ff',
    });
    // The allocation harness uses identity view/projection matrices, so its
    // positions are normalized screen coordinates rather than WGS84 points.
    // Only horizon culling is disabled; every allocation-relevant production
    // field and the two real source registrations stay intact.
    entry.horizonCull = false;
    (isDatacenter ? datacenters : dams).push(entry);
  }
  return {
    ...workload,
    registrations: [
      {
        sourceId: 'local-datacenters',
        entries: datacenters,
        options: {
          collisionCapacity: 96,
          cohortLimit: LOCAL_OVERLAY_COHORT_LIMIT,
        },
      },
      {
        sourceId: 'local-dams',
        entries: dams,
        options: {
          collisionCapacity: 96,
          cohortLimit: LOCAL_OVERLAY_COHORT_LIMIT,
        },
      },
    ],
  };
}

function buildPhase3FirmsWorkload(count) {
  const localCount = LOCAL_OVERLAY_COHORT_LIMIT * 2;
  const expectedCount = localCount + FIRMS_AMBIENT_COHORT_LIMIT;
  if (count !== expectedCount)
    throw new Error(`phase3-firms requires ${expectedCount} entries`);
  const workload = buildWorkload(count);
  const datacenters = [];
  const dams = [];
  const firms = [];
  for (let index = 0; index < workload.entries.length; index++) {
    const position = workload.entries[index].position;
    if (index < localCount) {
      const isDatacenter = index < LOCAL_OVERLAY_COHORT_LIMIT;
      const sourceId = isDatacenter ? 'local-datacenters' : 'local-dams';
      const entry = createLocalInfrastructureOverlayEntry({
        id: `${isDatacenter ? 'dc' : 'dam'}-${index}`,
        layerId: sourceId,
        position,
        properties: isDatacenter
          ? {
              tags: { name: `DC ${index}`, operator: `Operator ${index % 17}` },
            }
          : {
              name: `Dam ${index}`,
              tags: { associated_river: `River ${index % 23}` },
            },
        priority: index % 7,
        accent: isDatacenter ? '#00ffff' : '#0088ff',
      });
      entry.horizonCull = false;
      (isDatacenter ? datacenters : dams).push(entry);
      continue;
    }
    const fireIndex = index - localCount;
    firms.push(
      applyFirmsOverlayPolicy(
        {
          id: `fire:${fireIndex}`,
          position,
          gapPx: 10,
          accent: '224, 82, 82',
          // i18n-ignore: benchmark fixture
          title: `▲ ${50 + fireIndex} MW`,
          details: ['high · 2h · N20'],
          selected: false,
          priority: 100 - fireIndex,
        },
        12_000_000,
      ),
    );
    firms.at(-1).horizonCull = false;
  }
  return {
    ...workload,
    registrations: [
      {
        sourceId: 'local-datacenters',
        entries: datacenters,
        options: {
          collisionCapacity: 96,
          cohortLimit: LOCAL_OVERLAY_COHORT_LIMIT,
        },
      },
      {
        sourceId: 'local-dams',
        entries: dams,
        options: {
          collisionCapacity: 96,
          cohortLimit: LOCAL_OVERLAY_COHORT_LIMIT,
        },
      },
      {
        sourceId: FIRMS_OVERLAY_SOURCE_ID,
        entries: firms,
        options: {
          collisionCapacity: FIRMS_AMBIENT_COHORT_LIMIT,
          cohortLimit: FIRMS_AMBIENT_COHORT_LIMIT,
        },
      },
    ],
    ambientCardCapacity: AMBIENT_CARD_COLLISION_CAPACITY,
  };
}

function buildAllLiveRadioWorkload(count) {
  const baseCount = LOCAL_OVERLAY_COHORT_LIMIT * 2 + FIRMS_AMBIENT_COHORT_LIMIT;
  const expectedCount =
    baseCount +
    RADIO_OVERLAY_COHORT_LIMIT +
    1 +
    CABLE_REFERENCE_LABEL_WINNER_CAP;
  if (count !== expectedCount)
    throw new Error(`all-live-radio requires ${expectedCount} entries`);
  const workload = buildPhase3FirmsWorkload(baseCount);
  appendSubmarineCableWorkload(workload, CABLE_REFERENCE_LABEL_WINNER_CAP);
  const entries = [];
  for (let index = 0; index < RADIO_OVERLAY_COHORT_LIMIT; index += 1) {
    const position = new Cesium.Cartesian3(
      -0.72 + (index % 8) * 0.18,
      -0.64 + Math.floor(index / 8) * 0.16,
      0,
    );
    workload.positions.push(position);
    workload.drifts.push({
      baseX: position.x,
      baseY: position.y,
      phase: index * 0.21,
      rate: 0.35,
    });
    const entry = createRadioClusterOverlayEntry({
      id: `cluster-${index}`,
      position: () => position,
      text: `${3 + index} NEWS`,
      accent: '#44adff',
      stationCount: 3 + index,
    });
    entry.horizonCull = false;
    entries.push(entry);
  }
  const selectedPosition = new Cesium.Cartesian3(0.08, 0.12, 0);
  workload.positions.push(selectedPosition);
  workload.drifts.push({
    baseX: selectedPosition.x,
    baseY: selectedPosition.y,
    phase: 0.5,
    rate: 0.4,
  });
  const selectedEntry = createRadioSelectedOverlayEntry(
    {
      id: 'selected',
      name: 'ALLOCATION RADIO',
      tags: ['news'],
    },
    () => selectedPosition,
  );
  selectedEntry.horizonCull = false;
  entries.push(selectedEntry);
  workload.registrations.push({
    sourceId: RADIO_OVERLAY_SOURCE_ID,
    entries,
    options: RADIO_OVERLAY_SOURCE_OPTIONS,
  });
  return workload;
}

/**
 * Append the submarine-cable reference cohort (2026-08-18 host migration):
 * the full 160-winner ambient-label field a mid-ocean camera can produce,
 * mixing cable and landing-point accents. Per-frame drift republishes
 * nothing (the real source republishes at 2 Hz and skips identical
 * cohorts); the probe measures the host's steady projection/solve/paint
 * cost for the source shape. Shared by the isolated row and the all-live
 * aggregate.
 */
function appendSubmarineCableWorkload(workload, count) {
  const entries = [];
  for (let index = 0; index < count; index++) {
    const column = index % 16;
    const row = Math.floor(index / 16);
    const baseX = -0.84 + column * 0.112;
    const baseY = -0.78 + row * 0.164;
    const position = new Cesium.Cartesian3(baseX, baseY, 0);
    workload.positions.push(position);
    workload.drifts.push({
      baseX,
      baseY,
      phase: index * 0.23,
      rate: 0.33 + (index % 5) * 0.04,
    });
    const kind = index % 3 === 0 ? 'cable' : 'landing-point';
    const entry = createCableOverlayEntry({
      id: `${kind}-reference-${index}-alloc`,
      kind,
      label:
        // i18n-ignore: benchmark fixture
        kind === 'cable' ? `Cable System ${index}` : `Landing Point ${index}`,
      tip: position,
      distanceM: 200_000 + index * 40_000,
    });
    entry.horizonCull = false;
    // The mock camera sits beyond the source's real 9,000 km label range;
    // lift the range gate (an environment adjustment like horizonCull) so the
    // probe measures painting labels, not distance-culling them.
    entry.maxDistance = Number.POSITIVE_INFINITY;
    entries.push(entry);
  }
  workload.registrations.push({
    sourceId: CABLE_OVERLAY_SOURCE_ID,
    entries,
    options: {
      cohortLimit: CABLE_REFERENCE_LABEL_WINNER_CAP,
      collisionCapacity: CABLE_OVERLAY_COLLISION_CAPACITY,
    },
  });
  return workload;
}

function buildSubmarineCablesWorkload(count) {
  if (count !== CABLE_REFERENCE_LABEL_WINNER_CAP) {
    throw new Error(
      `submarine-cables requires ${CABLE_REFERENCE_LABEL_WINNER_CAP} entries`,
    );
  }
  return appendSubmarineCableWorkload(
    { entries: [], positions: [], drifts: [], registrations: [] },
    count,
  );
}

/**
 * The air-quality station cohort at full size.
 *
 * Measured standalone (the submarine-cable precedent) rather than stacked on
 * the Phase-5 host: air-quality stations are sparse and, with the single
 * currently-registered provider, continental — so the question a budget has to
 * answer is what its own cohort costs, not what it adds to a worldwide worst
 * case it never shares a viewport with. The entry shape is the same static
 * `ambient-label` the earthquake layer publishes, so the per-candidate ceiling
 * is the meaningful gate.
 */
function buildAirQualityWorkload(count) {
  if (count !== AIR_QUALITY_OVERLAY_COHORT_LIMIT) {
    throw new Error(
      `air-quality requires ${AIR_QUALITY_OVERLAY_COHORT_LIMIT} entries`,
    );
  }
  const workload = {
    entries: [],
    positions: [],
    drifts: [],
    registrations: [],
  };
  const columns = Math.max(1, Math.ceil(Math.sqrt((count * 16) / 9)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const spanX = columns > 1 ? 1.68 / (columns - 1) : 0;
  const spanY = rows > 1 ? 1.56 / (rows - 1) : 0;
  const stations = [];
  for (let index = 0; index < count; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const baseX = -0.84 + column * spanX;
    const baseY = -0.78 + row * spanY;
    const position = new Cesium.Cartesian3(baseX, baseY, 0);
    workload.positions.push(position);
    workload.drifts.push({
      baseX,
      baseY,
      phase: index * 0.27,
      rate: 0.32 + (index % 6) * 0.04,
    });
    const entry = createAirQualityOverlayEntry({
      id: `air-${index}`,
      position,
      // i18n-ignore: benchmark fixture
      title: `Station ${index} ${1 + (index % 10)}`,
      accent: '#4cc9f0',
      value: 1 + (index % 10),
    });
    entry.horizonCull = false;
    stations.push(entry);
  }
  workload.registrations.push({
    sourceId: AIR_QUALITY_OVERLAY_SOURCE_ID,
    entries: stations,
    options: {
      cohortLimit: AIR_QUALITY_OVERLAY_COHORT_LIMIT,
      collisionCapacity: AIR_QUALITY_OVERLAY_COLLISION_CAPACITY,
    },
  });
  return workload;
}

function buildPhase6DetectionWorkload(count) {
  const random = makeRandom(0xd37ec710);
  const positions = [];
  const drifts = [];
  const observations = [];
  const columns = Math.max(1, Math.ceil(Math.sqrt((count * 16) / 9)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const spanX = columns > 1 ? 1_400_000 / (columns - 1) : 0;
  const spanY = rows > 1 ? 1_050_000 / (rows - 1) : 0;
  const polarRadiusM = Cesium.Ellipsoid.WGS84.radii.z;
  const equatorialRadiusM = Cesium.Ellipsoid.WGS84.radii.x;
  for (let index = 0; index < count; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const baseX = -700_000 + column * spanX;
    const baseY = -525_000 + row * spanY;
    const normalizedHorizontal =
      (baseX * baseX + baseY * baseY) / (equatorialRadiusM * equatorialRadiusM);
    const z = polarRadiusM * Math.sqrt(Math.max(0, 1 - normalizedHorizontal));
    const position = new Cesium.Cartesian3(baseX, baseY, z);
    positions.push(position);
    drifts.push({
      baseX,
      baseY,
      phase: random() * Math.PI * 2,
      rate: 0.3 + random() * 0.35,
      amplitude: 3_000,
    });
    observations.push({
      position,
      sourceId: `detect-${index}`,
      id: `D${String(index).padStart(4, '0')}`,
      metric: index % 5 === 0 ? '' : `ROUTE ${index % 40}`,
      type: 'VEH',
      tier: 'transit_bus',
    });
  }
  return {
    entries: [],
    positions,
    drifts,
    detectionLayer: {
      id: 'transit',
      getDetectableObjects() {
        return observations;
      },
    },
  };
}

function advanceWorkload(positions, drifts, frame) {
  for (let index = 0; index < positions.length; index++) {
    const drift = drifts[index];
    const t = frame * 0.016 * drift.rate + drift.phase;
    const amplitude = drift.amplitude ?? 0.03;
    positions[index].x = drift.baseX + Math.sin(t) * amplitude;
    positions[index].y = drift.baseY + Math.cos(t * 0.7) * amplitude;
  }
}

/** The workload of each profile the allocation test runs; anything else is the generic one. */
const WORKLOADS = {
  'phase6-detection': buildPhase6DetectionWorkload,
  'local-infrastructure': buildLocalInfrastructureWorkload,
  'phase3-firms': buildPhase3FirmsWorkload,

  'all-live-radio': buildAllLiveRadioWorkload,
  'air-quality': buildAirQualityWorkload,
  'submarine-cables': buildSubmarineCablesWorkload,
};

function main() {
  if (typeof globalThis.gc !== 'function') {
    process.stdout.write(`${JSON.stringify({ ok: false, reason: 'no-gc' })}\n`);
    return;
  }
  const env = installMockEnvironment({
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    dpr: 2,
  });
  initWorldOverlay(env.viewer);
  const workload = (WORKLOADS[PROFILE] ?? buildWorkload)(ENTRY_COUNT);
  const { entries, positions, drifts } = workload;
  const solveIntervalMs = 125;
  const detectionActive = !!workload.detectionLayer;
  if (detectionActive) {
    // Spread polar ECEF x/y over the viewport while retaining a real WGS84
    // horizon test and detection's manual matrix projection path.
    env.viewer.camera.viewMatrix[0] = 1 / 800_000;
    env.viewer.camera.viewMatrix[5] = 1 / 600_000;
    env.viewer.camera.positionCartographic.height = 2_500_000;
    initDetection(env.viewer, [workload.detectionLayer], () => {});
    setDetectionTuning({ densityPct: 100, allocationStrategy: 'ELASTIC' });
    setDetectionMode('DENSE');
  } else if (workload.registrations) {
    for (const registration of workload.registrations) {
      setOverlayEntries(registration.sourceId, registration.entries, {
        ...registration.options,
        // Exercise the stricter moving-source solve cadence while retaining
        // the production source ids, entries, caps, and bounded cohorts.
        moving: true,
        solveIntervalMs,
      });
    }
  } else {
    setOverlayEntries('alloc-probe', entries, {
      collisionCapacity: 96,
      cohortLimit: 256,
      moving: true,
      solveIntervalMs,
    });
  }

  let frame = 0;
  const tick = () => {
    advanceWorkload(positions, drifts, frame);
    env.advanceTime(FRAME_MS);
    env.postRender.raise();
    frame++;
  };

  for (let i = 0; i < WARMUP_FRAMES; i++) tick();

  // Enter the same explicit-GC regime used by the measurement before taking
  // samples. Frame-only warmup does not stabilize the first GC-bracketed
  // chunks on Node 24, so those transition chunks are deliberately discarded.
  for (let chunk = 0; chunk < STABILIZATION_CHUNKS; chunk++) {
    globalThis.gc();
    globalThis.gc();
    for (let i = 0; i < CHUNK_FRAMES; i++) tick();
  }
  const warm = getWorldOverlayDiagnostics();
  const detectionWarm = detectionActive ? getDetectionDiagnostics() : null;
  const painted = detectionActive
    ? detectionWarm.visibleCount
    : warm.paintedCount;
  const candidates = detectionActive
    ? detectionWarm.observationCount
    : warm.candidateCount;
  const solveRevisionBefore = detectionActive
    ? detectionWarm.solveRevision
    : warm.solveRevision;

  const chunkRates = [];
  for (let chunk = 0; chunk < CHUNK_COUNT; chunk++) {
    globalThis.gc();
    globalThis.gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < CHUNK_FRAMES; i++) tick();
    const after = process.memoryUsage().heapUsed;
    chunkRates.push((after - before) / CHUNK_FRAMES);
  }
  const solveRevisionAfter = detectionActive
    ? getDetectionDiagnostics().solveRevision
    : getWorldOverlayDiagnostics().solveRevision;
  const sorted = chunkRates.slice().sort((a, b) => a - b);
  const maxBytesPerFrame = sorted[sorted.length - 1];
  const medianBytesPerFrame = sorted[Math.floor(sorted.length / 2)];
  const perCandidate = (value) => value / Math.max(1, candidates);

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      profile: PROFILE,
      ambientCardCapacity: workload.ambientCardCapacity ?? null,
      entryCount: ENTRY_COUNT,
      warmupFrames: WARMUP_FRAMES,
      stabilizationChunks: STABILIZATION_CHUNKS,
      chunkFrames: CHUNK_FRAMES,
      chunkCount: CHUNK_COUNT,
      measuredFrames: CHUNK_FRAMES * CHUNK_COUNT,
      paintedCount: painted,
      paintedBySource: warm.paintedBySource,
      candidateCount: candidates,
      detectionSelectedCount: detectionWarm?.selectedCount ?? null,
      detectionCollectiveLabelBudget:
        detectionWarm?.collectiveLabelBudget ?? null,
      solveCount: solveRevisionAfter - solveRevisionBefore,
      // Frame cost is the primary signal; the per-candidate rate is the
      // scale-invariant one. Neither is normalized by paintedCount, which
      // saturates at the domain collision capacity.
      maxBytesPerFrame,
      medianBytesPerFrame,
      maxBytesPerCandidatePerFrame: perCandidate(maxBytesPerFrame),
      medianBytesPerCandidatePerFrame: perCandidate(medianBytesPerFrame),
      chunkBytesPerFrame: chunkRates,
    })}\n`,
  );

  if (detectionActive) destroyDetection();
  destroyWorldOverlay();
}

main();

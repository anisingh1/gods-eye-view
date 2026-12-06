import { findCamera, findFrame } from '../../render/rendererOf.js';
import { groundAtViewCentre } from '../../render/viewCentre.js';
import { replaceDynamicCredit } from '../../data/dataCredits.js';
import { worldClock, isWorldTime } from '../../time/worldClock.js';
import { globeImageryHost } from '../weather/shellPlacement.js';
import {
  fieldCoverage,
  fieldIdOf,
  fieldLayout,
  fieldStepAt,
  fieldStepTime,
  fieldStrength,
  gridFingerprint,
  paintField,
  readFieldManifest,
  readFieldStep,
  sampleField,
} from './field.js';
import { createFieldDrawing } from './fieldDrawing.js';
import { createFieldHistory } from './fieldHistory.js';
import { waitForSignal } from '../../sources/requestDeadline.js';
import {
  EEA_HOURLY_BANDS,
  EEA_HOURLY_LIMITS,
  hourlyBandIndex,
} from './interpretation.js';
import { US_AQI_BANDS, US_AQI_LIMITS, usAqiBand } from './usAqi.js';
import { layerUnits } from './units.js';
import {
  onLocaleChange,
  formatNumber,
  formatUtcDayMonth,
  t,
} from '../../i18n/index.js';

const HOUR_MS = 3600_000;
const CLOCK_ID = 'air-quality';
const FIELD_MANIFEST_MS = 10 * 60_000;
const FIELD_RETRY_MS = 60_000;
const FIELD_ASK_BUCKET_MS = 3 * HOUR_MS;
const FIELD_WAIT_MS = 20_000;
const POLLUTANTS = ['PM2.5', 'PM10', 'O3', 'NO2', 'SO2', 'CO'];
const NO_VALUE = '—';
const aqiText = (index) => (index > 500 ? '500+' : String(index));
const failureReason = (error) =>
  error?.code ||
  (Number.isInteger(error?.status)
    ? `HTTP ${error.status}`
    : error?.name || 'error');
const utcText = (ms) =>
  `${formatUtcDayMonth(ms)} ${new Date(ms).toISOString().slice(11, 16)} UTC`;
const scaleOf = (view) =>
  view === 'aqi'
    ? { bands: US_AQI_BANDS, limits: US_AQI_LIMITS }
    : { bands: EEA_HOURLY_BANDS, limits: EEA_HOURLY_LIMITS[view] };

function concentrationText(parameter, value) {
  const onLimit = EEA_HOURLY_LIMITS[parameter]?.some(
    (limit) => value > limit && Math.round(value) === limit,
  );
  const digits = parameter === 'CO' ? 2 : value < 10 || onLimit ? 1 : 0;
  return formatNumber(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  });
}

function shortAgo(ms, from = Date.now()) {
  const minutes = Math.max(0, Math.floor((from - ms) / 60_000));
  if (minutes < 1) return t('just now');
  if (minutes < 60) return t('{minutes}m ago', { minutes });
  return t('{count}h ago', { count: Math.floor(minutes / 60) });
}

function bandLabel(label, context) {
  if (context === 'EEA hourly quality') {
    switch (label) {
      case 'Good':
        return t('Good', { context: 'EEA hourly quality' });
      case 'Fair':
        return t('Fair', { context: 'EEA hourly quality' });
      case 'Moderate':
        return t('Moderate', { context: 'EEA hourly quality' });
      case 'Poor':
        return t('Poor', { context: 'EEA hourly quality' });
      case 'Very poor':
        return t('Very poor', { context: 'EEA hourly quality' });
      case 'Extremely poor':
        return t('Extremely poor', { context: 'EEA hourly quality' });
      case 'Extreme':
        return t('Extreme', { context: 'EEA hourly quality' });
    }
  } else if (context === 'US AQI category') {
    switch (label) {
      case 'Good':
        return t('Good', { context: 'US AQI category' });
      case 'Moderate':
        return t('Moderate', { context: 'US AQI category' });
      case 'Unhealthy for Sensitive Groups':
        return t('Unhealthy for Sensitive Groups', {
          context: 'US AQI category',
        });
      case 'Sensitive groups':
        return t('Sensitive groups', { context: 'US AQI category' });
      case 'Unhealthy':
        return t('Unhealthy', { context: 'US AQI category' });
      case 'Very Unhealthy':
        return t('Very Unhealthy', { context: 'US AQI category' });
      case 'Hazardous':
        return t('Hazardous', { context: 'US AQI category' });
    }
  }
  return t(label);
}

/** A panel-controlled forecast raster, with no station acquisition or markers. */
export function createAirQualityLayer({
  fieldSource = null,
  clock = worldClock,
  registerCredit = replaceDynamicCredit,
} = {}) {
  if (
    fieldSource != null &&
    (typeof fieldSource.getManifest !== 'function' ||
      typeof fieldSource.getStep !== 'function')
  )
    throw new TypeError(
      'An air-quality field source needs getManifest and getStep',
    );
  let _viewer = null;
  let _enabled = false;
  let _panel = null;
  let view = 'aqi';
  let lastUpdate = null;
  const notify = () => _panel?.invalidate();
  const fieldHistory = fieldSource ? createFieldHistory(fieldSource) : null;
  const field = {
    manifest: null,
    /** What the request in flight asks for: 'now', or a time's three-hour bucket. */
    manifestWant: null,
    /** The clock's jump count when that request was made. */
    manifestJumps: 0,
    /** A run the host said it no longer has: it covers no time asked for. */
    goneRun: null,
    /** Whether the source explicitly reported that the forecast is unavailable. */
    manifestUnavailable: false,
    nativeStatus: null,
    data: null,
    absent: !fieldSource,
    /** The last manifest ask failed. */
    manifestFailed: false,
    /**
     * A manifest was read at least once: before that a failure may only mean
     * nobody configured a field, and the card says nothing of it.
     */
    everRead: false,
    /** What the run held was asked for: 'now', or a time's three hours. */
    heldFor: null,
    /** Whether the layer drew the present when last in step with the clock. */
    wasLive: true,
    manifestRequest: null,
    stepRequest: null,
    aheadRequest: null,
    historyRequest: null,
    historyKey: null,
    manifestPromise: null,
    preparedKey: null,
    clockJumps: clock.getState().jumps,
    wasPlaying: clock.isPlaying(),
    ahead: null,
    failedAhead: null,
    /** When each ask may be made again: 'now', or a time's three hours. */
    asks: new Map(),
    /** The step that failed to load, `run|step`, and when to try again. */
    failedStep: null,
    retryStepAt: 0,
  };
  let drawnField = null;
  const layerTime = clock.timeFor(CLOCK_ID);
  let releaseHold = null;
  let releaseWait = null;
  let aheadIdle = null;
  let uncover = null;
  let offClock = null;
  let offMapStack = null;
  let offCameraChange = null;
  let offMoveEnd = null;
  let offLocale = null;
  let coverageKey = 'null';
  let clockKey = null;
  let syncing = false;
  let imageryHost = null;
  let fieldDrawing = null;
  const atNow = () => !clock.follows(CLOCK_ID) || clock.isLive();
  const views = () =>
    ['aqi', ...POLLUTANTS].filter((id) =>
      field.manifest
        ? !field.manifest.availableFields ||
          field.manifest.availableFields.includes(fieldIdOf(id))
        : ['aqi', 'PM2.5', 'PM10'].includes(id),
    );
  const indexLabel = () =>
    !field.manifest ||
    field.manifest.availableFields?.every((id) =>
      ['aqi', 'pm25', 'pm10'].includes(id),
    )
      ? t('PM-derived AQI')
      : 'US AQI';
  const sourceLabel = () =>
    field.manifest?.sourceShort || field.manifest?.source || 'CAMS';

  const liveTime = () => !clock.follows(CLOCK_ID) || clock.isLive();

  const shownStep = () =>
    field.manifest ? fieldStepAt(field.manifest, layerTime()) : null;

  const bucketOf = (ms) => Math.floor(ms / FIELD_ASK_BUCKET_MS);

  const fieldOn = () => _enabled && field.manifest !== null;

  const fieldReady = () => {
    const step = shownStep();
    return (
      step !== null &&
      field.data?.run === field.manifest.run &&
      field.data.step === step &&
      field.data.layout === fieldLayout(field.manifest)
    );
  };

  const paintKey = (data, id) =>
    `${data.run}|${data.step}|${id}|${data.layout}|${gridFingerprint(
      data.grids.global[id],
    )}|${gridFingerprint(data.grids.europe?.[id])}`;

  const shownStepFailed = () =>
    field.manifest !== null &&
    field.failedStep === `${field.manifest.run}|${shownStep()}`;

  const modelSupported = () =>
    !field.manifest?.availableFields ||
    field.manifest.availableFields.includes(fieldIdOf(view));

  const modelShown = () =>
    fieldOn() && modelSupported() && shownStep() !== null;

  const coverage = () => (fieldOn() ? fieldCoverage(field.manifest) : null);

  const syncClock = () => {
    const on = fieldOn();
    // Registered once a field is first on the map; off, it covers no time.
    if (on && !uncover)
      uncover = clock.register({
        id: CLOCK_ID,
        coverage,
        preparePlayback: async ({ signal }) => {
          if (!_enabled || !field.manifest) return;
          if (shownStep() !== null) {
            askManifest(true);
            await waitForSignal(field.manifestPromise, signal);
            if (field.manifestFailed || !field.manifest)
              throw new Error('Air-quality model unavailable for playback');
          }
          let key;
          do {
            syncField();
            key = fieldHistory.getKey();
            await waitForSignal(fieldHistory.preload({ signal }), signal);
            if (field.stepRequest)
              await waitForSignal(field.stepRequest.promise, signal);
          } while (_enabled && key !== fieldHistory.getKey());
          if (shownStep() !== null && !fieldReady())
            throw new Error('Air-quality step unavailable for playback');
          field.preparedKey = key;
        },
      });
    if (on && !releaseHold) releaseHold = clock.hold(CLOCK_ID);
    else if (!on && releaseHold) {
      releaseHold();
      releaseHold = null;
    }
    const key = JSON.stringify(coverage());
    if (key === coverageKey) return;
    coverageKey = key;
    clock.coverageChanged();
  };

  const creditField = (manifest) => {
    if (!manifest.credit || !_viewer) return;
    const html = manifest.credit
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    registerCredit(_viewer, {
      key: `air-quality-field|${manifest.sourceShort || manifest.source || 'model'}`,
      html,
    });
  };

  const dropRun = () => {
    field.historyRequest?.abort();
    field.historyRequest = null;
    field.historyKey = null;
    fieldHistory?.clear();
    cancelAhead();
    fieldDrawing?.forget();
    field.manifest = null;
    field.data = null;
    field.failedStep = null;
    cancelStep();
  };

  const expireRun = () => {
    const live = liveTime();
    const returned = live && !field.wasLive;
    field.wasLive = live;
    const held = field.manifest;
    if (!held || !live) return;
    if (returned && field.heldFor !== 'now') field.asks.delete('now');
    const wallNow = clock.wallNow();
    if (fieldStepAt(held, wallNow) !== null) return;
    // A run that starts later stays: its span is on the timeline until now reaches it.
    if (wallNow < fieldCoverage(held).start) return;
    // The clock is away from live (paused or playing) at a time the run covers:
    // the layer follows it there (`syncClock` holds the clock) instead.
    if (!clock.isLive() && fieldStepAt(held, clock.now()) !== null) return;
    if (field.heldFor !== 'now') field.asks.delete('now');
    dropRun();
  };

  const askManifest = (refresh = false) => {
    if (field.absent || !_enabled) return;
    const live = liveTime();
    const time = layerTime();
    const held = field.manifest;
    const covered =
      held !== null &&
      held.run !== field.goneRun &&
      fieldStepAt(held, time) !== null;
    // Nothing to ask away from now inside the run held.
    const want = live ? 'now' : covered && !refresh ? null : bucketOf(time);
    if (
      field.manifestRequest &&
      covered &&
      !refresh &&
      field.manifestWant === bucketOf(time)
    )
      return;
    if (field.manifestRequest) {
      if (field.manifestWant === want) return;
      // Playing on, an ask for an earlier time stays: an archive may answer
      // after more than three hours of play. A seek lets it go.
      if (
        typeof want === 'number' &&
        typeof field.manifestWant === 'number' &&
        clock.isPlaying() &&
        clock.getState().jumps === field.manifestJumps
      )
        return;
      // An ask for another time is let go: its answer would replace the run
      // this time needs. Its span may be asked again later.
      field.manifestRequest.abort();
      field.manifestRequest = null;
      field.asks.delete(field.manifestWant);
    }
    if (want === null) return;
    if (refresh) field.asks.delete(want);
    if (Date.now() < (field.asks.get(want) ?? 0)) return;
    // Only the recent spans are remembered.
    if (field.asks.size > 64) field.asks.clear();
    field.asks.set(want, Infinity);
    const request = new AbortController();
    field.manifestRequest = request;
    field.manifestWant = want;
    field.manifestJumps = clock.getState().jumps;
    field.manifestPromise = Promise.resolve()
      .then(() =>
        fieldSource.getManifest({
          signal: request.signal,
          ...(live ? {} : { atMs: time }),
        }),
      )
      .then((raw) => {
        if (field.manifestRequest !== request) return;
        const manifest = readFieldManifest(raw);
        // A span the world clock cannot hold is not put on the timeline.
        const span = fieldCoverage(manifest);
        if (!isWorldTime(span.start) || !isWorldTime(span.end))
          throw Object.assign(
            new Error('Air-quality field run outside the clock'),
            {
              code: 'malformed',
            },
          );
        // Played past the time asked for, a run that does not cover the time
        // now is not taken; the time now is asked for.
        if (
          typeof want === 'number' &&
          bucketOf(layerTime()) !== want &&
          fieldStepAt(manifest, layerTime()) === null
        ) {
          field.asks.delete(want);
          return;
        }
        const replaced = field.manifest?.run !== manifest.run;
        // Grids read under other scales or geometry are loaded again.
        const relaid =
          !replaced && fieldLayout(field.manifest) !== fieldLayout(manifest);
        field.manifest = manifest;
        if (!views().includes(view)) view = 'aqi';
        if (replaced || relaid) {
          field.historyRequest?.abort();
          field.historyRequest = null;
          field.historyKey = null;
        }
        if (relaid) cancelAhead();
        // A span answered by the run let go may be asked again; a failed one keeps its wait.
        if (replaced) {
          cancelAhead();
          fieldDrawing?.forget();
          for (const [key, at] of field.asks)
            if (at === Infinity && key !== want) field.asks.delete(key);
        }
        creditField(manifest);
        field.heldFor = want;
        field.manifestFailed = false;
        field.manifestUnavailable = false;
        field.nativeStatus = null;
        field.everRead = true;
        // At now the newest run is asked again later; a span away from now
        // is not asked again.
        if (want === 'now')
          field.asks.set(want, Date.now() + FIELD_MANIFEST_MS);
        // A step of another run or layout is not drawn once this run is held.
        if (
          field.stepRequest &&
          (relaid || field.stepRequest.run !== manifest.run)
        )
          cancelStep();
      })
      .catch((error) => {
        if (field.manifestRequest !== request) return;
        if (error?.provider === 'cams') {
          field.nativeStatus = error.code;
          field.asks.set(want, Date.now() + FIELD_RETRY_MS);
          field.manifestFailed = error.code !== 'pending';
          if (error.code === 'key_required') {
            field.absent = true;
            dropRun();
          }
          if (error.code !== 'pending' && error.code !== 'key_required')
            console.warn(
              '[Data:AirQuality] CAMS forecast unavailable:',
              error.code,
            );
          return;
        }
        if (error?.code === 'not_configured') {
          // The host has no field (any more): the layer is as without one.
          field.absent = true;
          dropRun();
          return;
        }
        field.manifestFailed = true;
        field.manifestUnavailable = error?.code === 'unavailable';
        field.asks.set(want, Date.now() + FIELD_RETRY_MS);
        console.warn(
          '[Data:AirQuality] Model field manifest failed:',
          failureReason(error),
        );
      })
      .finally(() => {
        if (field.manifestRequest !== request) return;
        field.manifestRequest = null;
        syncField();
        notify();
      });
  };

  const cancelStep = () => {
    field.stepRequest?.controller.abort();
    field.stepRequest = null;
    releaseWait?.();
    releaseWait = null;
  };

  const waitForStep = () => {
    if (!clock.follows(CLOCK_ID) || !clock.isPlaying()) return false;
    const release = clock.wait(CLOCK_ID);
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      release();
      if (releaseWait === done) releaseWait = null;
    };
    timer = setTimeout(done, FIELD_WAIT_MS);
    releaseWait = done;
    return true;
  };

  const startStep = (manifest, step) => {
    const key = `${manifest.run}|${step}`;
    const request = {
      run: manifest.run,
      step,
      held: false,
      controller: new AbortController(),
      promise: null,
    };
    request.promise = Promise.resolve()
      .then(() =>
        fieldHistory.getStep(step, {
          signal: request.controller.signal,
          run: request.run,
        }),
      )
      .then((raw) => {
        if (field.stepRequest !== request && field.aheadRequest !== request)
          return;
        const data = {
          run: request.run,
          step,
          layout: fieldLayout(manifest),
          grids: readFieldStep(manifest, step, raw),
        };
        if (field.stepRequest === request) {
          field.data = data;
          if (field.failedStep === key) field.failedStep = null;
        } else field.ahead = data;
      })
      .catch((error) => {
        const shown = field.stepRequest === request;
        if (field.aheadRequest === request) field.failedAhead = key;
        if (
          error?.code === 'run_changed' &&
          (shown || field.aheadRequest === request)
        ) {
          // The host no longer has the run held: the run for the layer's
          // time is asked for at once, even where the old one covered it.
          field.goneRun = request.run;
          field.asks.delete('now');
          field.asks.delete(bucketOf(layerTime()));
          if (!shown) askManifest();
        }
        if (!shown) return;
        field.failedStep = key;
        field.retryStepAt = Date.now() + FIELD_RETRY_MS;
        console.warn(
          '[Data:AirQuality] Model field step failed:',
          failureReason(error),
        );
      })
      .finally(() => {
        if (field.aheadRequest === request) {
          field.aheadRequest = null;
          paintAheadLater();
          return;
        }
        if (field.stepRequest !== request) return;
        field.stepRequest = null;
        releaseWait?.();
        releaseWait = null;
        syncField();
        notify();
      });
    return request;
  };

  const cancelAhead = () => {
    field.aheadRequest?.controller.abort();
    field.aheadRequest = null;
    field.ahead = null;
    field.failedAhead = null;
    aheadIdle?.();
    aheadIdle = null;
  };

  const paintAheadLater = () => {
    const ahead = field.ahead;
    if (!ahead || aheadIdle || ahead.paintedId === fieldIdOf(view)) return;
    const paint = () => {
      aheadIdle = null;
      const id = fieldIdOf(view);
      if (
        ahead !== field.ahead ||
        ahead.run !== field.manifest?.run ||
        !clock.follows(CLOCK_ID) ||
        !clock.isPlaying() ||
        !fieldDrawing?.visible() ||
        !id
      )
        return;
      if (
        fieldDrawing.prepare(paintKey(ahead, id), () =>
          paintField(field.manifest, ahead.grids, id, scaleOf(view)),
        )
      )
        ahead.paintedId = id;
    };
    if (typeof globalThis.requestIdleCallback === 'function') {
      const handle = globalThis.requestIdleCallback(paint, { timeout: 1000 });
      aheadIdle = () => globalThis.cancelIdleCallback(handle);
    } else {
      const handle = setTimeout(paint, 50);
      aheadIdle = () => clearTimeout(handle);
    }
  };

  const askAhead = () => {
    const manifest = field.manifest;
    if (
      !_enabled ||
      !fieldDrawing?.visible() ||
      !manifest ||
      !fieldReady() ||
      !fieldIdOf(view) ||
      !clock.follows(CLOCK_ID) ||
      !clock.isPlaying()
    ) {
      cancelAhead();
      return;
    }
    const current = field.data.step;
    const next = manifest.global.steps.find((step) => step > current);
    if (next === undefined) {
      cancelAhead();
      return;
    }
    if (field.ahead?.run === manifest.run && field.ahead.step === next) {
      paintAheadLater();
      return;
    }
    if (
      field.aheadRequest?.run === manifest.run &&
      field.aheadRequest.step === next
    )
      return;
    const key = `${manifest.run}|${next}`;
    if (
      field.failedAhead === key ||
      (field.failedStep === key && Date.now() < field.retryStepAt)
    )
      return;
    cancelAhead();
    field.aheadRequest = startStep(manifest, next);
  };

  const warmFieldHistory = () => {
    if (!_enabled || !fieldReady() || field.goneRun === field.manifest.run)
      return;
    const key = fieldHistory.getKey();
    if (field.historyKey === key) return;
    field.historyRequest?.abort();
    const controller = new AbortController();
    field.historyRequest = controller;
    field.historyKey = key;
    const held = field.manifest;
    void fieldHistory.preload({ signal: controller.signal }).catch((error) => {
      if (controller.signal.aborted || field.historyRequest !== controller)
        return;
      console.warn(
        '[Data:AirQuality] Model field history preload failed:',
        error,
      );
      if (error.errors?.some((cause) => cause?.code === 'run_changed')) {
        controller.abort();
        field.goneRun = held.run;
        field.asks.delete('now');
        field.asks.delete(bucketOf(layerTime()));
        syncField();
      }
    });
  };

  const askStep = () => {
    const manifest = field.manifest;
    if (!_enabled || !manifest) return;
    const step = shownStep();
    if (step === null || fieldReady()) {
      cancelStep();
      return;
    }
    const pending = field.stepRequest;
    if (pending?.run === manifest.run && pending.step === step) return;
    cancelStep();
    if (field.ahead?.run === manifest.run && field.ahead.step === step) {
      field.data = field.ahead;
      if (field.failedStep === `${manifest.run}|${step}`)
        field.failedStep = null;
      cancelAhead();
      return;
    }
    const early = field.aheadRequest;
    if (early?.run === manifest.run && early.step === step) {
      field.aheadRequest = null;
      field.stepRequest = early;
    } else {
      if (
        field.failedStep === `${manifest.run}|${step}` &&
        Date.now() < field.retryStepAt
      )
        return;
      field.stepRequest = startStep(manifest, step);
    }
    field.stepRequest.held = waitForStep();
  };

  const syncStrength = () => {
    if (!fieldDrawing || !_viewer) return;
    fieldDrawing.setStrength(
      fieldStrength(findCamera(_viewer)?.pose?.().height),
    );
  };

  const drawField = () => {
    if (!fieldDrawing) return;
    const id = fieldIdOf(view);
    const step = shownStep();
    const clear = () => {
      fieldDrawing.remove();
      drawnField = null;
    };
    if (!fieldOn() || !modelSupported() || !id || step === null) {
      clear();
      return;
    }
    // Another view's images go, with a paint of it left for when the field
    // shows again, before the strength could show them.
    if (drawnField && drawnField.id !== id) clear();
    syncStrength();
    const { manifest, data } = field;
    if (fieldReady()) {
      // Another run's or view's images go at once: only a new step of the
      // same field waits under the old one.
      if (drawnField && (drawnField.run !== data.run || drawnField.id !== id))
        clear();
      // A paint left for later uses this view's colours, whatever the view then.
      const colours = scaleOf(view);
      if (
        fieldDrawing.show(paintKey(data, id), () =>
          paintField(manifest, data.grids, id, colours),
        )
      ) {
        drawnField = { run: data.run, id };
        findFrame(_viewer)?.requestRender?.('air-quality');
      } else drawnField = null;
      return;
    }
    const pending =
      field.stepRequest?.run === manifest.run &&
      field.stepRequest.step === step;
    if (pending && drawnField?.run === manifest.run && drawnField.id === id)
      return;
    clear();
  };

  const clockState = () =>
    `${shownStep() ?? `out:${bucketOf(layerTime())}`}|${atNow()}|${liveTime()}`;

  const syncField = (refreshManifest = false) => {
    if (!fieldSource || syncing) return;
    syncing = true;
    try {
      expireRun();
      if (field.manifest) fieldHistory.setManifest(field.manifest);
      syncClock();
      askManifest(refreshManifest);
      askStep();
      drawField();
      warmFieldHistory();
      askAhead();
      clockKey = clockState();
    } finally {
      syncing = false;
    }
  };

  const onClock = () => {
    if (!_enabled || syncing) return;
    const state = clock.getState();
    const refreshManifest = Boolean(
      field.manifest &&
      fieldStepAt(field.manifest, layerTime()) !== null &&
      (state.jumps !== field.clockJumps ||
        (state.playing &&
          !field.wasPlaying &&
          field.preparedKey !== fieldHistory?.getKey())),
    );
    if (state.playing && !field.wasPlaying) field.preparedKey = null;
    field.clockJumps = state.jumps;
    field.wasPlaying = state.playing;
    const returned = liveTime() && !field.wasLive;
    if (returned && field.manifest) {
      field.historyRequest?.abort();
      field.historyKey = null;
      fieldHistory.invalidate(shownStep());
      field.data = null;
      cancelAhead();
    }
    if (field.absent) return;
    // Play began while the step was loading: hold the clock for it too, once.
    if (field.stepRequest && !field.stepRequest.held)
      field.stepRequest.held = waitForStep();
    if (clockState() === clockKey && !refreshManifest && !returned) {
      askAhead();
      return;
    }
    // A new step must adopt its prefetch before askAhead chooses its successor.
    syncField(refreshManifest);
    notify();
  };

  const haltField = () => {
    field.manifestRequest?.abort();
    field.manifestRequest = null;
    field.asks.clear();
    cancelStep();
    field.data = null;
    field.historyRequest?.abort();
    field.historyRequest = null;
    field.historyKey = null;
    fieldHistory?.clear();
    cancelAhead();
    fieldDrawing?.dispose();
    drawnField = null;
    if (releaseHold) {
      releaseHold();
      releaseHold = null;
    }
    const key = JSON.stringify(null);
    if (coverageKey !== key) {
      coverageKey = key;
      clock.coverageChanged();
    }
  };

  const modelLine = () => {
    const { manifest } = field;
    const step = shownStep();
    const ms = fieldStepTime(manifest, step);
    const text = atNow()
      ? t('updated {age}', { age: shortAgo(manifest.runMs) })
      : ms > clock.wallNow()
        ? t('forecast for {time}', { time: utcText(ms) })
        : utcText(ms);
    return [manifest.sourceShort || manifest.source, text]
      .filter(Boolean)
      .join(' · ');
  };

  const sample = (id, lat, lon) => {
    if (
      !_enabled ||
      !fieldReady() ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      (field.manifest.availableFields &&
        !field.manifest.availableFields.includes(id))
    )
      return null;
    const value = sampleField(field.manifest, field.data.grids, id, lon, lat);
    return Number.isFinite(value) ? value : null;
  };
  const tileGroups = () => {
    const centre = _viewer ? groundAtViewCentre(_viewer) : null;
    const tile = (id) => {
      const number = centre
        ? sample(fieldIdOf(id), centre.lat, centre.lon)
        : null;
      const value =
        id === 'aqi' && number !== null ? Math.round(number) : number;
      const band =
        value === null
          ? null
          : id === 'aqi'
            ? usAqiBand(value)
            : EEA_HOURLY_BANDS[hourlyBandIndex(id, value)];
      const context = id === 'aqi' ? 'US AQI category' : 'EEA hourly quality';
      const label = id === 'aqi' ? indexLabel() : id;
      return {
        id,
        label,
        value:
          value === null
            ? NO_VALUE
            : id === 'aqi'
              ? aqiText(value)
              : concentrationText(id, value),
        note: band ? bandLabel(band.short ?? band.label, context) : '',
        title: band ? `${label} · ${bandLabel(band.label, context)}` : label,
        accent: band?.color ?? '#a8bac8',
        active: view === id,
        params: { view: id },
      };
    };
    return [
      {
        id: 'index',
        title: t('Index'),
        subtitle: fieldReady() ? t('model at view centre') : '',
        tiles: [tile('aqi')],
      },
      {
        id: 'pollutants',
        title: t('Pollutants'),
        subtitle: 'µg/m³',
        tiles: views()
          .filter((id) => id !== 'aqi')
          .map(tile),
      },
    ];
  };
  const statusText = () => {
    switch (field.nativeStatus) {
      case 'key_required':
        return t(
          'CAMS: add a token in Provider Settings for the global forecast',
        );
      case 'pending':
        return t(
          'CAMS: forecast queued or downloading; the first download can take hours',
        );
      case 'authentication_failed':
        return t('CAMS: token rejected; check Provider Settings');
      case 'access_denied':
        return t(
          'CAMS: access denied; check your token and accept the dataset terms',
        );
      case 'terms_required':
        return t(
          'CAMS: accept the dataset terms in your Atmosphere Data Store account',
        );
      case 'rate_limited':
        return t('CAMS: request budget reached; retrying later');
      case null:
        return field.manifestFailed || shownStepFailed()
          ? t('Model field unavailable')
          : field.absent
            ? t('Air-quality forecast source not configured')
            : '';
      default:
        return t(
          'CAMS: forecast retrieval failed; check the server connection and dataset access',
        );
    }
  };
  const layer = {
    id: CLOCK_ID,
    name: 'Air quality',
    icon: '◍',
    get source() {
      return sourceLabel();
    },
    updateInterval: 60_000,
    get requiresKeyId() {
      return 'cams';
    },
    init(viewer, { panel = null } = {}) {
      if (_viewer) throw new Error('Air quality layer is already initialized');
      _viewer = viewer;
      _panel = panel;
      offLocale = onLocaleChange(notify);
      offClock = clock.subscribe(onClock);
      fieldDrawing = createFieldDrawing({
        getViewer: () => _viewer,
        getHost: () => imageryHost?.() ?? globeImageryHost(_viewer),
      });
      offCameraChange = findCamera(viewer)?.on('changed', () => {
        if (!_enabled) return;
        const visible = fieldDrawing.visible();
        syncStrength();
        if (visible !== fieldDrawing.visible()) askAhead();
      });
      offMoveEnd = findCamera(viewer)?.on('moveEnd', () => {
        if (!_enabled) return;
        drawField();
        notify();
      });
      const target = globalThis.window;
      if (typeof target?.addEventListener === 'function') {
        const onMapStack = () => {
          if (_enabled) drawField();
        };
        target.addEventListener('gev:map-stack-changed', onMapStack);
        offMapStack = () =>
          target.removeEventListener('gev:map-stack-changed', onMapStack);
      }
    },
    enable() {
      _enabled = true;
      syncField();
      notify();
    },
    attachShellServices(services) {
      imageryHost =
        typeof services?.imageryHost === 'function'
          ? services.imageryHost
          : null;
      if (_enabled) drawField();
    },
    disable() {
      _enabled = false;
      haltField();
      notify();
    },
    getParams() {
      return { view };
    },
    getSceneParams() {
      return { view };
    },
    setParams(params = {}) {
      const next = params.view ?? view;
      if (!views().includes(next)) return false;
      if (next === view) return;
      view = next;
      if (_enabled) syncField();
      notify();
    },
    async update() {
      if (!_enabled || !_viewer) return false;
      syncField();
      await field.manifestPromise;
      if (fieldReady()) lastUpdate = Date.now();
      return true;
    },
    destroy() {
      _enabled = false;
      haltField();
      uncover?.();
      offClock?.();
      offMapStack?.();
      offCameraChange?.();
      offMoveEnd?.();
      offLocale?.();
      uncover =
        offClock =
        offMapStack =
        offCameraChange =
        offMoveEnd =
        offLocale =
          null;
      field.manifest = null;
      fieldDrawing = null;
      _viewer = _panel = null;
    },
    getRowControls() {
      const { bands, limits } = scaleOf(view);
      const legend = bands.map((band, position) => ({
        color: band.color,
        label: !position
          ? '0'
          : `${limits[position - 1]}${position === limits.length ? '+' : ''}`,
      }));
      const lines = [];
      const status = statusText();
      if (status)
        lines.push({
          id: field.nativeStatus ? 'model-cams' : 'model-field',
          muted: true,
          text: status,
        });
      if (
        fieldOn() &&
        !liveTime() &&
        shownStep() === null &&
        !field.manifestRequest
      )
        lines.push({
          id: 'model-time',
          muted: true,
          text: t('{source}: no forecast for this time', {
            source: sourceLabel(),
          }),
        });
      const loading =
        field.nativeStatus === 'pending' ||
        field.manifestRequest !== null ||
        (modelShown() && !fieldReady() && field.stepRequest !== null);
      return {
        readout: true,
        summary: {
          label: t('Air quality'),
          coverage: field.manifest?.global.wrap ? t('Global') : '',
          validTime: modelShown()
            ? new Date(fieldStepTime(field.manifest, shownStep())).toISOString()
            : undefined,
          detail: modelShown() ? modelLine() : '',
          status: loading ? t('Loading') : '',
          compact: lines[0]?.text,
          units: view === 'aqi' ? '' : layerUnits(view),
          unitsVerbatim: true,
          lines,
        },
        legend,
        legendCategorical: false,
        mapLegend:
          view === 'aqi'
            ? {
                categorical: false,
                stops: legend.map((stop, position) => ({
                  ...stop,
                  at: (position ? limits[position - 1] : 0) / limits.at(-1),
                })),
                ticks: Array.from(
                  { length: limits.at(-1) / 50 + 1 },
                  (_, i) => ({
                    at: (i * 50) / limits.at(-1),
                    label: `${i * 50}${i * 50 === limits.at(-1) ? '+' : ''}`,
                  }),
                ),
              }
            : undefined,
        sublists: tileGroups(),
      };
    },
    getValueAt(lat, lon) {
      const value = sample(fieldIdOf(view), lat, lon);
      if (value === null) return null;
      return {
        value:
          view === 'aqi'
            ? `${indexLabel()} ${aqiText(Math.round(value))}`
            : `${view} ${concentrationText(view, value)} ${layerUnits(view)}`,
        detail: sourceLabel(),
        at: fieldStepTime(field.manifest, shownStep()),
      };
    },
    getStats() {
      const keyRequired = ['key_required', 'authentication_failed'].includes(
        field.nativeStatus,
      );
      return {
        count: 0,
        source: sourceLabel(),
        lastUpdate,
        loading:
          _enabled &&
          (field.nativeStatus === 'pending' ||
            field.manifestRequest !== null ||
            field.stepRequest !== null),
        error:
          keyRequired || field.nativeStatus === 'pending'
            ? null
            : statusText() || null,
        keyRequired,
        fieldShown: modelShown(),
        stale: false,
      };
    },
  };
  return layer;
}

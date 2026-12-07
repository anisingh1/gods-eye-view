import { defineStore } from 'pinia';
import { onScopeDispose, shallowRef } from 'vue';
import { worldClock } from '../../time/worldClock.js';

/** How often a shown timeline moves its readout and its end on with now. */
const LIVE_TICK_MS = 1000;
/** A scrub this close to now, as a share of the track, is a scrub to live. */
const LIVE_EDGE = 0.005;
/** The least that counts as at now, past the readout's own second. */
const LIVE_EDGE_MS = 5000;
/**
 * The most that counts as at now, however long the track: on a track that
 * runs over years, a share of it would take whole days back to live.
 */
const LIVE_EDGE_MAX_MS = 2 * 60_000;
/** World ms per real ms. */
const PLAYBACK_RATE = 7_200;
const EUMETSAT_PLAYBACK_RATE = 21_600;

/**
 * The world clock as the timeline shows it: `{live, playing, stepping,
 * buffering, timeMs, supported, span}`, where `supported` says a layer that moves with the clock
 * has time to show and `span` is the stretch the timeline runs over: the
 * time those layers cover, reaching to now and to the world time, with their
 * marks (`marks`, their times; `markDetails`, each `{time, label?, id?,
 * kind?}`, as the world clock's coverage gives them). It follows the page's world clock, which tells it of every move, and
 * of the time a few times a second while it plays on its own. While a
 * timeline shows, it reads the clock each second itself, so live and the
 * track's end keep up with now.
 */
export const useWorldTimeStore = defineStore('gev-world-time', () => {
  let satelliteProduct = null;
  const playbackRate = () =>
    worldClock.playbackRate(
      satelliteProduct === 'clouds-eumetsat'
        ? EUMETSAT_PLAYBACK_RATE
        : PLAYBACK_RATE,
    );
  const preparing = shallowRef(false);
  const playbackError = shallowRef(null);
  let preparation = null;
  const cancelPreparation = () => {
    preparation?.abort();
    preparation = null;
    preparing.value = false;
  };
  // Cloud history ends at the newest available observation, not the wall clock.
  const cloudTimeline = () => worldClock.follows('weather-satellite');
  const reach = () => {
    const coverage = worldClock.coverage();
    if (!coverage) return null;
    const now = worldClock.wallNow();
    return {
      start: Math.min(coverage.start, now),
      end: cloudTimeline() ? coverage.end : Math.max(coverage.end, now),
      marks: coverage.marks,
      markDetails: coverage.markDetails,
    };
  };
  const spanOf = (state) => {
    if (!state.supported) return null;
    const covered = reach();
    if (!covered) return null;
    return Object.freeze({
      start: Math.min(covered.start, state.timeMs),
      end:
        cloudTimeline() && state.live
          ? covered.end
          : Math.max(covered.end, state.timeMs),
      marks: covered.marks,
      markDetails: covered.markDetails,
    });
  };
  const nearNow = (ms, length) => {
    const covered = reach();
    if (cloudTimeline() && covered && endsAtNow(covered))
      return ms >= covered.end;
    return (
      Math.abs(ms - worldClock.wallNow()) <=
      Math.max(LIVE_EDGE_MS, Math.min(LIVE_EDGE_MAX_MS, length * LIVE_EDGE))
    );
  };
  // Whether the track ends at now (and moves on with it), not past it.
  const endsAtNow = (covered) =>
    covered.end - worldClock.wallNow() <= LIVE_EDGE_MS;
  // Play stops at the end of the track: at now it goes live, past now (a
  // satellite's future) it holds there.
  let stopping = false;
  const stopAtEnd = (state) => {
    if (stopping || !state.playing || state.live || !state.supported)
      return false;
    const covered = reach();
    if (!covered || state.timeMs < covered.end) return false;
    stopping = true;
    try {
      if (endsAtNow(covered)) worldClock.goLive();
      else {
        // Back to the end first, so nothing hears the overshoot as paused.
        worldClock.seek(covered.end);
        worldClock.pause();
        worldClock.seek(covered.end);
      }
    } finally {
      stopping = false;
    }
    return true;
  };
  const read = (state = worldClock.getState()) => {
    const span = spanOf(state);
    return Object.freeze({
      live: state.live,
      playing: state.playing,
      stepping: state.stepping,
      buffering: state.buffering,
      timeMs:
        cloudTimeline() && state.live && span && endsAtNow(span)
          ? span.end
          : state.timeMs,
      supported: state.supported,
      span,
    });
  };
  const time = shallowRef(read());
  let ticker = null;
  const syncTicker = () => {
    // Playing, the clock tells of the time itself.
    const ticking = Boolean(time.value.span) && !time.value.playing;
    if (ticking && ticker === null)
      ticker = setInterval(() => {
        time.value = read();
      }, LIVE_TICK_MS);
    else if (!ticking && ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
  };
  const unsubscribe = worldClock.subscribe((state) => {
    if (stopAtEnd(state)) return;
    time.value = read(state);
    syncTicker();
  });
  syncTicker();
  onScopeDispose(() => {
    cancelPreparation();
    unsubscribe();
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  });

  return {
    time,
    preparing,
    playbackError,
    setSatelliteProduct(product) {
      if (satelliteProduct === product) return;
      satelliteProduct = product;
      const state = worldClock.getState();
      if (state.playing && !state.stepping) worldClock.setRate(playbackRate());
    },
    /**
     * Play runs at six world hours per second for EUMETSAT, otherwise two,
     * from where the
     * clock is, or from the start when it is paused
     * at the track's end, including Live when the track ends at now. It
     * runs the clock itself: weather follows the time frame by frame like
     * every other layer the track covers.
     */
    async togglePlay() {
      if (preparing.value) {
        cancelPreparation();
        return;
      }
      const { playing, live, timeMs } = worldClock.getState();
      if (playing) return worldClock.pause();
      const covered = reach();
      if (!covered) return;
      if (timeMs >= covered.end || (live && endsAtNow(covered)))
        worldClock.seek(covered.start);
      const controller = new AbortController();
      preparation = controller;
      preparing.value = true;
      playbackError.value = null;
      try {
        const pending = worldClock.preparePlayback({
          signal: controller.signal,
        });
        if (pending) await pending;
        controller.signal.throwIfAborted();
        if (
          preparation === controller &&
          worldClock.getState().supported &&
          reach()
        )
          worldClock.play({ rate: playbackRate(), continuous: true });
      } catch (error) {
        if (!controller.signal.aborted) {
          playbackError.value = error.message;
          console.error('Playback preparation failed:', error);
        }
      } finally {
        if (preparation === controller) cancelPreparation();
      }
    },
    goLive() {
      cancelPreparation();
      worldClock.goLive();
    },
    /**
     * Scrub to `ms`, preserving play or pause; at now, return to live.
     * How near now counts as now goes by `length`, the stretch the track
     * shows, all of the span unless it is zoomed.
     */
    scrub(ms, length) {
      cancelPreparation();
      const span = time.value.span;
      length ??= span ? span.end - span.start : 0;
      if (nearNow(ms, length)) {
        worldClock.goLive();
        return;
      }
      worldClock.seek(ms);
    },
  };
});

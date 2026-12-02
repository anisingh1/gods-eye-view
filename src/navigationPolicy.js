import { canvasOf } from './render/rendererOf.js';

export const NAVIGATION_AUTHORITY_EVENT = 'gev:navigation-authority-taken';

/**
 * Announce that a layer-owned camera flight is taking navigation authority.
 *
 * Aircraft focus reaches the stamp for free: the camera follows the aircraft,
 * and the UI stamps when what it follows changes. Vessel and installation focus
 * fly the camera WITHOUT ever setting a tracked entity, so they have no such
 * seam — an earlier deferred geocode would still match the generation it
 * captured and could resolve on top of the new Context focus. This is that
 * missing seam, kept explicit so the flight and the stamp cannot drift apart.
 * @param {string} reason Diagnostic label for the taking path.
 * @param {object} [options] Authority options.
 * @param {EventTarget} [options.eventTarget=globalThis.window] Dispatch target.
 * @param {boolean} [options.cancelPendingSelection=true] Whether this is newer
 * direct intent that may supersede a passive selected-entity restore.
 * @returns {boolean} Whether the announcement was dispatched.
 */
export function announceNavigationAuthority(
  reason,
  { eventTarget = globalThis.window, cancelPendingSelection = true } = {},
) {
  if (typeof eventTarget?.dispatchEvent !== 'function') return false;
  eventTarget.dispatchEvent(
    new CustomEvent(NAVIGATION_AUTHORITY_EVENT, {
      detail: {
        reason: String(reason || 'layer-focus'),
        cancelPendingSelection: Boolean(cancelPendingSelection),
      },
    }),
  );
  return true;
}

/**
 * Register one authority listener and return an idempotent disposer.
 * @param {EventTarget} eventTarget Listener host.
 * @param {Function} listener Authority handler.
 * @returns {() => void} Idempotent disposer.
 */
export function registerNavigationAuthorityListener(eventTarget, listener) {
  if (
    !eventTarget?.addEventListener ||
    !eventTarget?.removeEventListener ||
    typeof listener !== 'function'
  )
    return () => {};
  eventTarget.addEventListener(NAVIGATION_AUTHORITY_EVENT, listener);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    eventTarget.removeEventListener(NAVIGATION_AUTHORITY_EVENT, listener);
  };
}

/**
 * Let a physical globe gesture supersede the delayed shared camera and Follow.
 * Ordinary layer visibility/options remain authoritative, but camera intent
 * from the recipient always wins over a passive selected-subject restore.
 * @param {Function} stamp Navigation stamp callback.
 * @returns {*} The callback result, when present.
 */
export function stampInitialShareGesture(stamp) {
  return stamp?.({ cancelPendingSelection: true });
}

export function runExplicitNavigation({
  disposed = false,
  stamp,
  release,
  navigate,
} = {}) {
  if (disposed) return false;
  const generation = stamp?.();
  release?.();
  return navigate?.(generation);
}

export function beginDeferredNavigation({ disposed = false, stamp } = {}) {
  if (disposed) return false;
  return stamp?.();
}

/**
 * Re-assert authority immediately before a deferred flight.
 * @param {Object} options
 * @returns {boolean} Whether the deferred flight still owns the camera.
 */
export function reassertNavigationHandoff({
  generation,
  currentGeneration,
  disposed = false,
  release,
} = {}) {
  if (disposed || generation !== currentGeneration) return false;
  release?.();
  return true;
}

/** Gestures on the globe that take the camera from a pending request. */
const CAMERA_GESTURES = ['pointerdown', 'wheel'];

/**
 * Whether the camera is still a request's: a navigation the shell stamps (a
 * search, the assistant, a link) or a press or wheel on the globe hands it to
 * someone else. `claim()` takes the navigation stamped so far as the
 * request's (its own flight); a gesture is never forgiven. `stop()` removes
 * the gesture listeners.
 */
export function watchCameraOwner(viewer, navigation) {
  let generation = navigation?._navigationGeneration;
  const canvas = canvasOf(viewer);
  let taken = false;
  const onGesture = () => {
    taken = true;
  };
  for (const type of CAMERA_GESTURES)
    canvas?.addEventListener?.(type, onGesture, { passive: true });
  return {
    claim: () => {
      generation = navigation?._navigationGeneration;
    },
    taken: () =>
      taken ||
      (Number.isFinite(generation) &&
        navigation._navigationGeneration !== generation),
    stop: () => {
      for (const type of CAMERA_GESTURES)
        canvas?.removeEventListener?.(type, onGesture);
    },
  };
}

import { destinationPoint } from '../geoDistance.js';
import {
  add,
  cross,
  distance,
  dot,
  geodeticSurfaceNormal,
  magnitude,
  rotate,
  scale,
  sub,
  wrapLongitude,
} from '../geo/index.js';
import { eyeRotatedAbout } from '../geo/eyeMoves.js';
import { exclusiveSurfaceActive } from '../exclusiveSurfaces.js';
import { isMacPlatform } from './platform.js';
import { isPointerFree } from '../data/inputOwnership.js';

const DIRECTIONS = {
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

const limitedTurn = (from, delta, min, max) =>
  delta > 0
    ? Math.min(from + delta, Math.max(from, max))
    : delta < 0
      ? Math.max(from + delta, Math.min(from, min))
      : from;

/** Pan with arrows; Command (macOS) or Ctrl switches to tilt and rotation. */
export function installKeyboardNavigation({
  camera,
  canvas,
  query,
  documentRef = canvas.ownerDocument,
  windowRef = documentRef.defaultView,
  mac = isMacPlatform(windowRef.navigator),
  requestFrame = (callback) => windowRef.requestAnimationFrame(callback),
  cancelFrame = (id) => windowRef.cancelAnimationFrame(id),
  now = () => performance.now(),
  onActive = () => {},
}) {
  const keys = new Set();
  let frame = null;
  let previousTime = 0;
  let disposed = false;
  let mode = 'pan';
  let pivot = null;

  const available = () =>
    camera.controls.enabled &&
    isPointerFree() &&
    !documentRef.hidden &&
    !exclusiveSurfaceActive(documentRef);
  const canMove = (key) =>
    mode === 'orient' && DIRECTIONS[key][1]
      ? camera.controls.enableTilt
      : camera.controls.enableRotate;
  const modeFor = (event) => {
    if (event.altKey || event.shiftKey || (mac ? event.ctrlKey : event.metaKey))
      return null;
    return (mac ? event.metaKey : event.ctrlKey) ? 'orient' : 'pan';
  };

  function stop() {
    if (frame !== null) cancelFrame(frame);
    frame = null;
    if (keys.size) onActive(false);
    keys.clear();
    pivot = null;
  }

  function centerPivot() {
    const x = canvas.clientWidth / 2;
    const y = canvas.clientHeight / 2;
    if (!(x > 0 && y > 0)) return null;
    let target = query.pickPosition(x, y);
    if (!target) {
      const ray = query.pickRay(x, y);
      target = (ray && query.pickGlobe(ray)) || query.pickEllipsoid(x, y);
    }
    if (!target || !(distance(camera.pose().position, target) > 0)) return null;
    return {
      target: { x: target.x, y: target.y, z: target.z },
      normal: geodeticSurfaceNormal(target),
    };
  }

  function orbitView(pose, axis, radians) {
    const view = eyeRotatedAbout(
      { ...pose, position: sub(pose.position, pivot.target) },
      axis,
      radians,
    );
    view.destination = add(pivot.target, view.destination);
    return view;
  }

  function orbit(pose, x, y, elapsed) {
    const length = Math.hypot(x, y);
    const yaw = (((x / length) * Math.PI) / 4) * 1.25 * elapsed;
    let tilt = (((y / length) * Math.PI) / 6) * 1.25 * elapsed;
    const [min, max] = camera.controls.pitchRange;
    tilt =
      limitedTurn(
        pose.pitch,
        tilt,
        Math.max(-Math.PI / 2, min),
        Math.min(0, max),
      ) - pose.pitch;
    const offset = sub(pose.position, pivot.target);
    const range = magnitude(offset);
    const pitch = -Math.asin(
      Math.max(-1, Math.min(1, dot(offset, pivot.normal) / range)),
    );
    // Keep the eye above the pivot's ground plane, also at regional ranges.
    const clearance = Math.max(1, camera.controls.minDistance);
    const horizonLimit = Math.min(
      -Math.PI / 360,
      -Math.asin(Math.min(1, clearance / range)),
    );
    tilt = limitedTurn(pitch, tilt, -Math.PI / 2, horizonLimit) - pitch;

    let view = orbitView(pose, pivot.normal, yaw);
    if (tilt) {
      const screenRight = rotate(pose.right, pivot.normal, -yaw);
      // Direction × ground-up loses its sign at nadir. Keep it aligned
      // with screen-right, using that axis's ground projection at nadir.
      let right = cross(view.orientation.direction, pivot.normal);
      if (magnitude(right) <= 1e-8)
        right = sub(
          screenRight,
          scale(pivot.normal, dot(screenRight, pivot.normal)),
        );
      else if (dot(right, screenRight) < 0) right = scale(right, -1);
      view = orbitView(
        {
          position: view.destination,
          direction: view.orientation.direction,
          up: view.orientation.up,
        },
        right,
        -tilt,
      );
    }
    camera.setView(view);
  }

  function step(time) {
    frame = null;
    if (disposed || !available() || [...keys].some((key) => !canMove(key))) {
      stop();
      return;
    }
    let x = 0;
    let y = 0;
    for (const key of keys) {
      x += DIRECTIONS[key][0];
      y += DIRECTIONS[key][1];
    }
    const elapsed = Math.min(0.1, Math.max(0, (time - previousTime) / 1000));
    previousTime = time;
    if (x || y) {
      const pose = camera.pose();
      if (mode === 'orient') {
        orbit(pose, x, y, elapsed);
      } else {
        const { lat, lon, height, heading, pitch, roll } = pose;
        const length = Math.hypot(x, y);
        // Tilt increases ground range and foreshortens forward motion.
        // Limit compensation at 30 degrees to avoid runaway horizon speeds.
        const down = Math.max(0.5, Math.abs(Math.sin(pitch)));
        const right = x / (length * down);
        const forward = y / (length * down * down);
        const bearing =
          (heading + Math.atan2(right, forward)) * (180 / Math.PI);
        const distance =
          2 *
          Math.min(2_000_000, Math.max(10, height * 0.6)) *
          Math.hypot(right, forward) *
          elapsed;
        const point = destinationPoint(lat, lon, bearing, distance);
        camera.setView({
          destination: {
            lat: point.lat,
            lon: wrapLongitude(point.lon),
            height,
          },
          orientation: { heading, pitch, roll },
        });
      }
    }
    frame = requestFrame(step);
  }

  function keydown(event) {
    const nextMode = modeFor(event);
    if (nextMode === null || event.isComposing) {
      stop();
      return;
    }
    if (nextMode !== mode) stop();
    mode = nextMode;
    if (
      !Object.hasOwn(DIRECTIONS, event.key) ||
      !available() ||
      !canMove(event.key)
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (keys.has(event.key)) return;
    if (!keys.size) {
      if (mode === 'orient') {
        pivot = centerPivot();
        if (!pivot) {
          if (!event.repeat)
            console.warn(
              '[Keyboard navigation] No map surface at the screen center; aim at the map to tilt or rotate.',
            );
          return;
        }
      }
      camera.cancelFlight();
      camera.follow(null);
      camera.release();
      previousTime = now();
      onActive(true);
      frame = requestFrame(step);
    }
    keys.add(event.key);
  }

  function keyup(event) {
    // macOS may not deliver arrow keyup while Command is held.
    if (event.key === (mac ? 'Meta' : 'Control')) {
      stop();
      return;
    }
    if (!keys.delete(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!keys.size) {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      pivot = null;
      onActive(false);
    }
  }

  windowRef.addEventListener('keydown', keydown, true);
  windowRef.addEventListener('keyup', keyup, true);
  documentRef.addEventListener('visibilitychange', stop);
  windowRef.addEventListener('blur', stop);
  return () => {
    if (disposed) return;
    disposed = true;
    stop();
    windowRef.removeEventListener('keydown', keydown, true);
    windowRef.removeEventListener('keyup', keyup, true);
    documentRef.removeEventListener('visibilitychange', stop);
    windowRef.removeEventListener('blur', stop);
  };
}

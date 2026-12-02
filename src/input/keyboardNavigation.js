import { destinationPoint } from '../geoDistance.js';
import { wrapLongitude } from '../geo/vector.js';
import { exclusiveSurfaceActive } from '../exclusiveSurfaces.js';

const DIRECTIONS = {
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

/** Pan the map with held arrow keys regardless of which widget has focus. */
export function installKeyboardNavigation({
  camera,
  canvas,
  documentRef = canvas.ownerDocument,
  windowRef = documentRef.defaultView,
  requestFrame = (callback) => windowRef.requestAnimationFrame(callback),
  cancelFrame = (id) => windowRef.cancelAnimationFrame(id),
  now = () => performance.now(),
  onActive = () => {},
}) {
  const keys = new Set();
  let frame = null;
  let previousTime = 0;
  let disposed = false;

  const available = () =>
    camera.controls.enabled &&
    camera.controls.enableRotate &&
    !documentRef.hidden &&
    !exclusiveSurfaceActive(documentRef);

  function stop() {
    if (frame !== null) cancelFrame(frame);
    frame = null;
    if (keys.size) onActive(false);
    keys.clear();
  }

  function step(time) {
    frame = null;
    if (disposed || !available()) {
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
      const { lat, lon, height, heading, pitch, roll } = camera.pose();
      // Normalize diagonals and scale ground travel with the current zoom.
      const bearing = (heading + Math.atan2(x, y)) * (180 / Math.PI);
      const distance =
        2 * Math.min(2_000_000, Math.max(10, height * 0.6)) * elapsed;
      const point = destinationPoint(lat, lon, bearing, distance);
      camera.setView({
        destination: { lat: point.lat, lon: wrapLongitude(point.lon), height },
        orientation: { heading, pitch, roll },
      });
    }
    frame = requestFrame(step);
  }

  function keydown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      stop();
      return;
    }
    if (
      !Object.hasOwn(DIRECTIONS, event.key) ||
      event.isComposing ||
      !available()
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (keys.has(event.key)) return;
    if (!keys.size) {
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
    if (!keys.delete(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!keys.size) {
      if (frame !== null) cancelFrame(frame);
      frame = null;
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

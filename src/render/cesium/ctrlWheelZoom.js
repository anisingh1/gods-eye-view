/**
 * @module render/cesium/ctrlWheelZoom
 * @description Browser trackpad pinches and smooth scrolling (pixel-mode
 * wheel events) relayed to a Cesium scene at a usable speed, while the camera
 * controls' zoom inputs hold `ctrlWheel` (`cameraControls.js`).
 */

const PINCH_ZOOM_MULTIPLIER = 36;
const SCROLL_ZOOM_MULTIPLIER = 4.5;
const MAX_ZOOM_PIXEL_DELTA = 540;
const NEAR_SURFACE_HEIGHT_M = 100_000;
const NEAR_SURFACE_ZOOM_PIXEL_DELTA = 40;

function boundedZoomDelta(delta, pinch, height) {
  // Large amplified steps can outrun terrain loading and cross its surface.
  const limit =
    delta < 0 && Number.isFinite(height) && height < NEAR_SURFACE_HEIGHT_M
      ? NEAR_SURFACE_ZOOM_PIXEL_DELTA
      : MAX_ZOOM_PIXEL_DELTA;
  return (
    Math.sign(delta) *
    Math.min(
      Math.abs(delta) *
        (pinch ? PINCH_ZOOM_MULTIPLIER : SCROLL_ZOOM_MULTIPLIER),
      limit,
    )
  );
}

/**
 * Relay pixel-mode wheel gestures to the canvas, amplified and bounded;
 * returns its disposer. Browsers expose trackpad pinches as Ctrl+wheel
 * and two-finger scrolling as ordinary wheel events. Line/page-mode wheels
 * and modified scrolling keep their native behavior.
 */
export function installTrackpadPinchRelay(
  viewer,
  { createWheelEvent = (type, init) => new WheelEvent(type, init) } = {},
) {
  const container = viewer?.container;
  const canvas = viewer?.canvas;
  if (!container || !canvas)
    throw new TypeError('A viewer with a container and a canvas is required');

  const relayedEvents = new WeakSet();
  const relayPinch = (event) => {
    if (
      event.target !== canvas ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      relayedEvents.has(event) ||
      event.deltaMode !== 0 ||
      !Number.isFinite(event.deltaY) ||
      event.deltaY === 0
    )
      return;
    let relayed;
    try {
      relayed = createWheelEvent('wheel', {
        deltaX: event.deltaX,
        deltaY: boundedZoomDelta(
          event.deltaY,
          event.ctrlKey,
          viewer.camera?.positionCartographic?.height,
        ),
        deltaZ: event.deltaZ,
        deltaMode: event.deltaMode,
        screenX: event.screenX,
        screenY: event.screenY,
        clientX: event.clientX,
        clientY: event.clientY,
        ctrlKey: event.ctrlKey,
        bubbles: true,
        cancelable: true,
        view: globalThis.window,
      });
    } catch (error) {
      console.warn(
        'Trackpad zoom relay could not create a wheel event:',
        error,
      );
      // The native wheel binding can still consume the original.
      return;
    }
    relayedEvents.add(relayed);
    event.preventDefault();
    event.stopPropagation();
    canvas.dispatchEvent(relayed);
  };
  container.addEventListener('wheel', relayPinch, {
    capture: true,
    passive: false,
  });

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    container.removeEventListener('wheel', relayPinch, true);
  };
}

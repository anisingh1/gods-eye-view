/**
 * @module ui/creditLineHeight
 * @description Keeps `--credit-line-height` on the page's root at the
 * height of the attribution line at the bottom of the screen, so what sits
 * above it (the HUD's bottom corners) clears it when it wraps onto more
 * lines. The line is the application's own (`#gev-credits`) or the one a
 * renderer draws inside `#cesium-credits`. The command dock also clears
 * attribution when the line reaches its horizontal lane.
 */

const LINES = ['#gev-credits', '#cesium-credits .cesium-widget-credits'];

/**
 * Follow the attribution line's height in `--credit-line-height`.
 * @param {Document} [doc]
 * @returns {() => void} Stops following it and clears the property.
 */
export function trackCreditLineHeight(doc = globalThis.document) {
  const Observer = doc?.defaultView?.ResizeObserver;
  if (!doc?.documentElement || typeof Observer !== 'function') return () => {};
  const root = doc.documentElement;
  const lines = LINES.map((selector) => doc.querySelector(selector)).filter(
    Boolean,
  );
  if (!lines.length) return () => {};
  const dock = doc.getElementById('command-dock');
  const update = () => {
    const rects = lines.map((line) => line.getBoundingClientRect());
    const height = Math.max(
      0,
      ...rects.map((rect) => rect.height),
    );
    if (height > 0)
      root.style.setProperty('--credit-line-height', `${Math.ceil(height)}px`);
    else root.style.removeProperty('--credit-line-height');
    const dockRect = dock?.getBoundingClientRect();
    const viewportHeight = doc.defaultView.innerHeight;
    const overlapping = dockRect
      ? rects.filter(
          (rect) =>
            rect.height > 0 &&
            rect.right > dockRect.left &&
            rect.left < dockRect.right,
        )
      : [];
    if (overlapping.length) {
      const bottom = Math.max(
        ...overlapping.map((rect) => viewportHeight - rect.top + 6),
      );
      root.style.setProperty(
        '--dock-attribution-bottom',
        `${Math.ceil(bottom)}px`,
      );
    } else root.style.removeProperty('--dock-attribution-bottom');
  };
  const observer = new Observer(update);
  for (const line of lines) observer.observe(line);
  if (dock) observer.observe(dock);
  doc.defaultView.addEventListener('resize', update);
  update();
  return () => {
    observer.disconnect();
    doc.defaultView.removeEventListener('resize', update);
    root.style.removeProperty('--credit-line-height');
    root.style.removeProperty('--dock-attribution-bottom');
  };
}

const ORDER = { hybrid: 100, traffic: 101, labels: 102 };

/** Transparent raster overlays; the provider selects road and label detail per zoom. */
export function tomtomImagerySpec(
  kind,
  {
    fetchImpl = (...args) => globalThis.fetch(...args),
    onTile = () => {},
    onError = (error) => console.warn('[TomTom imagery]', error),
    at = 0,
  } = {},
) {
  if (!Object.hasOwn(ORDER, kind))
    throw new TypeError(`Unknown TomTom overlay: ${kind}`);
  return {
    kind: 'xyz',
    url: `/api/tomtom/${kind}/{z}/{x}/{y}.png?at=${at}`,
    tiling: 'webMercator',
    minLevel: 0,
    maxLevel: 22,
    tileSize: 256,
    zOrder: ORDER[kind],
    shows: kind === 'traffic' ? 'traffic' : 'labels',
    credit: { text: '© TomTom', inline: true },
    maxConcurrentRequests: 4,
    async fetchTile({ tile, url, signal }) {
      const key = `${tile.level}/${tile.x}/${tile.y}`;
      try {
        const response = await fetchImpl(url, { signal });
        if (!response.ok)
          throw Object.assign(
            new Error(
              `TomTom ${kind} tiles unavailable (HTTP ${response.status})`,
            ),
            {
              status: response.status,
            },
          );
        const bytes = await response.arrayBuffer();
        signal.throwIfAborted();
        onTile({
          key,
          stale: (response.headers.get('x-tomtom-cache') || '').startsWith(
            'STALE',
          ),
          at: Number(response.headers.get('x-tomtom-fetched-at')) || Date.now(),
        });
        return { bytes, contentType: 'image/png' };
      } catch (error) {
        if (!signal.aborted) onError(error, key);
        throw error;
      }
    },
  };
}

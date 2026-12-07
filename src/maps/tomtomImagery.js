/** Transparent live traffic imagery; credentials remain on the server. */
export function tomtomTrafficImagerySpec({
  fetchImpl = (...args) => globalThis.fetch(...args),
  onTile = () => {},
  onError = (error) => console.warn('[TomTom imagery]', error),
  at = 0,
} = {}) {
  return {
    kind: 'xyz',
    url: `/api/tomtom/traffic/{z}/{x}/{y}.png?at=${at}`,
    tiling: 'webMercator',
    minLevel: 0,
    maxLevel: 22,
    tileSize: 256,
    zOrder: 101,
    shows: 'traffic',
    credit: { text: '© TomTom', inline: true },
    maxConcurrentRequests: 4,
    async fetchTile({ tile, url, signal }) {
      const key = `${tile.level}/${tile.x}/${tile.y}`;
      try {
        const response = await fetchImpl(url, { signal });
        if (!response.ok)
          throw Object.assign(
            new Error(
              `TomTom traffic tiles unavailable (HTTP ${response.status})`,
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

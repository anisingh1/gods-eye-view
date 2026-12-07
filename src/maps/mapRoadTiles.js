import { estimateOpenFreeMapProjectionBytes } from '../sources/openFreeMap.js';
import { phaseTiming } from '../sources/phaseTiming.js';

const keyOf = ({ z, x, y }) => `${z}/${x}/${y}`;

function overlaps(a, b) {
  const parent = a.z <= b.z ? a : b;
  const child = a.z <= b.z ? b : a;
  const scale = 2 ** (child.z - parent.z);
  return (
    Math.floor(child.x / scale) === parent.x &&
    Math.floor(child.y / scale) === parent.y
  );
}

/** Keep requested and displayed coverage pinned within the reusable tile cache. */
export function createMapRoadTiles(
  draw,
  { id, maxTiles = 96, maxCacheBytes = 64 * 1024 * 1024 },
) {
  const entries = new Map();
  let wanted = new Map();
  let displayed = new Set();
  let deferZoom = false;
  let shown = true;
  let cacheBytes = 0;

  function build(entry) {
    if (!entry.set && entry.data.roads.length) {
      const start = performance.now();
      const set = draw.lines({
        id: `${id}:${entry.key}`,
        clampTo: 'both',
        pickable: false,
        show: false,
      });
      try {
        set.set(entry.data.roads);
        entry.set = set;
        phaseTiming(
          'road-submit',
          start,
          {
            key: entry.key,
            roads: entry.data.roads.length,
            segments: entry.data.roads.reduce(
              (total, road) => total + Math.max(0, road.positions.length - 1),
              0,
            ),
          },
          'map-labels',
        );
      } catch (error) {
        set.dispose();
        throw error;
      }
    }
  }

  function show(entry, visible) {
    if (visible) build(entry);
    if (entry.set && entry.set.show !== visible) entry.set.show = visible;
  }

  function remove(key, entry) {
    entry.set?.dispose();
    entries.delete(key);
    cacheBytes -= entry.bytes;
  }

  function trim() {
    for (const [key, entry] of entries) {
      if (entries.size <= maxTiles && cacheBytes <= maxCacheBytes) break;
      if (!wanted.has(key) && !displayed.has(key)) remove(key, entry);
    }
  }

  function refresh() {
    const tiles = [...wanted.values()];
    const previous = [...displayed]
      .map((key) => entries.get(key))
      .filter(
        (entry) =>
          entry.tile.z !== tiles[0]?.z &&
          tiles.some((tile) => overlaps(entry.tile, tile)),
      );
    // Keep a single previous LOD until its replacement coverage is complete.
    const waiting =
      previous.length &&
      [...wanted.keys()].some((key) => {
        const entry = entries.get(key);
        return (
          !entry ||
          (deferZoom && shown && entry.data.roads.length && !entry.set)
        );
      });
    const next = new Set(
      waiting
        ? previous.map((entry) => entry.key)
        : [...wanted.keys()].filter((key) => entries.has(key)),
    );
    if (shown) for (const key of next) build(entries.get(key));
    for (const key of next) show(entries.get(key), shown);
    for (const [key, entry] of entries) if (!next.has(key)) show(entry, false);
    displayed = next;
    trim();
  }

  return {
    select(tiles, { defer = false } = {}) {
      deferZoom = defer;
      wanted = new Map(tiles.map((tile) => [keyOf(tile), tile]));
      refresh();
      for (const key of wanted.keys()) {
        const entry = entries.get(key);
        if (!entry) continue;
        entries.delete(key);
        entries.set(key, entry);
      }
      return tiles.filter((tile) => !entries.has(keyOf(tile)));
    },
    put(tile, data) {
      const key = keyOf(tile);
      let entry = entries.get(key);
      if (!entry) {
        // Draped geometry expands each segment into vertices and indices on CPU/GPU.
        const bytes =
          estimateOpenFreeMapProjectionBytes(data) +
          data.roads.reduce(
            (total, road) =>
              total + Math.max(0, road.positions.length - 1) * 1024,
            0,
          );
        entry = { key, tile, data, bytes, set: null };
        entries.set(key, entry);
        cacheBytes += bytes;
      }
      refresh();
    },
    showRoads(value) {
      shown = value;
      for (const [key, entry] of entries)
        show(entry, shown && displayed.has(key));
    },
    labels() {
      return [...displayed].flatMap((key) => entries.get(key).data.labels);
    },
    stats: () => ({
      tiles: entries.size,
      cacheBytes,
      visibleRoads: shown
        ? [...displayed].reduce(
            (count, key) => count + entries.get(key).data.roads.length,
            0,
          )
        : 0,
    }),
    clear() {
      for (const [key, entry] of entries) remove(key, entry);
      wanted.clear();
      displayed.clear();
    },
  };
}

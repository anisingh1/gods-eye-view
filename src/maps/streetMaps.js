export const STREET_MAP_IDS = Object.freeze([
  'osm',
  'maptiler-streets',
  'tomtom-map',
]);

export const MAPTILER_CREDITS = Object.freeze([
  {
    text: '© MapTiler',
    href: 'https://www.maptiler.com/copyright/',
    logoUrl: 'https://api.maptiler.com/resources/logo.svg',
    inline: true,
  },
  {
    text: '© OpenStreetMap contributors',
    href: 'https://www.openstreetmap.org/copyright',
    inline: true,
  },
]);

export const TOMTOM_CREDITS = Object.freeze([
  {
    text: '© TomTom',
    href: 'https://www.tomtom.com/copyright/',
    inline: true,
  },
]);

export function maptilerImagerySpec(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('MapTiler Streets requires MAPTILER_API_KEY');
  const styleUrl = `https://api.maptiler.com/maps/streets-v4/style.json?key=${encodeURIComponent(key)}`;
  let pending = null;
  let renderer = null;
  let overviewImage = null;
  let destroyed = false;
  async function draw(tile, canvas, overview = false) {
    if (destroyed)
      throw new DOMException('MapTiler source disposed', 'AbortError');
    pending ??= import('./maptilerVector.js')
      .then(({ createMaptilerVectorRenderer }) =>
        createMaptilerVectorRenderer(styleUrl),
      )
      .then(async (owner) => {
        if (destroyed) {
          owner.destroy();
          throw new DOMException('MapTiler source disposed', 'AbortError');
        }
        renderer = owner;
        const image = document.createElement('canvas');
        image.width = image.height = 512;
        await owner.drawOverview(image);
        overviewImage = image;
        return owner;
      });
    const job = pending;
    try {
      const owner = await job;
      if (destroyed)
        throw new DOMException('MapTiler source disposed', 'AbortError');
      if (overview) {
        const context = canvas.getContext('2d');
        if (!context)
          throw new Error('MapTiler overview canvas is unavailable');
        context.drawImage(overviewImage, 0, 0, canvas.width, canvas.height);
      } else {
        await owner.draw(tile, canvas);
      }
    } catch (error) {
      if (pending === job) {
        renderer?.destroy();
        renderer = null;
        overviewImage = null;
        pending = null;
      }
      throw error;
    }
  }
  return {
    kind: 'canvas',
    tiling: 'webMercator',
    tileSize: 256,
    minLevel: 0,
    maxLevel: 20,
    maxConcurrentRequests: 16,
    preloadAncestors: false,
    overview: {
      kind: 'canvas',
      shows: 'map-overview',
      tiling: 'webMercator',
      tileSize: 512,
      minLevel: 0,
      maxLevel: 0,
      maxConcurrentRequests: 1,
      drawTile: (tile, canvas) => draw(tile, canvas, true),
    },
    drawTile: (tile, canvas) => draw(tile, canvas),
    isDestroyed: () => destroyed,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      renderer?.destroy();
      renderer = null;
      overviewImage = null;
    },
  };
}

export function tomtomImagerySpec() {
  return {
    kind: 'xyz',
    url: '/api/tomtom/basic/{z}/{x}/{y}.png',
    tiling: 'webMercator',
    tileSize: 256,
    minLevel: 0,
    maxLevel: 22,
  };
}

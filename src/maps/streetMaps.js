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
  return {
    kind: 'xyz',
    url: `https://api.maptiler.com/maps/streets-v4/256/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}`,
    tiling: 'webMercator',
    tileSize: 256,
    minLevel: 0,
    maxLevel: 20,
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

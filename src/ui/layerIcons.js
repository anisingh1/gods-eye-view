/** Monochrome layer symbols on a shared 24-unit grid. */
export const LAYER_ICON_PATHS = Object.freeze({
  'day-night':
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v18M12 7h6M12 12h9M12 17h6',
  terrain: 'm3 20 6-14 4 8 3-5 5 11H3Zm3-7 3 2 3-3M14 13l2 2 2-1',
  road: 'M8 3 3 21M16 3l5 18M12 4v3M12 11v3M12 18v3',
  traffic:
    'm5 9 2-5h10l2 5M3 10a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v8H3v-8ZM5 18v3M19 18v3M6 13h2M16 13h2',
  transit:
    'M5 18V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v13H5ZM5 7h14M5 13h14M12 7v6M7 18v3M17 18v3M8 16h.01M16 16h.01',
  rail: 'M6 16V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v11H6ZM6 7h12M6 12h12M8 16l-4 5M16 16l4 5M7 19h10M9 14h.01M15 14h.01',
  'recent-imagery':
    'm9 8 7 7-5 5-7-7 5-5ZM11 6l4-4 7 7-4 4M6 11l-4 4 7 7 4-4M7 5l2-2M19 17l2 2M15 9l-3 3',
  'street-level':
    'M3 7h4l2-3h6l2 3h4v13H3V7Zm13 6a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM18 10h.01',
  'local-datacenters':
    'M4 3h16v18H4V3ZM4 9h16M4 15h16M7 6h.01M7 12h.01M7 18h.01M11 6h6M11 12h6M11 18h6',
  earthquakes: 'M3 12h4l2-8 4 16 2-8h6M3 5h3M18 19h3',
  'local-firms':
    'M13 3c1 5-4 6-4 10-2-1-3-3-3-3-4 6-1 11 6 11 6 0 10-7 5-12 0 3-2 4-2 4 1-4 0-7-2-10ZM12 15c-3 3-2 6 0 6s3-3 0-6Z',
  'gnss-integrity':
    'M4 7a10 10 0 0 0 13 13L4 7ZM9 12l8-8M15 4h2v2M12 19v2M7 21h10M14 3a7 7 0 0 1 7 7',
  's2-ghostmaps': 'M5 21V10a7 7 0 0 1 14 0v11l-4-3-3 3-3-3-4 3ZM9 10v2M15 10v2',
  news: 'M4 4h14v16H4a2 2 0 0 1-2-2V8h2M18 8h4v10a2 2 0 0 1-4 0M7 8h7M7 12h7M7 16h4',
  'weather-satellite': 'M6 19a4 4 0 0 1-1-8 7 7 0 0 1 13-2 5 5 0 0 1 0 10H6Z',
  'weather-radar':
    'M6 14a4 4 0 0 1-1-8 6 6 0 0 1 11-1 5 5 0 0 1 2 9M7 17l-1 4M12 17l-1 4M17 17l-1 4',
  'weather-cyclones':
    'M9 9a4.25 4.25 0 1 0 6 6 4.25 4.25 0 0 0-6-6ZM9 9c-1-4 4-7 10-5M15 15c1 4-4 7-10 5M9 9C5 10 2 15 4 19M15 15c4-1 7-6 5-10',
  wind: 'M3 8h12a3 3 0 1 0-3-3M3 12h16a2 2 0 1 1-2 2M3 16h7a3 3 0 1 1-3 3',
  temperature:
    'M9 14.5V5a3 3 0 0 0-6 0v9.5a4.25 4.25 0 1 0 6 0ZM6 9v9M15 5h6M15 10h4M15 15h6M15 20h4',
  pressure:
    'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM12 5v2M5 12h2M17 12h2M12 12l4-5M9 17h6',
  'air-quality':
    'M3 7h11M18 7h3M3 12h3M10 12h11M3 17h13M20 17h1M17 3v.01M7 21v.01',
  radio: 'M3 10h18v11H3V10ZM7 10l10-7M7 14h.01M7 17h.01M12 14h6M12 17h6',
  directions: 'm12 2 10 10-10 10L2 12 10-10ZM7 14v-3h9M13 8l3 3-3 3',
  'osm-places':
    'M19 9c0 5-7 12-7 12S5 14 5 9a7 7 0 0 1 14 0ZM15 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  'bhote-koshi-2026': 'm3 19 6-14 4 8 3-5 5 11M3 22h5l2-3 3 3 2-2h6',
  'bhote-koshi-locator':
    'M19 12a7 7 0 1 0-14 0 7 7 0 0 0 14 0ZM12 2v5M12 17v5M2 12h5M17 12h5',
});

export const DEFAULT_LAYER_ICON_PATH =
  'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5';

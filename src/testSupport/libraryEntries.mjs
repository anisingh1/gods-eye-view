import { libraryEntry as shippedEntry } from '../library/catalog.js';
import { BLACK_MARBLE_ENTRY } from '../library/blackMarbleEntry.js';
import { TERRAIN_ENTRY } from '../library/terrainEntry.js';

const base = {
  kind: 'tiles',
  family: 'imagery',
  title: 'Test layer',
  provider: 'Test provider',
  description: 'Synthetic acquisition fixture.',
  maintainer: 'test',
  coverage: { global: true },
  source: {
    format: 'xyz',
    url: 'https://tiles.example.org/{z}/{x}/{y}.png',
    fetch: 'browser-direct',
    cacheSeconds: 86400,
    minZoom: 0,
    maxZoom: 18,
  },
  display: { opacity: 1 },
  licence: { name: 'CC0', url: 'https://example.org/licence' },
  attribution: { text: 'Test provider' },
  status: 'community',
};
const fixtures = {
  'nasa-black-marble': BLACK_MARBLE_ENTRY,
  'mapterhorn-terrain': TERRAIN_ENTRY,
  'test-topo': { ...base },
  'test-aerial': {
    ...base,
    coverage: { countries: ['FR'], bbox: [-5.5, 41.2, 9.8, 51.2] },
    source: { ...base.source, bounded: true },
    display: {
      outline: 'coverage',
      aerial: true,
      opacity: 1,
      noDataColor: '#0a3b59',
    },
  },
  'test-country-aerial': {
    ...base,
    coverage: { countries: ['EE'], bbox: [21.76, 57.51, 28.21, 59.68] },
    display: { outline: 'coverage', aerial: true, opacity: 1 },
  },
  'test-local-aerial': {
    ...base,
    coverage: {
      countries: ['US'],
      bbox: [-82.3101, 26.3138, -81.5591, 26.796],
    },
    display: { outline: 'coverage', aerial: true, opacity: 1 },
  },
  'test-bbox-aerial': {
    ...base,
    coverage: { bbox: [-95.3997, 38.8881, -95.113, 39.0507] },
    display: { outline: 'bbox', aerial: true, opacity: 1 },
  },
  'test-dense-tiles': {
    ...base,
    coverage: { countries: ['NO'], bbox: [3.7, 57.6, 32, 71.6] },
    source: { ...base.source, minZoom: 14 },
  },
  'test-buildings': {
    ...base,
    kind: 'dataset',
    family: 'infrastructure',
    source: {
      format: 'arcgis',
      url: 'https://features.example.org/FeatureServer/0',
      query: { outFields: 'OCC_CLS,PRIM_OCC,HEIGHT,SQFEET' },
      fetch: 'browser-direct',
      view: { maxAltitudeM: 4000, sample: [-77.04, 38.885, -77.02, 38.9] },
      cacheSeconds: 86400,
      maxBytes: 8388608,
      maxFeatures: 2000,
      maxPages: 1,
    },
    display: {
      color: '#a0aec0',
      label: 'PRIM_OCC',
      fields: ['OCC_CLS', 'HEIGHT'],
      colorBy: {
        field: 'OCC_CLS',
        colors: {
          Residential: '#3987e5',
          Commercial: '#c98500',
          Industrial: '#d55181',
          'Utility and Misc': '#d55181',
          Government: '#008300',
          Education: '#008300',
          Assembly: '#008300',
        },
        labels: {
          Residential: 'Residential',
          Commercial: 'Commercial',
          Industrial: 'Industrial and utility',
          'Utility and Misc': 'Industrial and utility',
          Government: 'Public (government, education, assembly)',
          Education: 'Public (government, education, assembly)',
          Assembly: 'Public (government, education, assembly)',
        },
      },
    },
  },
  'test-energy-ratings': {
    ...base,
    kind: 'dataset',
    family: 'infrastructure',
    source: {
      format: 'geoparquet',
      url: 'https://data.example.org/ratings/',
      partitions: {
        listUrl: 'https://data.example.org/?list-type=2&prefix=ratings/',
        keyBase: 'https://data.example.org/',
      },
      fetch: 'browser-direct',
      view: { maxAltitudeM: 4000, sample: [-3.19, 51.47, -3.16, 51.49] },
      cacheSeconds: 86400,
      maxBytes: 8388608,
      maxFeatures: 6000,
    },
    display: {
      color: '#a0aec0',
      label: 'UPRN',
      fields: ['CURRENT_ENERGY_RATING', 'POTENTIAL_ENERGY_RATING'],
    },
  },
  'test-bridges': {
    ...base,
    source: {
      ...base.source,
      view: { maxAltitudeM: 4000, sample: [-77.04, 38.885, -77.02, 38.9] },
    },
    kind: 'dataset',
    display: {
      colorBy: {
        field: 'condition',
        colors: { G: '#0ca30c', F: '#fab219', P: '#d03b3b' },
        labels: { G: 'Good', F: 'Fair', P: 'Poor' },
      },
    },
  },
};

/** Synthetic entries exercise generic formats even when no shipped entry uses one. */
export function libraryEntry(id) {
  return (
    shippedEntry(id) ?? (fixtures[id] ? { ...fixtures[id], id } : undefined)
  );
}

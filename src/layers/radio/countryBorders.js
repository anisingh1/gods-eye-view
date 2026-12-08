import { decodeRing } from '../../data/adminBoundaries.js';
import { loadBundledJson } from '../../data/bundledJson.js';
import { createRetryableLoader } from '../../data/retryableLoad.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { douglasPeucker } from '../../sources/featureGeometry.js';

const COUNTRIES_URL = new URL(
  '../../data/local_data/natural_earth/countries.json',
  import.meta.url,
);
const INDIA_VIEW_URL = new URL(
  '../../data/local_data/natural_earth/radio_india.json',
  import.meta.url,
);

const DETAIL = Object.freeze({
  global: { tolerance: 0.12, minSpan: 0.12 },
  regional: { tolerance: 0.025, minSpan: 0.025 },
  local: { tolerance: 0, minSpan: 0 },
});
const detailCache = new Map();

export function radioCountryBorderDetail(height, previous) {
  if (previous === 'global' && height >= 4_500_000) return previous;
  if (previous === 'local' && height < 1_100_000) return previous;
  if (previous === 'regional' && height >= 900_000 && height < 5_500_000)
    return previous;
  if (height >= 5_000_000) return 'global';
  if (height >= 1_000_000) return 'regional';
  return 'local';
}

const loadRings = createRetryableLoader(async () => {
  const [pack, indiaView] = await Promise.all([
    loadBundledJson(COUNTRIES_URL),
    loadBundledJson(INDIA_VIEW_URL),
  ]);
  const overrides = new Map(
    indiaView.features.map((feature) => [feature.iso, feature]),
  );
  const rings = [];
  for (const original of pack.features) {
    if (indiaView.meta.removes.includes(original.iso)) continue;
    const feature = overrides.get(original.iso) ?? original;
    // The annotation pack also has UK constituent countries, not national borders.
    if (feature.type === 'Constituent country') continue;
    for (const [partIndex, polygon] of feature.polygons.entries()) {
      for (const [ringIndex, encoded] of polygon.entries()) {
        const ring = decodeRing(encoded, feature.d ?? pack.meta.decimals);
        const latitudes = ring.map((point) => point[1]);
        const longitudes = ring.map((point) => point[0]);
        const south = Math.min(...latitudes);
        const north = Math.max(...latitudes);
        rings.push({
          id: `country:${feature.iso}:${partIndex}:${ringIndex}`,
          ring: [...ring, ring[0]],
          primary: partIndex === 0 && ringIndex === 0,
          span: Math.max(
            north - south,
            (Math.max(...longitudes) - Math.min(...longitudes)) *
              Math.cos(((south + north) * Math.PI) / 360),
          ),
        });
      }
    }
  }
  return rings;
});

export async function loadRadioCountryBorders(detail = 'local') {
  if (!Object.hasOwn(DETAIL, detail))
    throw new Error(`Unknown Radio border detail: ${detail}`);
  const rings = await loadRings();
  if (detailCache.has(detail)) return detailCache.get(detail);
  const { tolerance, minSpan } = DETAIL[detail];
  const lines = [];
  for (const { id, ring, primary, span } of rings) {
    if (!primary && span < minSpan) continue;
    const simplified = tolerance ? douglasPeucker(ring, tolerance) : ring;
    const points = simplified.length >= 4 ? simplified : ring;
    lines.push({
      id,
      positions: points.map(([lon, lat]) => fromDegrees(lon, lat)),
      widthPx: 0.5,
      mode: 'draped',
      style: { kind: 'solid', color: [1, 1, 1, 0.65] },
    });
  }
  detailCache.set(detail, lines);
  return lines;
}

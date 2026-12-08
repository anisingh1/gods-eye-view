import { loadBundledJson } from '../data/bundledJson.js';
import { createRetryableLoader } from '../data/retryableLoad.js';
import { fromDegrees, toLonLatH } from '../geo/ellipsoid.js';
import { tileToBBox } from '../data/tomtomTiles.js';

const PLACES_URL = new URL(
  '../data/local_data/natural_earth/populated_places.json',
  import.meta.url,
);
const SETTLEMENT_KINDS = new Set(['city', 'town', 'village', 'hamlet']);

export const isWeatherCity = (label) => SETTLEMENT_KINDS.has(label.kind);

/** Cull cached global anchors before merging, sampling and projecting them. */
export function weatherCitiesInTiles(cities, tiles) {
  const boxes = tiles.map(({ z, x, y }) => {
    const box = tileToBBox(z, x, y);
    if (y === 0) box.north = 90;
    if (y === 2 ** z - 1) box.south = -90;
    return box;
  });
  return cities.filter(({ lat, lon }) =>
    boxes.some(
      ({ west, south, east, north }) =>
        lat >= south && lat <= north && lon >= west && lon <= east,
    ),
  );
}

/** Prefer a detailed tile anchor without hiding distant cities sharing its name. */
export function mergeWeatherCities(bundled, local) {
  // Large vector-tile ranks order local features, not global zoom classes.
  const detailed = local.map((label) => ({
    ...label,
    displayClass:
      Number.isInteger(label.displayClass) &&
      label.displayClass >= 0 &&
      label.displayClass <= 5
        ? label.displayClass
        : null,
  }));
  const names = new Map();
  const key = (label) => label.title.trim().toLocaleLowerCase();
  for (const label of detailed) {
    const name = key(label);
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(label);
  }
  return [
    ...bundled.filter((label) => {
      const match = names
        .get(key(label))
        ?.find(
          (candidate) =>
            Math.hypot(
              candidate.position.x - label.position.x,
              candidate.position.y - label.position.y,
              candidate.position.z - label.position.z,
            ) < 20_000,
        );
      if (!match) return true;
      match.displayClass =
        match.displayClass == null
          ? label.displayClass
          : Math.min(match.displayClass, label.displayClass);
      match.weatherPoint =
        Number.isFinite(label.lat) && Number.isFinite(label.lon)
          ? { lat: label.lat, lon: label.lon }
          : toLonLatH(label.position);
      return false;
    }),
    ...detailed,
  ];
}

/** Global city anchors remain available before low-zoom vector tiles name them. */
export const loadWeatherCities = createRetryableLoader(async () => {
  const pack = await loadBundledJson(PLACES_URL);
  return pack.places.map(
    ([title, lat, lon, displayClass, populationClass]) => ({
      id: `weather-city:${title}:${lat}:${lon}`,
      title: title.replace(/\s+/g, ' '),
      kind: 'city',
      lat,
      lon,
      displayClass,
      priority: 2 + displayClass / 10 - populationClass / 1000,
      position: fromDegrees(lon, lat),
    }),
  );
});

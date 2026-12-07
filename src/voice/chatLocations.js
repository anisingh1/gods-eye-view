import { waitForSignal } from '../sources/requestDeadline.js';

export const CHAT_LOCATION_TOOL = {
  name: 'resolve_chat_location',
  description:
    'Resolve current_location using device GPS with browser permission, or a place ID/name from the most recent places search (minor typos accepted). ' +
    'Use this before planning directions to a previously listed hotel or other place. Returns exact lat/lon, never a guessed map location. ' +
    'For an ambiguous name ask the user to choose; for denied GPS permission ask for an explicit starting address.',
  parameters: {
    type: 'object',
    properties: { place: { type: 'string', minLength: 1, maxLength: 200 } },
    required: ['place'],
    additionalProperties: false,
  },
};

const normalized = (name) =>
  String(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const isCurrentLocation = (name) =>
  /^(?:current location|my (?:current )?location|my position|here)$/.test(
    normalized(name),
  );

/** Conservative single-edit correction; multiple plausible matches are never ranked away. */
function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function matchChatPlace(rows, name) {
  const wanted = normalized(name);
  const exact = rows.filter(
    (row) => row.id === name || normalized(row.name) === wanted,
  );
  const matches = exact.length
    ? exact
    : rows.filter((row) => {
        const label = normalized(row.name);
        return (
          wanted.length >= 4 &&
          (label.includes(wanted) || oneEdit(label, wanted))
        );
      });
  if (matches.length > 1)
    throw new Error(
      'Several previous search results match. Ask the user to choose a hotel or place by its full name.',
    );
  return matches[0] ?? null;
}

export function createChatLocations({
  geolocation = globalThis.navigator?.geolocation,
} = {}) {
  let rows = [];
  return {
    remember(result) {
      if (
        ['search_places', 'places_nearby'].includes(result?.tool) &&
        Array.isArray(result.data?.rows)
      ) {
        if (
          result.data.rows.length > 20 ||
          result.data.rows.some(
            (row) =>
              typeof row?.name !== 'string' ||
              !Number.isFinite(row.lat) ||
              !Number.isFinite(row.lon) ||
              Math.abs(row.lat) > 90 ||
              Math.abs(row.lon) > 180,
          )
        )
          throw new Error('Invalid map place results');
        rows = result.data.rows.slice(0, 20);
      }
    },
    clear() {
      rows = [];
    },
    context: () => rows,
    async resolve({ place }, { signal } = {}) {
      signal?.throwIfAborted();
      if (!isCurrentLocation(place)) {
        const found = matchChatPlace(rows, place);
        if (!found)
          throw new Error(
            'No matching place in the latest search results. Ask for the full name or search the requested area again.',
          );
        return {
          ok: true,
          source: 'Google Places search result',
          id: found.id,
          label: found.name,
          lat: found.lat,
          lon: found.lon,
        };
      }
      if (!geolocation?.getCurrentPosition)
        throw new Error(
          'Location requires HTTPS or localhost and a browser that supports geolocation.',
        );
      const position = await waitForSignal(
        new Promise((resolve, reject) => {
          geolocation.getCurrentPosition(
            resolve,
            (error) =>
              reject(
                new Error(
                  error?.code === 1 || error?.name === 'SecurityError'
                    ? 'Location access denied. Allow location access in your browser and try again.'
                    : error?.code === 3
                      ? 'Location request timed out. Please try again.'
                      : 'Unable to determine your location. Please try again.',
                ),
              ),
            { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
          );
        }),
        signal,
      );
      signal?.throwIfAborted();
      const {
        latitude: lat,
        longitude: lon,
        accuracy,
      } = position?.coords ?? {};
      if (
        !Number.isFinite(lat) ||
        Math.abs(lat) > 90 ||
        !Number.isFinite(lon) ||
        Math.abs(lon) > 180
      )
        throw new Error('Unable to determine your location. Please try again.');
      return {
        ok: true,
        source: 'device geolocation',
        lat,
        lon,
        accuracy_m: Number.isFinite(accuracy) ? accuracy : null,
      };
    },
  };
}

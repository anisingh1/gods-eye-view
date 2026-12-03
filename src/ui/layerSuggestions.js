/** With a layer on, what goes with it. */
const COMPANIONS = Object.freeze({
  'local-firms': ['wind'],
  earthquakes: ['local-firms'],
});

const MAX_SUGGESTIONS = 3;

/**
 * Up to `MAX_SUGGESTIONS` layer ids to suggest.
 * @param {object[]} rows The data manager's layer rows.
 * @returns {string[]}
 */
export function suggestLayers(rows) {
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  const on = (rows || []).filter((row) => row.enabled).map((row) => row.id);
  const candidates = on.flatMap((id) => COMPANIONS[id] || []);
  const picked = [];
  for (const id of candidates) {
    if (picked.length >= MAX_SUGGESTIONS) break;
    const row = byId.get(id);
    if (
      !row ||
      row.enabled ||
      picked.includes(id) ||
      row.showInTogglePanel === false ||
      row.stats?.keyRequired === true ||
      row.stats?.sourceUnavailable === true ||
      // FIRMS uses a server-side key. Before a successful update the
      // browser cannot distinguish a keyless host from an unused feed.
      (id === 'local-firms' && !row.stats?.lastUpdate)
    )
      continue;
    picked.push(id);
  }
  return picked;
}

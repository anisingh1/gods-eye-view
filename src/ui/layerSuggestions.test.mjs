import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestLayers } from './layerSuggestions.js';

const row = (id, extra = {}) => ({ id, enabled: false, ...extra });
const ALL = [
  'street-level',
  'transit',
  'local-firms',
  'wind',
  'earthquakes',
].map((id) => row(id, { stats: { lastUpdate: 1 } }));

test('Earthquakes suggests Active Fires only after a successful FIRMS update', () => {
  const earthquakes = row('earthquakes', { enabled: true });
  const firms = (stats) => row('local-firms', { stats });

  assert.deepEqual(
    suggestLayers([earthquakes, firms({ lastUpdate: null })]),
    [],
  );
  assert.deepEqual(suggestLayers([earthquakes, firms({ lastUpdate: 1 })]), [
    'local-firms',
  ]);
  assert.deepEqual(
    suggestLayers([earthquakes, firms({ lastUpdate: 1, keyRequired: true })]),
    [],
  );
});

test('without an enabled companion there are no default suggestions', () => {
  assert.deepEqual(suggestLayers(ALL), []);
});

test('a layer with an unavailable source is not suggested', () => {
  const rows = ALL.map((layer) =>
    layer.id === 'local-firms'
      ? { ...layer, stats: { sourceUnavailable: true } }
      : layer.id === 'earthquakes'
        ? { ...layer, enabled: true }
        : layer,
  );
  assert.deepEqual(suggestLayers(rows), []);
});

test('with layers on, what goes with them comes first; a layer that is on is never suggested', () => {
  const rows = ALL.map((layer) =>
    layer.id === 'local-firms' ? { ...layer, enabled: true } : layer,
  );
  assert.deepEqual(suggestLayers(rows), ['wind']);
  const windOn = rows.map((layer) =>
    layer.id === 'wind' ? { ...layer, enabled: true } : layer,
  );
  assert.deepEqual(suggestLayers(windOn), []);
});

test('never more than three, never a layer whose key is missing or that has no row', () => {
  const rows = ALL.map((layer) =>
    layer.id === 'local-firms'
      ? { ...layer, stats: { keyRequired: true } }
      : layer.id === 'wind'
        ? { ...layer, showInTogglePanel: false }
        : layer.id === 'earthquakes'
          ? { ...layer, enabled: true }
          : layer,
  );
  assert.deepEqual(suggestLayers(rows), []);
  assert.deepEqual(suggestLayers([]), []);
  assert.deepEqual(
    suggestLayers([
      row('local-firms', { enabled: true }),
      row('wind', { showInTogglePanel: false }),
    ]),
    [],
  );
  const many = suggestLayers(
    ALL.map((layer) =>
      ['local-firms', 'earthquakes'].includes(layer.id)
        ? { ...layer, enabled: true }
        : layer,
    ),
  );
  assert.deepEqual(many, ['wind']);
});

// Voice card in the UI language: every tool's plan step, the bare "Layer"
// step, whole error lines and long headlines, and the snapshot clock.
// What the model receives stays English.
import assert from 'node:assert/strict';
import test from 'node:test';
import { inLocale } from '../testSupport/inLocale.mjs';
import { GEV_ACTION_SCHEMAS } from './actionSchemas.js';
import { presentResult, shownSnapshotTime } from './resultDisplay.js';
import { CITY_POIS } from '../cityPois.js';
import { attachVoiceResult, narrationLabel, planStepLabel } from './speech.js';
import {
  initialVoiceCardState,
  reduceVoiceCard,
  voiceCardView,
} from './voiceCardPresentation.js';

const TOOLS = GEV_ACTION_SCHEMAS.map((schema) => schema.name);

test('every tool has a plan label, never its raw name', () => {
  for (const name of TOOLS) {
    const label = planStepLabel(name, {});
    assert.notEqual(label, name.replace(/_/g, ' '), name);
    assert.doesNotMatch(label, /_/, name);
  }
  assert.equal(planStepLabel('analyst_query', {}), 'Analyst query');
  assert.equal(
    planStepLabel('adjust_camera_zoom', { direction: 'in' }),
    'Zoom in',
  );
  assert.equal(
    planStepLabel('adjust_camera_zoom', { direction: 'out' }),
    'Zoom out',
  );
  // A tool the card does not know keeps its name in English.
  assert.equal(planStepLabel('brand_new_tool', {}), 'brand new tool');
});

for (const locale of ['ru', 'es']) {
  test(`${locale} plan labels are all translated`, () => {
    const english = Object.fromEntries(
      TOOLS.map((name) => [name, planStepLabel(name, { direction: 'out' })]),
    );
    inLocale(locale, () => {
      for (const name of TOOLS) {
        // A layer switch without a layer is checked below.
        const label = planStepLabel(name, { direction: 'out' });
        assert.notEqual(label, english[name], `${name}: "${label}"`);
      }
    });
  });
}

test('analyst query and an unknown tool in ru and es', () => {
  inLocale('ru', () => {
    assert.equal(planStepLabel('analyst_query', {}), 'Аналитический запрос');
    assert.equal(planStepLabel('brand_new_tool', {}), 'Действие');
  });
  inLocale('es', () => {
    assert.equal(planStepLabel('analyst_query', {}), 'Consulta analítica');
    assert.equal(planStepLabel('brand_new_tool', {}), 'Acción');
  });
});

test('a layer step with no layer agrees with "Capa"', () => {
  const step = (enabled) => planStepLabel('set_layer_visibility', { enabled });
  assert.equal(step(true), 'Layer on');
  assert.equal(step(false), 'Layer off');
  inLocale('es', () => {
    assert.equal(step(true), 'Capa: activada');
    assert.equal(step(false), 'Capa: desactivada');
    // A named layer keeps the shared "{label} on" wording.
    assert.match(
      planStepLabel('set_layer_visibility', {
        layerId: 'earthquakes',
        enabled: true,
      }),
      /: activado$/,
    );
  });
  inLocale('ru', () => {
    assert.equal(step(true), 'Слой: вкл.');
    assert.equal(step(false), 'Слой: выкл.');
  });
});

function cardAfter(name, result, args = {}) {
  let state = reduceVoiceCard(initialVoiceCardState(), {
    type: 'action-call',
    id: 'c1',
    name,
    arguments: args,
  });
  state = reduceVoiceCard(state, {
    type: 'action-result',
    id: 'c1',
    name,
    result: attachVoiceResult(name, result, args),
  });
  return voiceCardView(state);
}

const NO_PLACE = {
  ok: false,
  action: 'fly_to_location',
  stage: 'location',
  error: 'Could not arrive at ' + 'Research Campus East '.repeat(6).trim(),
};

test('an error line shows whole, in every language', () => {
  for (const [locale, expected] of [
    ['en', NO_PLACE.error],
    ['ru', 'Не удалось долететь: ' + 'Research Campus East '.repeat(6).trim()],
    ['es', 'No se pudo llegar a ' + 'Research Campus East '.repeat(6).trim()],
  ]) {
    const view = inLocale(locale, () => cardAfter('fly_to_location', NO_PLACE));
    assert.deepEqual(view.result.lines, [expected], locale);
    assert.ok(view.result.lines[0].length > 80, 'the error is not truncated');
  }
});

test('a successful line keeps its 80-character cap', () => {
  const long = 'x'.repeat(120);
  const view = voiceCardView({
    ...initialVoiceCardState(),
    result: { display: { title: 'T', lines: [long] } },
  });
  assert.equal(view.result.lines[0].length, 80);
});

test('a translated analyst headline fits the card title whole', () => {
  const title =
    'Al menos 12 instalaciones militares en un radio de 40 km de Los Angeles';
  const card = () =>
    voiceCardView({
      ...initialVoiceCardState(),
      result: { display: { title, lines: [] } },
    }).result.title;
  assert.equal(inLocale('es', card), title);
  // English keeps its 64-character title, equal to the spoken headline.
  assert.equal(card().length, 64);
});

test('the snapshot time reads as a UTC clock, dated when not today', () => {
  const iso = '2026-10-15T14:32:05.000Z';
  const sameDay = Date.parse('2026-10-15T23:00:00Z');
  const nextDay = Date.parse('2026-10-16T00:10:00Z');
  assert.equal(shownSnapshotTime(iso, sameDay), iso, 'English keeps ISO');
  inLocale('ru', () => {
    assert.equal(shownSnapshotTime(iso, sameDay), '14:32:05 UTC');
    assert.equal(shownSnapshotTime(iso, nextDay), '15.10.2026, 14:32:05 UTC');
  });
  inLocale('es', () => {
    assert.equal(shownSnapshotTime(iso, sameDay), '14:32:05 UTC');
    assert.equal(shownSnapshotTime(iso, nextDay), '15/10/2026, 14:32:05 UTC');
    assert.equal(shownSnapshotTime('not a time'), 'not a time');
  });
});

test('plan steps and errors name a preset place in the UI language', () => {
  const failed = {
    ok: false,
    action: 'fly_to_location',
    error: 'Could not arrive at Tokyo',
    query: 'Tokyo',
  };
  assert.equal(
    planStepLabel('fly_to_location', { query: 'Tokyo' }),
    'Fly to Tokyo',
  );
  inLocale('es', () => {
    assert.match(planStepLabel('fly_to_location', { query: 'Tokyo' }), /Tokio/);
    assert.match(
      planStepLabel('fly_to_location', { locationId: 'tokyo' }),
      /Tokio/,
    );
    const view = cardAfter('fly_to_location', failed);
    assert.match(view.result.lines[0], /Tokio/);
  });
  inLocale('ru', () => {
    assert.match(planStepLabel('fly_to_location', { query: 'Tokyo' }), /Токио/);
  });
  assert.equal(
    failed.error,
    'Could not arrive at Tokyo',
    'the result stays English',
  );
});

test('the analyst scope names Los Angeles in the UI language', () => {
  const result = {
    ok: true,
    count: 12,
    complete: false,
    scopeLabel: 'within 40 km of Los Angeles',
    display: { scope: 'within 40 km of Los Angeles' },
    coverage: { layersQueried: [{ layerKey: 'military-installations' }] },
    items: [],
  };
  const title = inLocale(
    'es',
    () => presentResult('analyst_query', result).display.title,
  );
  assert.match(title, /Los Ángeles$/, 'the headline is not cut at 64');
  assert.equal(result.scopeLabel, 'within 40 km of Los Angeles');
});

// A preset city id from the tool schema (sf, nyc, dc) reads as its city name.
test('a preset city id names the city in plan steps and narration', () => {
  const step = (id, action = 'fly_to_location') =>
    planStepLabel(action, { locationId: id });
  assert.equal(step('sf'), 'Fly to San Francisco');
  assert.equal(
    narrationLabel('fly_to_location', { locationId: 'dc' }),
    'Washington DC',
  );
  assert.equal(
    planStepLabel('fly_to_location', { query: 'Ulaanbaatar' }),
    'Fly to Ulaanbaatar',
    'other places are shown as given',
  );
  inLocale('es', () => {
    assert.equal(step('tokyo'), 'Volar a Tokio');
    assert.equal(step('nyc'), 'Volar a Nueva York');
    for (const id of ['sf', 'nyc', 'dc'])
      assert.doesNotMatch(step(id), /\b(Sf|Nyc|Dc)$/, id);
  });
  inLocale('ru', () => {
    assert.match(step('dc'), /Вашингтон/);
  });
});

test('every locationId the voice tools accept is a preset city', () => {
  const ids = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.locationId?.enum))
      node.locationId.enum.forEach((id) => ids.add(id));
    Object.values(node).forEach(visit);
  };
  visit(GEV_ACTION_SCHEMAS);
  assert.ok(ids.size > 0, 'found the locationId enums');
  for (const id of ids) assert.ok(Object.hasOwn(CITY_POIS, id), id);
});

test('area, imagery and OSM card lines are shown in the UI language', () => {
  const area = {
    ok: true,
    name: 'Ferry Building',
    approximate: true,
    display: {
      basis: '250 m around the landmark',
      parts: '3 parts',
      drawnParts: '2 of 3 parts drawn',
      source: 'approximate outline',
    },
    notDrawn: 'the map was cleared while looking it up',
  };
  const areaLines = inLocale(
    'de',
    () => presentResult('resolve_area', area).display.lines,
  );
  assert.ok(areaLines.includes('250 m um den Ort'), areaLines.join(' | '));
  assert.ok(areaLines.includes('3 Teile'));
  assert.ok(areaLines.includes('2 von 3 Teilen gezeichnet'));
  assert.ok(
    areaLines.some((line) =>
      line.includes('die Zeichenfläche wurde während der Suche geleert'),
    ),
  );
  const osm = {
    ok: true,
    kind: 'hospitals',
    kindSingular: 'hospital',
    count: 1,
    complete: false,
    area: 'Kathmandu',
    display: {
      source: 'OpenStreetMap',
      merged: '2 duplicate mappings merged',
      caveat: 'listed the first 500; there are more',
    },
  };
  const osmCard = inLocale('de', () => presentResult('osm_query', osm).display);
  assert.match(osmCard.title, /\bhospital\b/);
  assert.doesNotMatch(
    osmCard.title,
    /hospitals/,
    'one place takes the singular',
  );
  assert.equal(
    presentResult('osm_query', { ...osm, complete: true }).display.title,
    '1 hospital',
  );
  assert.ok(osmCard.lines.includes('2 Duplikate zusammengeführt'));
  assert.deepEqual(osmCard.notes, [
    'die ersten 500 aufgelistet',
    'es gibt weitere',
  ]);
  const imagery = {
    ok: true,
    total: 4,
    count: 0,
    display: { window: 'the catalog covers the last 30 days' },
  };
  const imageryLines = inLocale(
    'de',
    () => presentResult('find_imagery', imagery).display.lines,
  );
  assert.ok(
    imageryLines.includes('Der Katalog umfasst die letzten 30 Tage'),
    imageryLines.join(' | '),
  );
});

test('same-named clarification choices show their region code', () => {
  const asked = {
    ok: false,
    needsClarification: true,
    code: 'AMBIGUOUS_AREA',
    candidates: [
      {
        candidateId: 'ne:state:united-states-of-america-washington-wa',
        name: 'Washington',
        level: 'admin1',
        region: 'WA',
        country: 'United States of America',
      },
      {
        candidateId: 'ne:state:united-states-of-america-washington-dc',
        name: 'Washington',
        level: 'admin1',
        region: 'DC',
        country: 'United States of America',
      },
    ],
  };
  const lines = presentResult('resolve_area', asked, { query: 'Washington' })
    .display.lines;
  assert.match(lines[0], /\bWA\b/);
  assert.match(lines[1], /\bDC\b/);
  assert.notEqual(lines[0], lines[1]);
});

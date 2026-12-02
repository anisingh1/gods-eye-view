// Layer status texts arrive as English data and show in the UI language by
// their shape; English shows exactly as it came.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale, t } from '../i18n/index.js';
import { inLocale } from '../testSupport/inLocale.mjs';
import {
  translateFeedError,
  translateStatusLine,
  translateStatusMessage,
} from './statusText.js';

const STATUS_LINES = [
  'TTC 0 (95s old)',
  'TTC 0 · GO Transit 4 (95s old)',
  'Loading TTC, MiWay',
];

test('en: status lines and errors show as they came', () => {
  setLocale('en');
  for (const text of [
    ...STATUS_LINES,
    'Provider HTTP 503',
    'GNSS feed unavailable (HTTP 503)',
    'Upstream response too large',
  ]) {
    assert.equal(translateFeedError(text), text);
    assert.equal(translateStatusLine(text), text);
  }
});

for (const locale of ['es', 'ru']) {
  test(`${locale}: a lone provider problem translates like a joined one`, () => {
    inLocale(locale, () => {
      const lone = translateFeedError('Provider network error');
      assert.doesNotMatch(lone, /network error/, lone);
      assert.equal(
        translateFeedError('Provider network error · Loading TTC').split(
          ' · ',
        )[0],
        lone,
      );
    });
  });

  test(`${locale}: a quiet transit feed keeps its name and numbers`, () => {
    inLocale(locale, () => {
      const shown = translateStatusLine('TTC 0 · GO Transit 4 (95s old)');
      assert.doesNotMatch(shown, /\bold\b/, shown);
      assert.ok(shown.startsWith('TTC 0 · GO Transit 4 '), shown);
      assert.ok(shown.includes('95'), shown);
    });
  });

  test(`${locale}: a known error shows its catalog entry`, () => {
    inLocale(locale, () => {
      const text = 'Upstream response too large';
      assert.notEqual(t(text), text, 'the catalog has the entry');
      assert.equal(translateFeedError(text), t(text));
    });
  });
}

// A layer's coverage note when no feed covers the view: one sentence with a
// " · " in it (transit/queries.js).
const COVERAGE_NOTES = [
  'Fly below 2,850 km to a covered region',
  'No feed here yet · 16 regions available',
];

test('en: coverage notes show as they came', () => {
  setLocale('en');
  for (const text of COVERAGE_NOTES)
    assert.equal(translateStatusMessage(text), text);
  assert.equal(
    translateStatusMessage('No feed here yet · 1 regions available'),
    'No feed here yet · 1 region available',
  );
});

for (const locale of ['es', 'ru', 'ja']) {
  test(`${locale}: a coverage note translates whole, numbers kept`, () => {
    inLocale(locale, () => {
      for (const text of COVERAGE_NOTES) {
        const shown = translateStatusMessage(text);
        assert.doesNotMatch(
          shown,
          /\b(Fly|below|covered|feed|available)\b/,
          shown,
        );
        const number = /[\d,]+(?= km| regions)/.exec(text)[0];
        assert.ok(
          shown.replace(/[^\d]/g, '').includes(number.replace(/,/g, '')),
          shown,
        );
      }
    });
  });

  test(`${locale}: a status message without a coverage note keeps its other forms`, () => {
    inLocale(locale, () => {
      assert.equal(
        translateStatusMessage('Upstream response too large'),
        t('Upstream response too large'),
      );
      assert.equal(
        translateStatusMessage('Loading TTC · GO Transit 4 (95s old)'),
        translateStatusLine('Loading TTC · GO Transit 4 (95s old)'),
      );
    });
  });
}

// Retained source errors reach the layer row in the UI language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LayerPanel } from './layerPanel.js';
import { setLocale } from '../i18n/index.js';

const panel = LayerPanel.prototype;

function sourceRow(error) {
  return panel._buildMetaText({
    id: 'radio',
    enabled: true,
    stats: {
      count: 0,
      stale: true,
      error,
      status: 429,
      retryInSec: 45,
      source: 'Radio Browser',
      lastUpdate: Date.now(),
    },
  });
}

const cases = [
  ['generic 429', 'Radio Browser HTTP 429'],
  ['HTTP 503', 'Radio Browser HTTP 503'],
  ['network error', 'Radio Browser network error'],
  ['retained feed failure', 'GNSS feed unavailable (HTTP 503)'],
  ['payload failure', 'Upstream response too large'],
];

test('en: feed failure texts stay English', () => {
  setLocale('en');
  for (const [, message] of cases)
    assert.equal(
      sourceRow(message),
      `STALE · Radio Browser · ${message} · retry 45s`,
    );
});

for (const locale of ['es', 'ru']) {
  test(`${locale}: feed failure texts are translated in the layer row`, () => {
    setLocale(locale);
    try {
      for (const [name, message] of cases) {
        const row = sourceRow(message);
        assert.ok(
          !row.includes(message),
          `${locale} ${name}: row still contains English detail: ${row}`,
        );
      }
      assert.match(sourceRow('Radio Browser HTTP 503'), /\b503\b/);
    } finally {
      setLocale('en');
    }
  });
}

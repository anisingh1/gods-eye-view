// The DATA LAYERS row shows the English status texts that GNSS, Transit,
// and Air quality produce in the UI language.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale } from '../i18n/index.js';
import { LayerPanel } from './layerPanel.js';

const row = (id, stats) =>
  LayerPanel.prototype._buildMetaText({ id, enabled: true, stats });
const now = Date.now();

// [layer id, stats, English fragment that must not reach the row]
const cases = [
  [
    'gnss-integrity',
    {
      count: 0,
      error: 'GNSS feed rate limited (HTTP 429)',
      source: 'GNSS',
      lastUpdate: now,
    },
    'rate limited',
  ],
  [
    'gnss-integrity',
    {
      count: 0,
      error: 'GNSS feed unavailable (HTTP 503)',
      source: 'GNSS',
      lastUpdate: now,
    },
    'feed unavailable',
  ],
  [
    'transit',
    {
      count: 0,
      error: 'GO Transit feed unavailable',
      source: 'GTFS-RT',
      lastUpdate: now,
    },
    'feed unavailable',
  ],
  [
    'transit',
    {
      count: 0,
      loading: true,
      loadingLabel: 'Loading GO Transit, Metro Transit',
      source: 'GTFS-RT',
    },
    'Loading',
  ],
  [
    'air-quality',
    {
      count: 0,
      error:
        'CAMS: forecast retrieval failed; check the server connection and dataset access',
      source: 'CAMS',
      lastUpdate: now,
    },
    'forecast retrieval failed',
  ],
];

for (const locale of ['es', 'ru']) {
  test(`${locale}: layer status texts are translated in the row`, () => {
    setLocale(locale);
    try {
      const english = cases
        .map(([id, stats, marker]) => [id, row(id, stats), marker])
        .filter(([, text, marker]) => text.includes(marker))
        .map(([id, text]) => `${id}: ${text}`);
      assert.deepEqual(english, []);
    } finally {
      setLocale('en');
    }
  });
}

test('a source a layer marks as data is shown untranslated in the row', () => {
  setLocale('ru');
  try {
    const row = (stats) =>
      LayerPanel.prototype._buildMetaText({
        id: 'weather-lightning',
        enabled: true,
        stats: { count: 1, lastUpdate: Date.now(), ...stats },
      });
    assert.match(row({ source: 'LIVE' }), /ОНЛАЙН/);
    const verbatim = row({ source: 'LIVE', sourceVerbatim: true });
    assert.match(verbatim, /LIVE/);
    assert.doesNotMatch(verbatim, /ОНЛАЙН/);
  } finally {
    setLocale('en');
  }
});

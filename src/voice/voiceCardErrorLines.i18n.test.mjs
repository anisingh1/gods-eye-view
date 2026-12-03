// A failed tool step: the card shows the tool error in the UI language; the
// result keeps gevActions' English for the model.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale } from '../i18n/index.js';
import { attachVoiceResult, spokenLabel } from './speech.js';
import {
  initialVoiceCardState,
  reduceVoiceCard,
  voiceCardView,
} from './voiceCardPresentation.js';

// Retained tool errors stay English in the result and translate on the card.
const CASES = [
  {
    name: 'set_layer_visibility',
    args: { layerId: 'transit', enabled: true },
    result: {
      ok: false,
      action: 'set_layer_visibility',
      layerId: 'transit',
      error: 'Could not enable the requested layer',
    },
  },
  {
    name: 'fly_to_location',
    args: { query: 'Madrid' },
    result: {
      ok: false,
      action: 'fly_to_location',
      error: 'Could not arrive at Madrid',
      query: 'Madrid',
    },
  },
  {
    name: 'show_street_level',
    args: { provider: 'google' },
    result: {
      ok: false,
      action: 'show_street_level',
      error: 'Street Level is unavailable',
    },
  },
];

function cardFor(locale, { name, args, result }) {
  setLocale(locale);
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

for (const locale of ['es', 'ru']) {
  for (const c of CASES) {
    test(`${locale}: ${c.name} failure shows the card lines in the UI language`, () => {
      const view = cardFor(locale, c);
      try {
        assert.ok(view.result.visible, 'card shows a result');
        assert.notEqual(view.result.title, '', 'card has a title');
        // Title and step status are translated.
        assert.notEqual(
          view.steps[0].statusText,
          'failed',
          'step status translated',
        );
        // The error line is translated, not the raw English.
        for (const line of view.result.lines) {
          assert.ok(
            !/\b(Could not|is unavailable)\b/.test(line),
            `English tool error shown under ${locale} title "${view.result.title}" / step "${view.steps[0].label}: ${view.steps[0].statusText}": "${line}"`,
          );
        }
        assert.ok(
          view.result.lines.length > 0,
          'the translated error is shown',
        );
      } finally {
        setLocale('en');
      }
    });
  }
}

test('en: the card shows the tool error as the model got it', () => {
  for (const c of CASES) {
    const view = cardFor('en', c);
    // Whole, not cut at 80 characters: the card wraps an error line.
    assert.deepEqual(view.result.lines, [
      spokenLabel(c.result.error, Infinity),
    ]);
  }
});

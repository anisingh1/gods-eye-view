// The voice card names a preset city in the interface language in the
// fly-to headline; what the model
// says stays English.
import assert from 'node:assert/strict';
import test from 'node:test';
import { inLocale } from '../testSupport/inLocale.mjs';
import { SPEECH_BUILDERS } from './speech.js';

const FLY = { ok: true, arrived: true, label: 'Tokyo' };
test('the fly-to headline shows the city in the interface language', () => {
  assert.equal(SPEECH_BUILDERS.fly_to_location(FLY).display.title, 'Tokyo');
  const ru = inLocale('ru', () => SPEECH_BUILDERS.fly_to_location(FLY));
  assert.equal(ru.display.title, 'Токио');
  assert.match(ru.say, /Tokyo/);
  const es = inLocale('es', () => SPEECH_BUILDERS.fly_to_location(FLY));
  assert.equal(es.display.title, 'Tokio');
});

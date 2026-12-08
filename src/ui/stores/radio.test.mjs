import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia } from 'pinia';
import { useRadioStore } from './radio.js';
import { memoryStorage } from '../../testSupport/memoryStorage.mjs';

const station = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Favorite station',
};

test('radio favorites survive a new store and can be removed without persisting stream URLs', () => {
  const previous = globalThis.localStorage;
  const storage = memoryStorage();
  globalThis.localStorage = storage;
  try {
    const first = useRadioStore(createPinia());
    first.toggleFavorite({
      ...station,
      streamUrl: 'https://radio.example.com/live.mp3',
    });
    const restored = useRadioStore(createPinia());
    assert.deepEqual(restored.favorites, [station]);
    assert.equal(
      [...storage.values.values()].some((value) => value.includes('https://')),
      false,
    );
    restored.toggleFavorite(station);
    assert.deepEqual(useRadioStore(createPinia()).favorites, []);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('unavailable storage keeps favorites for the session and reports that saving failed', (t) => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: () => null,
    setItem() {
      throw new Error('Storage denied');
    },
  };
  t.mock.method(console, 'warn', () => {});
  try {
    const store = useRadioStore(createPinia());
    store.toggleFavorite(station);
    assert.deepEqual(store.favorites, [station]);
    assert.match(store.favoritesError, /session only/);
    assert.equal(console.warn.mock.callCount(), 1);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('malformed saved favorites are rejected with a visible error', (t) => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage({
    'godsEyeView.radio.favorites': JSON.stringify([
      { id: '../invalid', name: 'Bad station' },
    ]),
  });
  t.mock.method(console, 'warn', () => {});
  try {
    const store = useRadioStore(createPinia());
    assert.deepEqual(store.favorites, []);
    assert.match(store.favoritesError, /could not be read/);
    assert.equal(console.warn.mock.callCount(), 1);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

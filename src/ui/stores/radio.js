import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';
import { createOwners } from './owners.js';
import { browserStorage } from '../../browserStorage.js';
import { RADIO_UUID_RE } from '../../sources/radioBrowser.js';
import { msg } from '../../i18n/index.js';

const FAVORITES_KEY = 'godsEyeView.radio.favorites';

export const useRadioStore = defineStore('gev-radio', () => {
  /** The presented panel; null until the controls first render. */
  const view = shallowRef(null);
  const catalog = shallowRef([]);
  const favorites = shallowRef([]);
  const favoritesOpen = shallowRef(false);
  const favoritesError = shallowRef('');
  try {
    const saved = browserStorage()?.getItem(FAVORITES_KEY);
    if (saved) {
      const entries = JSON.parse(saved);
      if (
        !Array.isArray(entries) ||
        entries.some(
          (entry) =>
            !entry ||
            !RADIO_UUID_RE.test(entry.id) ||
            typeof entry.name !== 'string' ||
            !entry.name.trim() ||
            entry.name.length > 140,
        )
      )
        throw new TypeError('Invalid saved radio favorites');
      favorites.value = [
        ...new Map(entries.map(({ id, name }) => [id, { id, name }])).values(),
      ];
    }
  } catch (error) {
    console.warn('[Radio] Could not read favorites:', error);
    favoritesError.value = msg('Saved radio favorites could not be read.');
  }

  function publishCatalog(stations) {
    if (catalog.value !== stations) catalog.value = markRaw(stations);
  }

  function toggleFavorite(station) {
    if (!station || !RADIO_UUID_RE.test(station.id) || !station.name) {
      console.warn('[Radio] Cannot favorite an invalid station');
      favoritesError.value = msg(
        'This radio station could not be added to favorites.',
      );
      return;
    }
    favorites.value = favorites.value.some(({ id }) => id === station.id)
      ? favorites.value.filter(({ id }) => id !== station.id)
      : [...favorites.value, { id: station.id, name: station.name }];
    try {
      const storage = browserStorage();
      if (!storage) throw new Error('Local storage is unavailable');
      storage.setItem(FAVORITES_KEY, JSON.stringify(favorites.value));
      favoritesError.value = '';
    } catch (error) {
      console.warn('[Radio] Could not save favorites:', error);
      favoritesError.value = msg(
        'Favorites could not be saved. Changes will last for this session only.',
      );
    }
  }

  /** @param {object} next A fresh presentation; every publish re-renders. */
  function publish(next) {
    view.value = markRaw(next);
  }

  /** The directory tuner; null until the controls first present it. */
  const tuner = shallowRef(null);
  const sdr = shallowRef(null);
  function publishSdr(next) {
    sdr.value = next ? markRaw(next) : null;
  }

  /** @param {object} next A fresh presentation of the tuner. */
  function publishTuner(next) {
    tuner.value = markRaw(next);
  }

  // LocalSdrControls answers the RTL-SDR card's controls.
  const { connect, detach, act } = createOwners();

  return {
    view,
    catalog,
    publishCatalog,
    favorites,
    favoritesOpen,
    favoritesError,
    toggleFavorite,
    publish,
    tuner,
    sdr,
    publishSdr,
    publishTuner,
    connect,
    detach,
    act,
  };
});

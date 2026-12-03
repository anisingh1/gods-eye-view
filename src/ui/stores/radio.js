import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';
import { createOwners } from './owners.js';

export const useRadioStore = defineStore('gev-radio', () => {
  /** The presented panel; null until the controls first render. */
  const view = shallowRef(null);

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

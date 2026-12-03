import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';

/**
 * ContextControls publishes nearby-site search state here while keeping its
 * listeners and transactions.
 */
export const useContextStore = defineStore('gev-context', () => {
  /** The presented search state; null until the controls first render. */
  const view = shallowRef(null);

  /** @param {object} next A fresh presentation; every publish re-renders. */
  function publish(next) {
    view.value = markRaw(next);
  }

  return {
    view,
    publish,
  };
});

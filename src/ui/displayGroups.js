/** Source status notes for the map picker. */
import { applicationPinia } from './vueRuntime.js';
import { useDisplayStore } from './stores/display.js';

/**
 * Publish a source status row in the map picker; null removes it.
 * @param {string} id
 * @param {?object} row
 */
export function publishMapLayer(id, row) {
  useDisplayStore(applicationPinia()).publishMapLayer(id, row);
}

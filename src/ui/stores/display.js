import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';
import { presented } from './presented.js';
import { createOwners } from './owners.js';

/**
 * Map presentation, phone shell and Utilities controls. Draw and file import
 * own their actions; map sources publish choices for the top-right picker.
 */
export const useDisplayStore = defineStore('gev-display', () => {
  /**
   * The Day & Night lighting switch; null where the renderer has no sky.
   */
  const [sky, publishSky] = presented();
  const [nightLights, publishNightLights] = presented();

  /** The Draw controls; null until the draw tool first renders. */
  const draw = shallowRef(null);

  /** @param {object} next A fresh presentation of the Draw controls. */
  function publishDraw(next) {
    draw.value = markRaw(next);
  }

  /** The imported files and hint; null until the file import renders. */
  const geoImport = shallowRef(null);

  /** @param {object} next A fresh presentation of the imported files. */
  function publishGeoImport(next) {
    geoImport.value = markRaw(next);
  }

  /** The map source chips and status; null until the controls first render. */
  const [mapSource, publishMapSource] = presented();

  /** Source status notes shown in the map picker. */
  const mapLayers = shallowRef([]);

  /** @param {string} id @param {?object} row The row, or null to remove it. */
  function publishMapLayer(id, row) {
    const next = mapLayers.value.slice();
    const at = next.findIndex((entry) => entry.id === id);
    if (!row) {
      if (at >= 0) next.splice(at, 1);
    } else if (at >= 0) next[at] = markRaw({ ...row, id });
    else next.push(markRaw({ ...row, id }));
    mapLayers.value = next;
  }

  /** The map source controls whose `select(id)` a chip calls; null to disconnect. */
  const [mapSourceControls, connectMapSource] = presented();
  const [mapDrawings, publishMapDrawings] = presented();

  // The draw tool and file import own their controls independently.
  const { connect, detach, act } = createOwners();

  /** The phone shell's tab bar; null until the shell first presents it. */
  const [phoneShell, publishPhoneShell] = presented();

  return {
    sky,
    publishSky,
    nightLights,
    publishNightLights,
    draw,
    publishDraw,
    geoImport,
    publishGeoImport,
    phoneShell,
    publishPhoneShell,
    mapSource,
    publishMapSource,
    mapSourceControls,
    connectMapSource,
    mapDrawings,
    publishMapDrawings,
    mapLayers,
    publishMapLayer,
    connect,
    detach,
    act,
  };
});

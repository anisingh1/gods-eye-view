import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';
import { presented } from './presented.js';
import { createOwners } from './owners.js';

/**
 * The Display panel as its view renders it. VisualSettings presents its
 * groups (`_presentDisplay()`), the
 * draw tool its controls and the file import its list, and each publishes
 * here. The controls' changes reach their owners (DisplayBindings, the draw
 * tool and the file import) through act(). The map source controls publish
 * their chip row alongside them.
 */
export const useDisplayStore = defineStore('gev-display', () => {
  /** The presented panel; null until VisualSettings first renders. */
  const view = shallowRef(null);

  /** @param {object} next A fresh presentation; every publish re-renders. */
  function publish(next) {
    view.value = markRaw(next);
  }

  /**
   * The groups added under Effects, in the order first
   * published: each `{id, rows}`. A row is a `toggle` (`{kind, id, label,
   * icon?, title?, checked, onChange(checked)}`), a `slider` (`{kind, id,
   * label, min, max, value, onChange(value)}`, its value shown in percent)
   * or a `note` (`{kind, id, text}`).
   */
  const groups = shallowRef([]);

  /**
   * Show the group `id` as `group` describes it, in place where it is shown
   * already; null takes it away.
   * @param {string} id
   * @param {?{rows: object[]}} group
   */
  function publishGroup(id, group) {
    const at = groups.value.findIndex((g) => g.id === id);
    const next = [...groups.value];
    if (!group) {
      if (at < 0) return;
      next.splice(at, 1);
    } else {
      const shown = markRaw({ id, rows: [...(group.rows ?? [])] });
      if (at < 0) next.push(shown);
      else next[at] = shown;
    }
    groups.value = next;
  }

  /**
   * The Day & Night lighting switch; null where the renderer has no sky.
   */
  const [sky, publishSky] = presented();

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

  /** Rows added under Map Source, in the order first shown. */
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

  // The draw tool and file import own their controls independently.
  const { connect, detach, act } = createOwners();

  /** The phone shell's tab bar; null until the shell first presents it. */
  const [phoneShell, publishPhoneShell] = presented();

  return {
    view,
    publish,
    groups,
    publishGroup,
    sky,
    publishSky,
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
    mapLayers,
    publishMapLayer,
    connect,
    detach,
    act,
  };
});

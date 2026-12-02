import {
  SIZE_BY_TYPE,
  FLOW_BUCKET_COLORS,
  JAM_DOT_FAR_SCALE,
  SIM_DOT_COLOR,
} from './policy.js';

export function createStyle({ state: layerState }) {
  /** The colour of a dot in `bucket` (null: simulated white). */
  function dotColor(bucket) {
    return bucket ? FLOW_BUCKET_COLORS[bucket] : SIM_DOT_COLOR;
  }

  /** Paint a dot's point in its bucket's colour, as a late flow update does. */
  function paintDot(dot, bucket) {
    dot.point.color = dotColor(bucket);
  }

  /** Show or hide a dot's point. */
  function showDot(dot, show) {
    dot.point.show = show;
  }

  /** Keep a prominent jam dot larger at range. */
  function emphasizeJamDot(dot) {
    dot.point.scaleByDistance = Object.freeze({
      near: 100,
      nearValue: 1.5,
      far: layerState._fadeScaleFar,
      farValue: JAM_DOT_FAR_SCALE,
    });
  }

  /**
   * Base pixel size for a dot.
   * @param {string} roadType - OSM highway class.
   * @returns {number} Base pixel size before the jam delta.
   */

  function baseDotSize(roadType) {
    return SIZE_BY_TYPE[roadType] || 4;
  }

  /** @returns {boolean} Density/queue/creep prototype active. */

  function jamDensityOn() {
    return layerState._jamViz === 'density' || layerState._jamViz === 'both';
  }

  /** @returns {boolean} Road lines drawn: the `lines` toggle or the heat-line prototype. */

  function heatlineOn() {
    return (
      layerState._showLines ||
      layerState._jamViz === 'heatline' ||
      layerState._jamViz === 'both'
    );
  }
  return {
    dotColor,
    paintDot,
    showDot,
    emphasizeJamDot,
    baseDotSize,
    jamDensityOn,
    heatlineOn,
  };
}

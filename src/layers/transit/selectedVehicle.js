import { toCartographicRadians } from '../../geo/ellipsoid.js';
import {
  getRegisteredTransitFeed,
  transitRouteLabel,
} from '../../data/transitFeeds.js';
import {
  fillFeedView,
  fillMotionView,
  finiteOrNull,
  reuseSnapshot,
} from '../../data/transitSnapshot.js';

/**
 * Read access to the selected vehicle.
 *
 * `getSelectedVehicle()` describes the selected vehicle as a frozen
 * snapshot, read again on each call:
 * where it is drawn, how fast it moves and how that is known. A call while
 * nothing in it changed returns the snapshot it returned before, and a part
 * that did not change (its feed, its stop) is the same object in the next
 * one, so a view can read it on every frame. Transit has no route shapes or
 * stops, so a snapshot names only the vehicle's last reported stop.
 * `focusVehicle(key)` selects a vehicle, as a click does. A snapshot's
 * `selectedAtMs` is when the user last selected the selected vehicle (a
 * click, or `focusVehicle`), even again. It is null for any other vehicle,
 * after a deselection, and for an internal selection.
 *
 * @param {object} context The layer's state, parts and services.
 * @returns {{methods: object}}
 */
export function createSelectedVehicle({ state, parts, services }) {
  const liftM = services.ground.GROUND_FLOOR_LIFT_M;
  /** Each vehicle's last snapshot, returned again while nothing changed. */
  const views = new WeakMap();
  /** The drafts vehicleView fills on every read (reuseSnapshot). */
  const draft = {
    view: {},
    feed: {},
    position: {},
    motion: {},
    stop: {},
    provenance: {},
  };

  /** The feed in use, else the registry's entry for it. */
  function feedEntry(feedId) {
    return state._activeFeeds.get(feedId) || getRegisteredTransitFeed(feedId);
  }

  function feedOf(feed, previous) {
    if (!feed) return null;
    return reuseSnapshot(previous, fillFeedView(draft.feed, feed));
  }

  /**
   * The floor under the vehicle where playback draws it, without the shared
   * lift: the drawn marker's height while the frame pass places it in view,
   * which near the ground follows the terrain between reports;
   * else its segment's two reports' floors at the playback fraction. Null
   * while either of those two floors is unknown, as on cold terrain, so a
   * view waits for the surface. Not `entry.heightM`, the floor at the newest
   * report, which playback has not reached yet.
   */
  function drawnFloorOf(entry) {
    const segment = entry.segment;
    if (!segment || entry.heightPending) return null;
    const from = segment.from?.h;
    const to = segment.to?.h;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    const placed =
      entry.surfaceReady === true &&
      entry.hasRendered &&
      entry.marker?.position &&
      state._visible.has(entry);
    if (placed) {
      const drawn = toCartographicRadians(entry.marker.position);
      if (drawn) return drawn.height - liftM;
    }
    const f = Number.isFinite(segment.fraction)
      ? Math.max(0, Math.min(1, segment.fraction))
      : 1;
    return from + (to - from) * f - liftM;
  }

  /** The vehicle as a frozen snapshot (see the module comment), or null. */
  function vehicleView(entry) {
    if (!entry?.record) return null;
    const previous = views.get(entry);
    const record = entry.record;
    const sample = entry.sample ?? null;
    const feed = feedEntry(entry.feedId);
    const status = state._feedStatus.get(entry.feedId);

    const position = draft.position;
    position.latitude = finiteOrNull(sample?.lat) ?? record.lat;
    position.longitude = finiteOrNull(sample?.lon) ?? record.lon;
    position.groundHeightM = drawnFloorOf(entry);
    position.atMs = finiteOrNull(sample?.displayT);

    const motion = fillMotionView(draft.motion, entry, status);
    motion.reportedBearingDeg = finiteOrNull(record.bearing);
    motion.segmentCourseDeg = finiteOrNull(sample?.segmentCourseDeg);

    const stop = draft.stop;
    stop.stopId = record.stopId || null;
    stop.status = record.status || null;

    const provenance = draft.provenance;
    provenance.positionSource = 'gps';
    provenance.timestampSource = record.timestampSource ?? null;

    const view = draft.view;
    view.key = entry.key;
    view.feedId = entry.feedId;
    view.selectedAtMs =
      state._selectedKey === entry.key ? state._selectedAtMs : null;
    view.id = String(record.id ?? '');
    view.routeId = record.routeId || null;
    view.routeLabel =
      (feed && record.routeId
        ? transitRouteLabel(feed, record.routeId)
        : null) || null;
    view.tripId = record.tripId || null;
    view.directionId = record.directionId ?? null;
    view.label = record.label || null;
    view.mode = entry.mode ?? null;
    view.modeInferred = entry.modeInferred === true;
    view.feed = feedOf(feed, previous?.feed);
    view.position = reuseSnapshot(previous?.position, position);
    view.motion = reuseSnapshot(previous?.motion, motion);
    view.stop = reuseSnapshot(previous?.stop, stop);
    view.provenance = reuseSnapshot(previous?.provenance, provenance);
    const snapshot = reuseSnapshot(previous, view);
    views.set(entry, snapshot);
    return snapshot;
  }

  const methods = {
    /** The selected vehicle, or null. */
    getSelectedVehicle() {
      return vehicleView(state._vehicles.get(state._selectedKey));
    },
    /**
     * Select the vehicle `key`, as a click on it does.
     * @param {string} key
     * @returns {boolean} False for a vehicle the layer does not show.
     */
    focusVehicle(key) {
      if (!state._vehicles.get(key)?.marker) return false;
      parts.selection.selectVehicle(key, { byUser: true });
      return true;
    },
  };
  return { methods, vehicleView };
}

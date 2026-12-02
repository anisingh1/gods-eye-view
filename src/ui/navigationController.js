import { findCamera } from '../render/rendererOf.js';
import { stopFollowing } from '../data/followed.js';
import { cancelCameraArrival } from '../data/cameraArrival.js';
import { createStateChannel } from '../app/stateChannel.js';
import {
  beginDeferredNavigation,
  reassertNavigationHandoff,
  runExplicitNavigation,
} from '../navigationPolicy.js';

/** Camera authority generations and delayed search handoff. */
export class NavigationController {
  constructor({
    viewer,
    settleSearch = () => {},
    interruptCameraMotion,
    interruptGlobeRotation = () => {},
    stopOrbit,
    showToast,
    cancelOrientation = () => {},
  }) {
    Object.assign(this, {
      viewer,
      settleSearch,
      interruptCameraMotion,
      interruptGlobeRotation,
      stopOrbit,
      showToast,
      cancelOrientation,
    });
    this._navigationGeneration = 0;
    this._cameraHandoffs = createStateChannel(() => ({
      generation: this._navigationGeneration,
    }));
    this._activeLocationSearchGeneration = null;
    this._disposed = false;
  }
  _stampNavigation() {
    this.interruptGlobeRotation('navigation-intent');
    cancelCameraArrival(this.viewer);
    this.cancelOrientation();
    this._navigationGeneration++;
    this._cameraHandoffs.publish();
    if (this._activeLocationSearchGeneration !== null)
      this._settleLocationSearchUi(this._activeLocationSearchGeneration);
    return this._navigationGeneration;
  }
  _settleLocationSearchUi(generation) {
    if (this._activeLocationSearchGeneration !== generation) return;
    this._activeLocationSearchGeneration = null;
    this.settleSearch();
  }
  _releaseFollowCamera({ preserveCameraFlight = false } = {}) {
    stopFollowing(this.viewer);
    this.interruptCameraMotion('explicit-navigation');
    this.stopOrbit();
    const camera = findCamera(this.viewer);
    if (!preserveCameraFlight) camera?.cancelFlight();
    camera?.release();
  }
  _runExplicitNavigation(noun, navigate, releaseOptions) {
    return runExplicitNavigation({
      disposed: this._disposed,
      noun,
      showToast: this.showToast,
      stamp: () => this._stampNavigation(),
      release: () => this._releaseFollowCamera(releaseOptions),
      navigate,
    });
  }
  runOrientation(noun, navigate) {
    return runExplicitNavigation({
      disposed: this._disposed,
      noun,
      showToast: this.showToast,
      stamp: () => this._stampNavigation(),
      release: () => {
        this.interruptCameraMotion('camera-orientation');
        this.stopOrbit();
        findCamera(this.viewer)?.cancelFlight();
      },
      navigate,
    });
  }
  _beginDeferredNavigation(noun = 'location') {
    return beginDeferredNavigation({
      disposed: this._disposed,
      noun,
      showToast: this.showToast,
      stamp: () => this._stampNavigation(),
    });
  }
  _reassertNavigationHandoff(generation) {
    return reassertNavigationHandoff({
      generation,
      currentGeneration: this._navigationGeneration,
      disposed: this._disposed,
      showToast: this.showToast,
      release: () => this._releaseFollowCamera(),
    });
  }
  subscribeCameraHandoff(listener) {
    return this._cameraHandoffs.subscribe(listener, { emitCurrent: false });
  }
  stop() {
    if (this._disposed) return;
    cancelCameraArrival(this.viewer);
    this._disposed = true;
    this._navigationGeneration++;
    this._cameraHandoffs.publish();
    this._cameraHandoffs.destroy();
  }
  destroy() {
    this.stop();
  }
}

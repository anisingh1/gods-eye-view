import { useRadioStore } from './stores/radio.js';
import { applicationPinia } from './vueRuntime.js';
import { onLocaleChange, t } from '../i18n/index.js';

/** Own the FM receiver controls independently of the internet radio directory. */
export class LocalSdrControls {
  constructor({ receiver, store = useRadioStore(applicationPinia()) }) {
    this.receiver = receiver;
    this.store = store;
    this.destroyed = false;
    this.error = null;
    this.owner = store.connect(
      Object.fromEntries(
        [
          'toggleSdrConnection',
          'tuneSdrFm',
          'seekSdrFm',
          'cancelSdrSeek',
          'changeSdrDevice',
          'setSdrGain',
          'setSdrVolume',
        ].map((name) => [name, (...args) => this[name](...args)]),
      ),
    );
    this.unsubscribe = receiver.subscribe(() => this.render());
    this.offLocale = onLocaleChange(() => this.render());
    this.render();
  }

  render() {
    if (this.destroyed) return;
    const state = this.receiver.getState();
    this.store.publishSdr({
      ...state,
      message: this.error || state.message,
      error: Boolean(this.error || state.status === 'error'),
      busy: ['connecting', 'stopping'].includes(state.status),
      unsupported: !state.webUsbSupported,
    });
  }

  async run(action) {
    if (this.destroyed) return false;
    this.error = null;
    try {
      return await action();
    } catch (error) {
      if (!this.destroyed) {
        console.warn('[SDR] FM receiver action failed', error);
        this.error = String(error?.message || error);
        this.render();
      }
      return false;
    }
  }

  toggleSdrConnection() {
    return this.run(() =>
      this.receiver.getState().connected
        ? this.receiver.stop()
        : this.receiver.connect(),
    );
  }

  tuneSdrFm(mhz) {
    const value = Number(mhz);
    if (!Number.isFinite(value) || value < 87.5 || value > 108) {
      this.error = t('FM MHZ') + ': 87.5-108';
      this.render();
      return false;
    }
    this.receiver.cancelSeek();
    return this.run(() => this.receiver.tuneFm(Math.round(value * 1_000_000)));
  }

  seekSdrFm(direction) {
    return this.run(() => this.receiver.seekFm(direction));
  }

  cancelSdrSeek() {
    this.receiver.cancelSeek();
  }

  changeSdrDevice() {
    return this.run(() => this.receiver.changeDevice());
  }

  setSdrGain(value) {
    return this.run(() => this.receiver.setGain(value));
  }

  setSdrVolume(value) {
    return this.receiver.setVolume(Number(value) / 100);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribe();
    this.offLocale();
    this.store.detach(this.owner);
    this.store.publishSdr(null);
    this.receiver.cancelSeek();
    return this.receiver.destroy();
  }
}

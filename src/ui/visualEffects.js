/** Fixed application post-processing; no user-controlled shader stages. */
export class VisualEffects {
  constructor({ effects = null } = {}) {
    this.effects = effects;
    this.ready = false;
    this.destroyed = false;
  }

  initPostProcess() {
    if (this.ready || this.destroyed) return;
    this.ready = true;
    this.effects?.bloom({ enabled: false });
    this.effects?.sharpen({ enabled: true, amount: 0.8 });
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (!this.ready) return;
    this.effects?.bloom({ enabled: false });
    this.effects?.sharpen({ enabled: false });
  }
}

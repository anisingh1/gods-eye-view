/** Recording chrome and safe frames, with the fixed minimal HUD unchanged. */
export class RecordingControls {
  constructor({ syncShareState, publishSafeFrame = () => {} }) {
    this._syncShareState = syncShareState;
    this._publishSafeFrame = publishSafeFrame;
    this.destroyed = false;
    this._recordingMode = false;
    this.hud = null;
  }
  _initRecordingOverlay() {
    if (!this.destroyed) this._publishSafeFrame(null);
  }
  setRecordingMode(enabled, { hidePanels = true, safeFrame = '16:9' } = {}) {
    if (this.destroyed) return;
    this._recordingMode = Boolean(enabled);
    document.body.classList.toggle(
      'recording-mode',
      this._recordingMode && hidePanels,
    );
    this.hud?.setRecording(this._recordingMode);
    this._publishSafeFrame(
      this._recordingMode ? (safeFrame === '9:16' ? '9:16' : '16:9') : null,
    );
    this._syncShareState();
  }
  destroy() {
    if (this.destroyed) return;
    if (this._recordingMode) this.setRecordingMode(false);
    this.destroyed = true;
  }
}

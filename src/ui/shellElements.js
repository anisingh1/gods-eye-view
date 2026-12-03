/** Resolve the retained DOM nodes used to assemble application controls. */
export function readShellElements(document = globalThis.document) {
  return {
    _rightPanelStack: document.getElementById('right-context-rail'),
    _leftPanelStack: document.getElementById('left-panel-stack'),
    _ppToggles: document.getElementById('pp-toggles'),
    _streetLevelPanel: document.getElementById('street-level-panel'),
    _radioPanel: document.getElementById('radio-panel'),
    _radioEnableBtn: document.getElementById('radio-enable-btn'),
    _radioTunerSlider: document.getElementById('radio-tuner-slider'),
    _radioVolume: document.getElementById('radio-volume'),
    _installationsSearchBtn: document.getElementById(
      'installations-search-btn',
    ),
  };
}

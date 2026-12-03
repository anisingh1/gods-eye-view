import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackCreditLineHeight } from './creditLineHeight.js';

/** A ResizeObserver the test drives, with each line's height set by hand. */
function fakeResizing() {
  const observers = [];
  const window = document.defaultView;
  const original = window.ResizeObserver;
  window.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      observers.push(this);
    }
    observe(target) {
      this.targets.add(target);
    }
    disconnect() {
      this.targets.clear();
    }
  };
  return {
    resize(element, height) {
      element.getBoundingClientRect = () => ({ height });
      for (const observer of observers)
        if (observer.targets.has(element)) observer.callback([]);
    },
    restore() {
      window.ResizeObserver = original;
    },
  };
}

test("the credit line's height follows it as it wraps, for either renderer's line", () => {
  const resizing = fakeResizing();
  try {
    for (const markup of [
      '<div id="gev-credits"></div>',
      '<div id="cesium-credits"><div class="cesium-widget-credits"></div></div>',
    ]) {
      document.body.innerHTML = markup;
      const line = document.querySelector(
        '#gev-credits, #cesium-credits .cesium-widget-credits',
      );
      line.getBoundingClientRect = () => ({ height: 28 });
      const stop = trackCreditLineHeight(document);
      const root = document.documentElement.style;
      assert.equal(root.getPropertyValue('--credit-line-height'), '28px');
      resizing.resize(line, 66.4);
      assert.equal(root.getPropertyValue('--credit-line-height'), '67px');
      // Hidden, it holds no room.
      resizing.resize(line, 0);
      assert.equal(root.getPropertyValue('--credit-line-height'), '');
      resizing.resize(line, 28);
      stop();
      assert.equal(root.getPropertyValue('--credit-line-height'), '');
    }
  } finally {
    resizing.restore();
    document.body.replaceChildren();
  }
});

test('without a credit line nothing is followed', () => {
  const resizing = fakeResizing();
  try {
    document.body.replaceChildren();
    const stop = trackCreditLineHeight(document);
    assert.equal(
      document.documentElement.style.getPropertyValue('--credit-line-height'),
      '',
    );
    stop();
  } finally {
    resizing.restore();
  }
});

test('the command dock only rises for attribution that reaches its horizontal lane', () => {
  const resizing = fakeResizing();
  let stop;
  try {
    document.body.innerHTML =
      '<div id="gev-credits"></div><div id="command-dock"></div>';
    const viewportHeight = document.defaultView.innerHeight;
    const creditRect = {
      left: 20,
      right: 300,
      top: viewportHeight - 32,
      height: 16,
    };
    const dockRect = { left: 400, right: 800, height: 56 };
    document.getElementById('gev-credits').getBoundingClientRect = () =>
      creditRect;
    document.getElementById('command-dock').getBoundingClientRect = () =>
      dockRect;
    stop = trackCreditLineHeight(document);
    const root = document.documentElement.style;
    const update = () =>
      document.defaultView.dispatchEvent(new Event('resize'));
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '');

    creditRect.right = 650;
    update();
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '40px');
    creditRect.height = 40;
    creditRect.top = viewportHeight - 56;
    update();
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '64px');

    dockRect.left = 700;
    update();
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '');
    dockRect.left = 400;
    update();
    stop();
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '');
    update();
    assert.equal(root.getPropertyValue('--dock-attribution-bottom'), '');
  } finally {
    stop?.();
    resizing.restore();
    document.body.replaceChildren();
  }
});

#!/usr/bin/env node
/** Exercise the real UI disposal path, including unrelated resource owners. */
import puppeteer from 'puppeteer';
const browser = await puppeteer.launch({
  headless: true,
  args: [
    '--no-sandbox',
    ...(process.platform === 'darwin'
      ? ['--use-angle=metal', '--enable-gpu']
      : ['--use-gl=angle', '--use-angle=swiftshader']),
  ],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
let failures = 0;
function check(name, ok) {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}`);
  if (!ok) failures++;
}
try {
  await page.goto(
    `${process.env.QA_BASE_URL || 'http://localhost:4173'}/?welcome=0`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager?._dataManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60000 },
  );
  const result = await page.evaluate(async () => {
    const ui = window.__godsEyeView.styleManager;
    const counts = {};
    const watchObserver = (name) => {
      const observer = ui._panelLayout[name];
      if (!observer) return false;
      const disconnect = observer.disconnect.bind(observer);
      counts[name] = 0;
      observer.disconnect = () => {
        counts[name]++;
        return disconnect();
      };
      return true;
    };
    const observed = [
      '_commandDockTrayObserver',
      '_leftStackResizeObserver',
      '_rightStackResizeObserver',
      '_leftStackMutationObserver',
      '_rightStackMutationObserver',
    ].filter(watchObserver);
    const resizeHandler = ui._windowResizeHandler;
    const removeEventListener = window.removeEventListener;
    counts.resize = 0;
    window.removeEventListener = function (type, callback, options) {
      if (type === 'resize' && callback === resizeHandler) counts.resize++;
      return removeEventListener.call(this, type, callback, options);
    };
    // Through the owner, so its copy of the label and the store agree.
    const feedbackLabel = document.getElementById('global-loading-label');
    for (const label of ['CHECKING LIVE DATA', 'LOAD COMPLETE']) {
      ui._feedback._publishLoading({
        hidden: false,
        state: 'loading',
        label,
        detail: '',
      });
      // Vue renders on a microtask; a task later the label shows it.
      await new Promise((resolve) => setTimeout(resolve));
    }
    const permanentText =
      feedbackLabel.querySelector('.gev-flap-text')?.firstChild;
    let stateNotifications = 0;
    ui.subscribeShareState(() => stateNotifications++, { emitCurrent: false });
    ui.subscribeLocationSearch(() => stateNotifications++, {
      emitCurrent: false,
    });
    try {
      const disposal = ui.dispose();
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      await disposal;
      ui._syncShareState();
      ui.subscribeShareState(() => stateNotifications++);
      ui.subscribeLocationSearch(() => stateNotifications++);
      const once = JSON.stringify(counts);
      await ui.dispose();
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return {
        connected: Boolean(
          resizeHandler && observed.includes('_commandDockTrayObserver'),
        ),
        contextReleased:
          ui._contextControls.destroyed &&
          ui._contextControls._dataManager === null,
        observersReleased: observed.every(
          (name) => counts[name] === 1 && ui._panelLayout[name] === null,
        ),
        resizeReleased: counts.resize === 1 && ui._windowResizeHandler === null,
        controlsReleased:
          ui._radioControls.destroyed && ui._locationControls.destroyed,
        feedbackTextPreserved:
          permanentText?.nodeType === Node.TEXT_NODE &&
          feedbackLabel.querySelector('.gev-flap-text')?.firstChild ===
            permanentText &&
          permanentText.data === 'LOAD COMPLETE' &&
          document.getElementById('global-loading-status').hidden &&
          !feedbackLabel.classList.contains('gev-flap-active') &&
          feedbackLabel.querySelector('.gev-flap-cells')?.childNodes.length ===
            0,
        shellWorkReleased:
          ui._lifetime.destroyed &&
          ui._lifetime.frames.size === 0 &&
          ui._lifetime.timers.size === 0 &&
          ui._lifetime.removers.size === 0,
        stateStopped: stateNotifications === 0,
        idempotent: once === JSON.stringify(counts),
      };
    } finally {
      window.removeEventListener = removeEventListener;
    }
  });
  check(
    'real UI has the expected live resources before disposal',
    result.connected,
  );
  check(
    'UI disposal disconnects each active panel observer once',
    result.observersReleased,
  );
  check(
    'UI disposal removes the registered window resize handler',
    result.resizeReleased,
  );
  check(
    'Radio and Location controls are disposed with the UI',
    result.controlsReleased,
  );
  check('Context releases its data owner on disposal', result.contextReleased);
  check(
    'feedback teardown preserves the permanent accessible text node',
    result.feedbackTextPreserved,
  );
  check(
    'shell teardown cancels deferred work and releases listeners',
    result.shellWorkReleased,
  );
  check(
    'state subscriptions stop synchronously with UI disposal',
    result.stateStopped,
  );
  check('repeated UI disposal is inert', result.idempotent);
  check(
    'disposal and subsequent resize produce no uncaught browser errors',
    errors.length === 0,
  );
} finally {
  await browser.close();
}
if (failures) process.exitCode = 1;

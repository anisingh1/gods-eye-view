#!/usr/bin/env node
/** Native detection sliders, input ownership and display listener disposal. */
import fs from 'node:fs';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
let failures = 0;
const check = (name, passed) => {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}`);
  if (!passed) failures++;
};
try {
  await page.setViewport({ width: 1440, height: 900 });
  const url = new URL(process.env.QA_BASE_URL || 'http://127.0.0.1:4173');
  url.searchParams.set('welcome', '0');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager?._applicationShortcuts &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60_000 },
  );
  await page.evaluate(() => {
    const manager = window.__godsEyeView.styleManager;
    manager.setPanelCollapsed('pp-toggles', false, {
      persist: false,
      syncShare: false,
    });
    manager.setDetection({ enabled: true, densityPct: 50 });
  });
  for (const [id, field, readout] of [
    ['detection-density-slider', 'densityPct', 'detection-density-value'],
    ['detection-fade-slider', 'fadePct', 'detection-fade-value'],
    [
      'detection-opacity-slider',
      'outsideOpacityPct',
      'detection-opacity-value',
    ],
  ]) {
    await page.waitForSelector(`#${id}`, { visible: true });
    await page.focus(`#${id}`);
    const before = await page.$eval(`#${id}`, (input) => ({
      value: Number(input.value),
      step: Number(input.step),
      label: input.getAttribute('aria-label'),
      shared: input.classList.contains('gev-quantitative-slider'),
    }));
    await page.keyboard.press('ArrowRight');
    const after = await page.evaluate(
      ({ id, field, readout }) => ({
        value: Number(document.getElementById(id).value),
        state: window.__godsEyeView.styleManager.getDetectionState()[field],
        readout: parseFloat(document.getElementById(readout).textContent),
        focused: document.activeElement.id === id,
      }),
      { id, field, readout },
    );
    check(
      `${id}: native range updates the owner and formatted readout`,
      before.shared &&
        !!before.label &&
        before.step > 0 &&
        after.value === before.value + before.step &&
        after.state === after.value &&
        after.readout === after.value &&
        after.focused,
    );
  }
  const inputOwned = await page.evaluate(() => {
    const input = document.getElementById('gev-omnibar-input');
    input.focus();
    return window.__godsEyeView.styleManager.getDetectionState().detectionMode;
  });
  await page.keyboard.press('d');
  check(
    'native form fields keep typing instead of triggering detection',
    await page.evaluate(
      (before) =>
        document.activeElement.id === 'gev-omnibar-input' &&
        window.__godsEyeView.styleManager.getDetectionState().detectionMode ===
          before,
      inputOwned,
    ),
  );
  await page.$eval('#gev-omnibar-input', (input) => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  });
  fs.mkdirSync('qa-shots/visual-input', { recursive: true });
  await page.screenshot({ path: 'qa-shots/visual-input/desktop.png' });
  await page.setViewport({ width: 620, height: 900 });
  await page.$eval('#detection-density-slider', (input) => {
    input.focus();
    input.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
  await page.screenshot({ path: 'qa-shots/visual-input/narrow.png' });
  const stopped = await page.evaluate(() => {
    const manager = window.__godsEyeView.styleManager;
    const input = document.getElementById('detection-density-slider');
    const before = manager.getDetectionState().densityPct;
    manager._displayBindings.destroy();
    input.value = '0';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return manager.getDetectionState().densityPct === before;
  });
  check(
    'destroyed display controls cannot write through a retained element',
    stopped,
  );
  check('runtime has no uncaught browser errors', errors.length === 0);
} finally {
  await browser.close();
}
console.log(`RESULT: ${failures} failures`);
process.exitCode = failures ? 1 : 0;

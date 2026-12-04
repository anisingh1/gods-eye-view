#!/usr/bin/env node
/** Native FM radio form-field regression gate. */
import fs from 'node:fs';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage();
page.setDefaultNavigationTimeout(60000);
let failures = 0;
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const check = (name, passed, detail) => {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}`);
  if (!passed) {
    failures++;
    console.log(JSON.stringify(detail));
  }
};
fs.mkdirSync('qa-shots/form-fields', { recursive: true });
try {
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(
    `${process.env.QA_BASE_URL || 'http://127.0.0.1:4183'}/?welcome=0`,
    {
      waitUntil: 'domcontentloaded',
    },
  );
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60000 },
  );
  const inventory = await page.evaluate(() => {
    const selects = ['radio-filter', 'sdr-gain-select'].map((id) =>
      document.getElementById(id),
    );
    return {
      ids: selects.map((node) => node.id),
      shared:
        selects.length === 2 &&
        selects.every((node) => node.classList.contains('gev-field')),
      native: selects.every(
        (node) =>
          node instanceof HTMLSelectElement && !node.hasAttribute('role'),
      ),
      dark: selects.every(
        (node) => getComputedStyle(node).colorScheme === 'dark',
      ),
    };
  });
  check(
    'retained panel dropdowns keep native select semantics and shared surface',
    inventory.shared && inventory.native,
    inventory,
  );
  check('native option menus keep the dark scheme', inventory.dark);
  await page.evaluate(() => {
    const manager = window.__godsEyeView.styleManager;
    manager.setPanelCollapsed('pp-toggles', false, {
      persist: false,
      syncShare: false,
    });
  });
  const ownerSetup = await page.evaluate(() => {
    const input = document.getElementById('sdr-frequency-input');
    return {
      min: input.min,
      max: input.max,
      step: input.step,
      type: input.type,
      shared: input.classList.contains('gev-field'),
    };
  });
  check(
    'FM frequency retains native bounds, precision and shared surface',
    ownerSetup.min === '87.5' &&
      ownerSetup.max === '108' &&
      ownerSetup.step === '0.1' &&
      ownerSetup.type === 'number' &&
      ownerSetup.shared,
    ownerSetup,
  );
  const validity = await page.$eval('#sdr-frequency-input', (input) => {
    const original = input.value;
    input.value = '87.4';
    const below = input.validity.rangeUnderflow;
    input.value = '108.1';
    const above = input.validity.rangeOverflow;
    input.value = '98.55';
    const step = input.validity.stepMismatch;
    input.value = '';
    const empty = input.validity.valid;
    input.value = original;
    return below && above && step && empty;
  });
  check(
    'native numeric validity preserves underflow, overflow, steps and empty drafts',
    validity,
  );
  check('no uncaught browser errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
process.exitCode = failures ? 1 : 0;

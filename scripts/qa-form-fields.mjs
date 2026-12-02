#!/usr/bin/env node
/** Native Scene and FM radio form-field regression gate. */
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
    const selects = ['scene-select', 'radio-filter', 'sdr-gain-select'].map(
      (id) => document.getElementById(id),
    );
    return {
      ids: selects.map((node) => node.id),
      shared:
        selects.length === 3 &&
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
    manager.setPanelCollapsed('scene-panel', false, {
      persist: false,
      syncShare: false,
    });
    window.__qaFormChanges = [];
    document
      .getElementById('scene-select')
      .addEventListener('change', (event) =>
        window.__qaFormChanges.push(event.target.value),
      );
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
  for (const lang of ['en']) {
    await page.evaluate((lang) => {
      document.documentElement.lang = lang;
    }, lang);
    for (const width of [1440, 620, 390]) {
      await page.setViewport({ width, height: 900 });
      const layout = await page.evaluate(() => {
        const ids = ['scene-select'];
        return ids.map((id) => {
          const node = document.getElementById(id),
            rect = node.getBoundingClientRect(),
            panel = node.closest('.panel-collapsible')?.getBoundingClientRect();
          return {
            id,
            width: rect.width,
            fits: rect.width > 0 && rect.width <= (panel?.width || innerWidth),
            radius: getComputedStyle(node).borderRadius,
          };
        });
      });
      check(
        `${lang} fields fit their panels at ${width}px`,
        layout.every((item) => item.fits),
        layout,
      );
      if (width === 390)
        await page.screenshot({
          path: `qa-shots/form-fields/${lang}-${width}.png`,
        });
    }
  }
  await page.evaluate(() => {
    document.documentElement.lang = 'en';
  });
  // Scene selection can restore application settings. Exercise it after the
  // native-input checks so its asynchronous effects cannot replace ports.
  page.once('dialog', (dialog) => dialog.accept('Baseline selection fixture'));
  await page.click('#scene-new-btn');
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#scene-select option')].some(
      (option) => option.textContent === 'Baseline selection fixture',
    ),
  );
  page.once('dialog', (dialog) => dialog.accept('QA selection fixture'));
  await page.click('#scene-new-btn');
  await page.waitForFunction(
    () => document.querySelectorAll('#scene-select option').length > 1,
  );
  const targetSceneId = await page.$eval(
    '#scene-select',
    (node) =>
      [...node.options].find(
        (option) => option.textContent === 'QA selection fixture',
      ).value,
  );
  const baselineSceneId = await page.$eval(
    '#scene-select',
    (node) =>
      [...node.options].find(
        (option) => option.textContent === 'Baseline selection fixture',
      ).value,
  );
  await page.select('#scene-select', baselineSceneId);
  await page.waitForFunction(
    (id) => window.__godsEyeView.sceneDirector._getSelectedScene().id !== id,
    {},
    targetSceneId,
  );
  await page.evaluate(() => {
    window.__qaFormChanges = [];
  });
  await page.focus('#scene-select');
  // Typeahead is native even when headless Chrome does not drive OS popups.
  await page.keyboard.press('q');
  const sceneSelection = await page.evaluate(() => ({
    id: document.getElementById('scene-select').value,
    selected: window.__godsEyeView.sceneDirector._getSelectedScene().id,
    changes: window.__qaFormChanges,
    focus: document.activeElement.id,
    outline: getComputedStyle(document.activeElement).outlineStyle,
  }));
  check(
    'native typeahead reaches the Scene owner and keeps focus',
    sceneSelection.id === targetSceneId &&
      sceneSelection.selected === targetSceneId &&
      sceneSelection.changes.at(-1) === targetSceneId &&
      sceneSelection.focus === 'scene-select',
    sceneSelection,
  );
  check('keyboard focus remains visible', sceneSelection.outline === 'solid');
  const localized = new URL(page.url());
  localized.searchParams.set('lang', 'ru');
  await page.goto(localized.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60000 },
  );
  await page.evaluate(() => {
    for (const panel of ['scene-panel'])
      window.__godsEyeView.styleManager.setPanelCollapsed(panel, false, {
        persist: false,
        syncShare: false,
      });
  });
  await page.evaluate(() => {
    for (const panel of ['scene-panel'])
      window.__godsEyeView.styleManager.setPanelCollapsed(panel, false, {
        persist: false,
        syncShare: false,
      });
  });
  const translated = await page.evaluate(() => {
    const nodes = ['scene-select'].map((id) => document.getElementById(id));
    return (
      document.documentElement.lang === 'ru' &&
      nodes.every(
        (node) =>
          node.clientWidth > 0 &&
          node.getBoundingClientRect().width <=
            node.closest('.panel-collapsible').getBoundingClientRect().width,
      )
    );
  });
  check('real Russian labels and fields fit at 390px', translated);
  await page.screenshot({ path: 'qa-shots/form-fields/ru-390.png' });
  check('no uncaught browser errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
process.exitCode = failures ? 1 : 0;

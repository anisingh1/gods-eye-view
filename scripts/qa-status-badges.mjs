#!/usr/bin/env node
/** Retained Weather coverage badges: native semantics and localized layout. */
import fs from 'node:fs';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage();
page.setDefaultNavigationTimeout(60000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
let checks = 0;
let failures = 0;
const check = (name, passed, detail) => {
  checks++;
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}`);
  if (!passed) {
    failures++;
    console.log(JSON.stringify(detail));
  }
};
const out = 'qa-shots/status-badges';
fs.mkdirSync(out, { recursive: true });
try {
  for (const lang of ['en', 'ru']) {
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(
      `${process.env.QA_BASE_URL || 'http://127.0.0.1:4189'}/?welcome=0&lang=${lang}`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForFunction(
      () =>
        window.__godsEyeView?.styleManager &&
        document.getElementById('loading-screen')?.classList.contains('hidden'),
      { timeout: 60000 },
    );
    await page.evaluate(async () => {
      const { dataManager, styleManager } = window.__godsEyeView;
      await dataManager.setEnabled('wind', true);
      styleManager.setPanelCollapsed('weather-panel', false, {
        persist: false,
        syncShare: false,
      });
    });
    await page.waitForSelector('.weather-coverage.gev-status-badge');
    const inventory = await page.evaluate(() => {
      const coverage = [...document.querySelectorAll('.weather-coverage')];
      return {
        count: coverage.length,
        valid: coverage.every(
          (node) =>
            node.classList.contains('gev-status-badge') &&
            node.classList.contains('gev-status-badge--plain') &&
            node.textContent &&
            !node.hidden &&
            !node.hasAttribute('aria-live') &&
            !node.hasAttribute('role') &&
            !node.hasAttribute('tabindex'),
        ),
      };
    });
    check(
      `${lang}: Weather badges keep read-only semantics`,
      inventory.count > 0 && inventory.valid,
      inventory,
    );
    for (const width of [1440, 620, 390]) {
      await page.setViewport({ width, height: 900 });
      const layout = await page.evaluate(() =>
        [...document.querySelectorAll('.weather-coverage')].map((node) => {
          const box = node.getBoundingClientRect();
          const panel = node.closest('#weather-panel').getBoundingClientRect();
          return {
            text: node.textContent,
            fits:
              box.width > 0 &&
              box.height > 0 &&
              box.left >= panel.left - 1 &&
              box.right <= panel.right + 1 &&
              node.scrollWidth <= node.clientWidth + 1,
          };
        }),
      );
      check(
        `${lang}: Weather badges fit at ${width}px`,
        layout.length > 0 && layout.every((node) => node.fits),
        layout,
      );
      if (width === 390)
        await page.screenshot({ path: `${out}/${lang}-${width}.png` });
    }
  }
  check('no uncaught browser errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
console.log(`${checks} checks; ${failures} failures`);
process.exitCode = failures ? 1 : 0;

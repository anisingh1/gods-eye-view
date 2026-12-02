#!/usr/bin/env node
/**
 * Scene action-button acceptance against dev or production preview:
 * QA_BASE_URL=http://127.0.0.1:4179 node scripts/qa-action-buttons.mjs
 * Checks native shared surfaces, responsive layout and localization.
 * Scene authoring/playback remains covered by qa-scene-controls.mjs.
 */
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
const check = (name, passed, detail) => {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}`);
  if (!passed) {
    failures++;
    console.log(JSON.stringify(detail));
  }
};
const shots = 'qa-shots/action-buttons';
fs.mkdirSync(shots, { recursive: true });

try {
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(
    `${process.env.QA_BASE_URL || 'http://127.0.0.1:4179'}/?welcome=0`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60000 },
  );
  const inventory = await page.evaluate(() => {
    const ids = [
      'scene-new-btn',
      'scene-delete-btn',
      'scene-capture-btn',
      'scene-update-shot-btn',
      'scene-start-btn',
      'scene-stop-btn',
      'scene-next-btn',
      'scene-export-btn',
      'scene-import-btn',
      'scene-download-btn',
    ];
    const ordinary = ids.map((id) => document.getElementById(id));
    const generated = [
      ...document.querySelectorAll(
        '.scene-shot-btn, [data-director-authoring] button',
      ),
    ];
    return {
      shared: [...ordinary, ...generated].every(
        (node) =>
          node?.type === 'button' &&
          node.classList.contains('gev-action-button'),
      ),
      generated: generated.length,
      layout: ordinary.every((node) => {
        const style = getComputedStyle(node);
        return style.minWidth === '72px' && style.flexGrow === '1';
      }),
      compactDanger: !!document.querySelector(
        '.scene-shot-danger.gev-action-button--compact.gev-action-button--danger',
      ),
    };
  });
  check(
    'static and generated actions share the native component',
    inventory.shared && inventory.generated >= 4 && inventory.compactDanger,
    inventory,
  );
  const localized = new URL(page.url());
  localized.searchParams.set('lang', 'ru');
  await page.goto(localized.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.styleManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60000 },
  );
  for (const panel of ['scene-panel']) {
    await page.evaluate((panel) => {
      window.__godsEyeView.styleManager.setPanelCollapsed(panel, false, {
        persist: false,
        syncShare: false,
      });
    }, panel);
    const translated = await page.$eval(`#${panel}`, (root) => {
      const buttons = [...root.querySelectorAll('.gev-action-button')];
      return (
        document.documentElement.lang === 'ru' &&
        buttons.length > 0 &&
        buttons.every((node) => node.scrollWidth <= node.clientWidth)
      );
    });
    check(`Russian ${panel} action labels fit at 390px`, translated);
    await page.screenshot({ path: `${shots}/${panel}-ru-390.png` });
  }
  check('no uncaught browser errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
console.log(`RESULT: ${failures} failures`);
process.exitCode = failures ? 1 : 0;

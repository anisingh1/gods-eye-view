#!/usr/bin/env node
/** Rendered acceptance for the fixed post-processing state and its teardown. */
import fs from 'node:fs';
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
      window.__godsEyeView?.styleManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 60_000 },
  );
  const state = await page.evaluate(() => {
    const stages = window.__godsEyeView.viewer.scene.postProcessStages;
    const sharpen = stages.getStageByName('effects_sharpen');
    return {
      bloom: stages.bloom.enabled,
      sharpen: sharpen?.enabled,
      amount: sharpen?.uniforms.amount,
    };
  });
  check(
    'fixed view disables bloom and sharpens at 80 percent',
    state.bloom === false &&
      state.sharpen === true &&
      Math.abs(state.amount - 1.7) < 1e-9,
  );
  fs.mkdirSync('qa-shots/visual-effects', { recursive: true });
  await page.screenshot({ path: 'qa-shots/visual-effects/normal.png' });
  await page.setViewport({ width: 620, height: 900 });
  await page.screenshot({ path: 'qa-shots/visual-effects/narrow.png' });
  const teardown = await page.evaluate(async () => {
    const manager = window.__godsEyeView.styleManager;
    const stages = window.__godsEyeView.viewer.scene.postProcessStages;
    await manager.dispose();
    return (
      !stages.bloom.enabled &&
      !stages.getStageByName('effects_sharpen')?.enabled
    );
  });
  check('UI teardown releases its fixed post-processing', teardown);
  check('effects introduce no uncaught browser errors', errors.length === 0);
} finally {
  await browser.close();
}
console.log(`RESULT: ${failures} failures`);
process.exitCode = failures ? 1 : 0;

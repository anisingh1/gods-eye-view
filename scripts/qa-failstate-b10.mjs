#!/usr/bin/env node
/**
 * qa-failstate-b10.mjs
 *
 * Targeted proof for Batch 10 — the "silent-failure" theme (finding H3 + H9).
 * Drives the REAL app in headless Chromium and asserts that dead/failed feeds
 * are SURFACED to the user instead of a healthy-looking empty state.
 *
 * Exercises manager-owned periodic refresh failure and recovery on retained
 * layers without depending on an upstream outage.
 *
 * Run:  node scripts/qa-failstate-b10.mjs --url http://localhost:4300
 * Exits non-zero if any assertion fails. DOES NOT COMMIT anything.
 */

import puppeteer from 'puppeteer';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const getOpt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const getFlag = (name) => argv.includes(name);

const APP_URL = getOpt('--url', 'http://localhost:4300');

const HEADFUL = getFlag('--headful');

const CHROME_EXECUTABLE_CANDIDATES = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  // Prefer puppeteer's version-pinned Chrome-for-Testing over the system
  // Chrome: /Applications auto-updates underneath the harnesses, and its
  // software-GL behavior shifts across majors (system Chrome 150 blew the
  // tile-gated drain budget under SwiftShader on 2026-07-30 — six
  // false-negative browser QA runs against a healthy build). A deterministic
  // pinned browser beats the newest one for regression harnesses.
  await puppeteer.executablePath().catch(() => null),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

function findChromeExecutable() {
  for (const candidate of CHROME_EXECUTABLE_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  const tag =
    ok === null
      ? '\x1b[33mINCONCLUSIVE\x1b[0m'
      : ok
        ? '\x1b[32mPASS\x1b[0m'
        : '\x1b[31mFAIL\x1b[0m';
  console.log(`  [${tag}] ${name}${detail ? `  — ${detail}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Open Data Layers before reading its rows: they repaint while it is
 * displayed, and it starts collapsed.
 */
const openDataLayers = (page) =>
  page.evaluate(() => {
    const panel = document.getElementById('data-panel');
    if (panel?.classList.contains('collapsed'))
      panel.querySelector('[data-collapse-target="data-panel"]')?.click();
  });

async function main() {
  console.log('\nSilent-Failure Proof (Batch 10 — H3 + H9)');
  console.log(`  App URL : ${APP_URL}`);
  console.log(`  Mode    : ${HEADFUL ? 'headful' : 'headless'}\n`);

  try {
    const res = await fetch(APP_URL, { method: 'GET' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    console.error(
      `\x1b[31mDev server not reachable at ${APP_URL} (${e.message}).\x1b[0m`,
    );
    process.exit(2);
  }

  const chromeExecutable = findChromeExecutable();
  const browser = await puppeteer.launch({
    headless: HEADFUL ? false : 'new',
    ...(chromeExecutable ? { executablePath: chromeExecutable } : {}),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--disable-dev-shm-usage',
      '--disable-web-security',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--window-size=1280,800',
    ],
  });

  let exitCode = 0;

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(APP_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForFunction(
      () =>
        window.__godsEyeView &&
        window.__godsEyeView.viewer &&
        window.__godsEyeView.dataManager &&
        window.__godsEyeView.styleManager,
      { timeout: 60000 },
    );
    await sleep(1500);

    // ── (0) Manager-owned periodic refresh → shared work/failure/recovery ──
    console.log('\n(0) Universal periodic refresh feedback...');
    const refreshFeedback = await page.evaluate(async () => {
      const dm = window.__godsEyeView.dataManager;
      const ids = ['transit', 'earthquakes', 'local-firms'];
      const styleManager = window.__godsEyeView.styleManager;
      const outcomes = [];
      const readBanner = () => ({
        hidden: document.getElementById('global-loading-status')?.hidden,
        state:
          document.getElementById('global-loading-status')?.dataset?.state ||
          '',
        label:
          document
            .getElementById('global-loading-label')
            ?.textContent?.trim() || '',
        detail:
          document
            .getElementById('global-loading-detail')
            ?.textContent?.trim() || '',
      });

      for (const id of ids) {
        const entry = dm.layers.get(id);
        if (!entry) {
          outcomes.push({ id, missing: true });
          continue;
        }
        const original = {
          enabled: entry.enabled,
          initialized: entry.initialized,
          lifecycleState: entry.lifecycleState,
          update: entry.module.update,
          getStats: entry.module.getStats,
          managerRefreshError: entry.managerRefreshError,
        };
        const baseStats =
          typeof original.getStats === 'function'
            ? original.getStats.call(entry.module)
            : { count: 0, lastUpdate: null };
        let rejectRefresh;
        try {
          entry.enabled = true;
          entry.initialized = true;
          entry.lifecycleState = 'enabled';
          entry.managerRefreshError = null;
          entry.module.getStats = () => ({
            ...baseStats,
            error: null,
            lastError: null,
            available: true,
            unavailable: false,
            loading: false,
            refreshing: false,
          });
          entry.module.update = () =>
            new Promise((resolve, reject) => {
              rejectRefresh = reject;
            });
          const pendingFailure = dm._runPeriodicUpdate(id, entry);
          styleManager._updateGlobalLoadingFeedback(performance.now());
          await new Promise((resolve) => setTimeout(resolve, 220));
          styleManager._updateGlobalLoadingFeedback(performance.now());
          const working = readBanner();
          rejectRefresh(new Error(`${id} QA refresh failure`));
          await pendingFailure;
          styleManager._updateGlobalLoadingFeedback(performance.now());
          const failed = readBanner();
          const managerError = entry.managerRefreshError;

          entry.module.update = async () => true;
          const pendingRecovery = dm._runPeriodicUpdate(id, entry);
          styleManager._updateGlobalLoadingFeedback(performance.now());
          await pendingRecovery;
          styleManager._updateGlobalLoadingFeedback(performance.now());
          outcomes.push({
            id,
            name: entry.module.name,
            working,
            failed,
            managerError,
            recoveredError: entry.managerRefreshError,
            lifecycleState: entry.lifecycleState,
            enabled: entry.enabled,
          });
        } finally {
          entry.module.update = original.update;
          entry.module.getStats = original.getStats;
          entry.enabled = original.enabled;
          entry.initialized = original.initialized;
          entry.lifecycleState = original.lifecycleState;
          entry.managerRefreshError = original.managerRefreshError;
        }
      }
      return outcomes;
    });
    for (const outcome of refreshFeedback) {
      const passed =
        !outcome.missing &&
        outcome.working.hidden === false &&
        outcome.working.label === 'REFRESHING LIVE DATA' &&
        outcome.working.detail.includes(outcome.name) &&
        outcome.failed.hidden === false &&
        outcome.failed.label === 'LOAD FAILED' &&
        outcome.failed.state === 'error' &&
        outcome.managerError?.includes('QA refresh failure') &&
        outcome.recoveredError === null &&
        outcome.lifecycleState === 'enabled' &&
        outcome.enabled === true;
      record(
        `${outcome.name || outcome.id}: periodic refresh reports work, failure, and recovery`,
        passed,
        JSON.stringify(outcome),
      );
      if (!passed) exitCode = 1;
    }
    {
    }

    // ── (iii) DETECT with no data layers → mode banner drawn (non-blank) ─────
    console.log(
      '\n(iii) DETECT with no data layers: disabling data layers, enabling panoptic...',
    );
  } catch (e) {
    console.error('\x1b[31mHarness error:\x1b[0m', e);
    exitCode = 3;
  } finally {
    await browser.close();
  }

  const pass = results.filter((r) => r.ok === true).length;
  const fail = results.filter((r) => r.ok === false).length;
  const inconclusive = results.filter((r) => r.ok === null).length;
  console.log('\n' + '─'.repeat(60));
  console.log(
    `  RESULT: ${pass} passed, ${fail} failed, ${inconclusive} inconclusive`,
  );
  console.log('─'.repeat(60) + '\n');
  process.exit(exitCode || (fail > 0 ? 1 : 0));
}

main().catch((e) => {
  console.error(e);
  process.exit(3);
});

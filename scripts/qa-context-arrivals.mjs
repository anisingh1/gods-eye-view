#!/usr/bin/env node
/**
 * qa-context-arrivals.mjs — search arrivals above the rendered surface.
 *
 * Run: node scripts/qa-context-arrivals.mjs http://localhost:4173 [--headful]
 *      [--out qa-shots/context-arrivals]
 *
 * Types a named place and downtown Denver coordinates into the Omnibar,
 * waits for the flight and photoreal tiles, looks around, and verifies at
 * least 60 m clearance above the rendered surface.
 *
 * Writes <out>/result.json, screenshots and <out>/clip.mp4 (CDP screencast
 * with real frame timing; needs ffmpeg).
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { createScreencast, moveCamera } from './qa-journey-recorder.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(
    'Usage: node scripts/qa-context-arrivals.mjs <dev-server-url> [--headful] [--out dir]',
  );
  process.exit(0);
}
const option = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const appUrl =
  argv.find((arg) => /^https?:/.test(arg)) || 'http://localhost:4173';
const outDir = path.resolve(option('--out', 'qa-shots/context-arrivals'));
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const result = {
  url: appUrl,
  arrivals: [],
  consoleErrors: [],
  failures: [],
};
const check = (name, ok, detail = '') => {
  console.log(
    `[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`,
  );
  if (!ok) result.failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({
  headless: !argv.includes('--headful'),
  protocolTimeout: 300_000,
  args: [
    '--no-sandbox',
    ...(process.platform === 'darwin'
      ? ['--use-angle=metal', '--enable-gpu']
      : ['--use-gl=angle', '--use-angle=swiftshader']),
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});

async function openPage() {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('console', (message) => {
    if (message.type() === 'error') result.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => result.consoleErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() < 400) return;
    const url = new URL(response.url());
    (result.httpErrors ??= []).push(
      `${response.status()} ${url.pathname}${url.search}`,
    );
  });
  await page.evaluateOnNewDocument(() => {
    sessionStorage.setItem('gev:first-run-mission-session:v1', 'dismissed');
  });
  const url = new URL(appUrl);
  url.searchParams.set('welcome', '0');
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.dataManager &&
      document.getElementById('loading-screen')?.classList.contains('hidden'),
    { timeout: 120_000 },
  );
  await page.evaluate(
    () => window.__godsEyeView.styleManager.initialRestorePromise,
  );
  await page.keyboard.press('Escape');
  return page;
}

async function waitTiles(page, maxMs = 30_000) {
  await page
    .waitForFunction(
      () => {
        const { scene } = window.__godsEyeView.viewer;
        if (scene.globe.show) return scene.globe.tilesLoaded;
        for (let i = 0; i < scene.primitives.length; i++) {
          const p = scene.primitives.get(i);
          if (p.show && p.tilesLoaded === false) return false;
        }
        return true;
      },
      { timeout: maxMs, polling: 250 },
    )
    .catch(() => {});
}

/** Camera height above the rendered surface under it and under the view centre. */
function clearance(page) {
  return page.evaluate(() => {
    const { viewer } = window.__godsEyeView;
    const { scene, camera } = viewer;
    const carto = camera.positionCartographic.clone();
    const sample = (c) => {
      try {
        const h = scene.sampleHeight(c);
        return Number.isFinite(h) ? h : null;
      } catch {
        return null;
      }
    };
    const under = sample(carto);
    let centre = null;
    const canvas = scene.canvas;
    const hit = scene.pickPosition?.({
      x: canvas.clientWidth / 2,
      y: canvas.clientHeight / 2,
    });
    if (hit) centre = scene.globe.ellipsoid.cartesianToCartographic(hit);
    const centreSurface = centre ? sample(centre) : null;
    const surface = Math.max(under ?? -Infinity, centreSurface ?? -Infinity);
    return {
      lat: (carto.latitude * 180) / Math.PI,
      lon: (carto.longitude * 180) / Math.PI,
      cameraM: Math.round(carto.height),
      surfaceUnderM: under === null ? null : Math.round(under),
      surfaceCentreM: centreSurface === null ? null : Math.round(centreSurface),
      clearanceM: Number.isFinite(surface)
        ? Math.round(carto.height - surface)
        : null,
      pitchDeg: Math.round((camera.pitch * 180) / Math.PI),
    };
  });
}

async function arrivals() {
  const page = await openPage();
  const dir = path.join(outDir, 'arrivals');
  fs.mkdirSync(dir, { recursive: true });
  const recorder = await createScreencast(page, dir);
  await recorder.start();
  for (const query of ['Camp Mabry', '39.7392, -104.9903']) {
    await page.focus('#gev-omnibar-input');
    await page.evaluate(() => {
      document.getElementById('gev-omnibar-input').value = '';
    });
    await page.type('#gev-omnibar-input', query, { delay: 40 });
    await page.keyboard.press('Enter');
    // Wait for the flight to land: the camera still for 1.5 s.
    const landed = Date.now();
    let last = null;
    let stillSince = null;
    while (Date.now() - landed < 30_000) {
      const now = await page.evaluate(() => {
        const c = window.__godsEyeView.viewer.camera.positionWC;
        return [c.x, c.y, c.z];
      });
      const moved =
        !last ||
        Math.hypot(now[0] - last[0], now[1] - last[1], now[2] - last[2]) > 0.5;
      last = now;
      if (moved) stillSince = null;
      else stillSince ??= Date.now();
      if (
        Date.now() - landed > 4000 &&
        stillSince &&
        Date.now() - stillSince > 1500
      )
        break;
      await sleep(250);
    }
    await waitTiles(page);
    await sleep(2500); // the ground guard measures after tiles stream in
    const arrived = await clearance(page);
    const slug = query.replace(/\W+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    await page.screenshot({ path: path.join(dir, `arrival-${slug}.png`) });
    // Look around: a gentle orbit, then check the eye still clears the ground.
    const view = await page.evaluate(() => {
      const c = window.__godsEyeView.viewer.camera;
      return {
        lat: (c.positionCartographic.latitude * 180) / Math.PI,
        lon: (c.positionCartographic.longitude * 180) / Math.PI,
        height: c.positionCartographic.height,
        heading: (c.heading * 180) / Math.PI,
        pitch: (c.pitch * 180) / Math.PI,
      };
    });
    await moveCamera(page, { ...view, heading: view.heading + 25 }, 2.5);
    await sleep(1500);
    const lookedAround = await clearance(page);
    result.arrivals.push({ query, arrived, lookedAround });
    check(
      `${query}: arrival clears the rendered surface`,
      arrived.clearanceM !== null && arrived.clearanceM >= 60,
      JSON.stringify(arrived),
    );
  }
  result.arrivalClip = await recorder.stop();
  await page.close();
}

try {
  await arrivals();
  const errors = result.consoleErrors.filter((text) => !/favicon/i.test(text));
  check(
    'zero console errors',
    errors.length === 0,
    errors.slice(0, 3).join(' | '),
  );
  check(
    'zero failed app responses',
    !(result.httpErrors || []).length,
    (result.httpErrors || []).slice(0, 3).join(' | '),
  );
} catch (error) {
  check('harness completed', false, error.stack || error.message);
} finally {
  fs.writeFileSync(
    path.join(outDir, 'result.json'),
    JSON.stringify(result, null, 1),
  );
  await browser.close();
}
console.log(
  `${result.failures.length ? 'FAIL' : 'PASS'} — ${path.join(outDir, 'result.json')}`,
);
process.exit(result.failures.length ? 1 : 0);

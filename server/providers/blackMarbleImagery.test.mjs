import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  copyFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import {
  createBlackMarbleImagery,
  discoverBlackMarbleHd,
} from './blackMarbleImagery.js';
import {
  FIELD_ROOT,
  NATIVE_SIZE,
  radiancePixels,
  renderGlobalTile,
  cellBounds,
} from './blackMarbleRaster.js';

const item = (id, year = 2022) => ({
  id,
  collection: 'nightlights-hd-monthly',
  bbox: [139.4, 35.4, 140, 36],
  properties: {
    start_datetime: `${year}-03-01T00:00:00Z`,
    end_datetime: `${year}-03-31T00:00:00Z`,
  },
});
const json = (body) => new Response(JSON.stringify(body));
const at = (lon, lat, z = 12) => ({
  z,
  x: Math.floor(((lon + 180) / 360) * 2 ** z),
  y: Math.floor(
    ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z,
  ),
});

test('Collection 2 radiance preserves real darkness, rejects poor current data and retains older high-quality gap fills', () => {
  const rgba = radiancePixels(
    Float32Array.from([0, 10, 10, -999.9, NaN, 10, 10]),
    Uint8Array.from([0, 0, 20, 1, 0, 255, 0]),
    Uint8Array.from([0, 1, 255, 0, 0, 0, 2]),
  );
  assert.deepEqual([...rgba.subarray(0, 4)], [0, 0, 4, 255]);
  assert.deepEqual(
    [1, 3, 4, 5, 6].map((i) => rgba[i * 4 + 3]),
    [0, 0, 0, 0, 0],
  );
  assert.equal(rgba[2 * 4 + 3], 255);
  assert.ok(rgba[2 * 4] > 0);
  assert.deepEqual(
    radiancePixels([100], [0], [0], 0.1),
    radiancePixels([10], [0], [0]),
  );
});

test('native reprojection handles both hemispheres and the antimeridian without inventing missing coverage', () => {
  const rasters = ['h00v00', 'h35v17'].map((tile, i) => ({
    tile,
    bbox: cellBounds(tile),
    width: 1,
    height: 1,
    data: Buffer.from([i + 1, 20, 30, 255]),
  }));
  assert.deepEqual(
    [...renderGlobalTile(at(-179, 84), rasters, 1)],
    [1, 20, 30, 255],
  );
  assert.deepEqual(
    [...renderGlobalTile(at(179, -84), rasters, 1)],
    [2, 20, 30, 255],
  );
  assert.deepEqual([...renderGlobalTile(at(85, 27), rasters, 1)], [0, 0, 0, 0]);
});

test('HD discovery follows pagination, selects newest in each naming series and refuses off-origin pagination', async () => {
  const calls = [];
  const regions = await discoverBlackMarbleHd(async (url) => {
    calls.push(url);
    return new URL(url).searchParams.has('token')
      ? json({
          features: [
            item('finalBMHD_ScaledTokyo-23Wards_202103', 2021),
            item('BMHD_VNP46A2_tk_202103_cog', 2021),
          ],
          links: [],
        })
      : json({
          features: [item('finalBMHD_ScaledTokyo-23Wards_202203')],
          links: [
            {
              rel: 'next',
              href: 'https://openveda.cloud/api/stac/search?collections=nightlights-hd-monthly&token=second',
            },
          ],
        });
  }, new AbortController().signal);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    regions.map((r) => r.id),
    ['BMHD_VNP46A2_tk_202103_cog', 'finalBMHD_ScaledTokyo-23Wards_202203'],
  );
  let requests = 0;
  await assert.rejects(
    discoverBlackMarbleHd(async () => {
      requests++;
      return json({
        features: [item('finalBMHD_ScaledTokyo-23Wards_202203')],
        links: [{ rel: 'next', href: 'https://unapproved.example/search' }],
      });
    }, new AbortController().signal),
    /Unapproved/,
  );
  assert.equal(requests, 1);
});

async function scientificCache(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'gev-black-marble-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'raw'));
  const h5 = await import('h5wasm/node');
  await h5.ready;
  const name = (tile) => `VJ146A2.A2026333.${tile}.002.2026341091050.h5`;
  const file = new h5.File(path.join(root, 'raw', name('h26v06')), 'w');
  let group = file;
  for (const part of FIELD_ROOT.split('/').filter(Boolean))
    group = group.create_group(part);
  const size = NATIVE_SIZE * NATIVE_SIZE;
  const fields = [
    [
      'Gap_Filled_DNB_BRDF-Corrected_NTL',
      new Float32Array(size).fill(10),
      '<f',
    ],
    ['Latest_High_Quality_Retrieval', new Uint8Array(size).fill(20), '<B'],
    ['Mandatory_Quality_Flag', new Uint8Array(size).fill(255), '<B'],
  ];
  for (const [name, data, dtype] of fields)
    group.create_dataset({
      name,
      data,
      dtype,
      shape: [NATIVE_SIZE, NATIVE_SIZE],
      chunks: [240, 240],
      compression: 1,
    });
  const radiance = group.get(fields[0][0]);
  radiance.create_attribute('scale_factor', 1);
  radiance.create_attribute('offset', 0);
  file.close();
  await copyFile(
    path.join(root, 'raw', name('h26v06')),
    path.join(root, 'raw', name('h31v05')),
  );
  const sha256 = createHash('sha256')
    .update(await readFile(path.join(root, 'raw', name('h26v06'))))
    .digest('hex');
  const cells = Array.from({ length: 648 }, (_, i) => {
    const tile = `h${String(Math.floor(i / 18)).padStart(2, '0')}v${String(i % 18).padStart(2, '0')}`;
    return ['h26v06', 'h31v05'].includes(tile)
      ? {
          tile,
          available: true,
          name: name(tile),
          date: '2026-11-29T00:00:00Z',
          sha256,
        }
      : { tile, available: false };
  });
  await writeFile(path.join(root, 'inventory.json'), JSON.stringify({ cells }));
  return root;
}

test('real HDF5 preparation persists, hybrid HD keeps no-data transparent, and outages recover to HD without losing global coverage', async (t) => {
  const root = await scientificCache(t);
  const hd = (rgb) => {
    const data = Buffer.alloc(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++)
      if (i % 256 >= 128) data.set([...rgb, 255], i * 4);
    return sharp(data, { raw: { width: 256, height: 256, channels: 4 } })
      .png()
      .toBuffer();
  };
  const [newHd, oldHd] = await Promise.all([
    hd([180, 20, 30]),
    hd([10, 40, 120]),
  ]);
  let offline = false,
    clock = 0,
    rasterRequests = 0,
    activeHd = 0,
    peakHd = 0,
    hdDelay = 5;
  const cache = {
    async start() {},
    async close() {},
    getStatus: () => ({ state: 'complete', totalFiles: 2 }),
  };
  const fetchImpl = async (url, init) => {
    assert.equal(new Headers(init.headers).has('authorization'), false);
    assert.equal(new URL(url).origin, 'https://openveda.cloud');
    if (new URL(url).pathname === '/api/stac/search')
      return json({
        features: [
          item('finalBMHD_ScaledTokyo-23Wards_202203'),
          item('BMHD_VNP46A2_tk_202103_cog', 2021),
        ],
        links: [],
      });
    rasterRequests++;
    if (offline) return new Response('', { status: 503 });
    activeHd++;
    peakHd = Math.max(peakHd, activeHd);
    await delay(hdDelay);
    activeHd--;
    return new Response(url.includes('/finalBMHD_') ? newHd : oldHd, {
      headers: { 'Content-Type': 'image/png' },
    });
  };
  let imagery = createBlackMarbleImagery({
    root,
    cache,
    fetchImpl,
    now: () => clock,
  });
  t.after(() => imagery.close());
  await assert.rejects(imagery.tile(at(139.7, 35.68)), { status: 503 });
  await imagery.start();
  assert.equal(imagery.getStatus().mapReady, true);
  assert.deepEqual(imagery.getStatus().dateRange, ['2026-11-29', '2026-11-29']);
  const tokyo = at(139.7, 35.68);
  const result = await imagery.tile(tokyo);
  assert.equal(result.degraded, false);
  assert.equal(peakHd, 2, 'overlapping HD sources load concurrently');
  const pixels = await sharp(result.bytes).ensureAlpha().raw().toBuffer();
  const global = radiancePixels([10], [20], [255]);
  assert.deepEqual(
    pixels.subarray(0, 4),
    global,
    'HD no-data preserves the native global pixel',
  );
  assert.deepEqual(
    [...pixels.subarray(128 * 4, 128 * 4 + 4)],
    [180, 20, 30, 255],
    'newer HD wins over older HD',
  );
  const hdRequests = rasterRequests;
  await imagery.tile(tokyo);
  assert.equal(
    rasterRequests,
    hdRequests,
    'identical tiles reuse prepared imagery',
  );
  const nepal = await imagery.tile(at(85.3, 27.7));
  assert.equal(
    rasterRequests,
    hdRequests,
    'areas without HD never call the HD raster API',
  );
  assert.deepEqual(
    (await sharp(nepal.bytes).raw().toBuffer()).subarray(0, 4),
    global,
  );
  offline = true;
  const adjacent = { ...tokyo, x: tokyo.x + 1 };
  const fallback = await imagery.tile(adjacent);
  assert.equal(fallback.degraded, true);
  assert.equal(imagery.getStatus().hdIssue, 'hd_tiles_unavailable');
  assert.deepEqual(
    (await sharp(fallback.bytes).raw().toBuffer()).subarray(
      128 * 4,
      128 * 4 + 4,
    ),
    global,
  );
  offline = false;
  clock = 31_000;
  assert.equal((await imagery.tile(adjacent)).degraded, false);
  assert.equal(imagery.getStatus().hdIssue, null);
  hdDelay = 500;
  const burst = Array.from({ length: 12 }, (_, i) =>
    at(139.45 + (i % 6) * 0.08, 35.5 + Math.floor(i / 6) * 0.08, 14),
  );
  const completed = await Promise.all(burst.map((tile) => imagery.tile(tile)));
  assert.ok(completed.every((tile) => !tile.degraded));
  assert.ok(
    peakHd > 0 && peakHd <= 4,
    'viewport bursts queue while at most four HD upstream requests run',
  );
  await imagery.close();
  // The actual decoder cannot run after the raw files have been removed.
  // A verified, unchanged prepared snapshot must be reusable independently.
  for (const tile of ['h26v06', 'h31v05'])
    await rm(
      path.join(root, 'raw', `VJ146A2.A2026333.${tile}.002.2026341091050.h5`),
    );
  imagery = createBlackMarbleImagery({
    root,
    cache,
    fetchImpl,
    now: () => clock,
  });
  await imagery.start();
  assert.equal(imagery.getStatus().mapReady, true);
  assert.equal((await imagery.tile(at(85.3, 27.7))).degraded, false);
});

test('a missing Earthdata key never starts scientific preparation or remote imagery work', async () => {
  let calls = 0;
  const imagery = createBlackMarbleImagery({
    cache: {
      async start() {},
      async close() {},
      getStatus: () => ({ state: 'key-required' }),
    },
    fetchImpl: async () => {
      calls++;
      throw new Error('unexpected network');
    },
  });
  await imagery.start();
  assert.equal(imagery.getStatus().state, 'key-required');
  await assert.rejects(imagery.tile(at(139.7, 35.68)), { status: 503 });
  assert.equal(calls, 0);
  await imagery.close();
});

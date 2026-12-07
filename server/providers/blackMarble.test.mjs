import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { blackMarbleSetup, createBlackMarbleCache } from './blackMarble.js';

const KEY = 'fixture-earthdata-token';
const ORIGIN = 'https://data.laadsdaac.earthdatacloud.nasa.gov';
const CDN = 'https://d13j1jds5ybppo.cloudfront.net';
const bytes = Buffer.concat([
  Buffer.from('894844460d0a1a0a', 'hex'),
  Buffer.alloc(32, 7),
]);
const name = (tile) => `VJ146A2.A2026333.${tile}.002.2026341091050.h5`;
async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'gev-black-marble-'));
  const services = [],
    requests = [];
  let credential = KEY,
    bad = null,
    active = 0,
    peak = 0;
  const fetchImpl = async (raw, options) => {
    const url = new URL(raw);
    requests.push({ url: url.href, ...options });
    if (url.hostname === 'cmr.earthdata.nasa.gov') {
      assert.equal(options.headers, undefined);
      assert.equal(
        url.searchParams.get('collection_concept_id'),
        'C3370789118-LAADS',
      );
      const tile = url.searchParams
        .get('producer_granule_id')
        .match(/h\d{2}v\d{2}/)[0];
      return Response.json({
        feed: {
          entry: ['h26v06', 'h27v06'].includes(tile)
            ? [
                {
                  title: 'LAADS:opaque-catalog-id',
                  time_start:
                    tile === 'h26v06'
                      ? '2026-11-29T00:00:00Z'
                      : '2026-11-28T00:00:00Z',
                  granule_size: String(bytes.length / 1024 ** 2),
                  links: [
                    { href: `${ORIGIN}/prod-lads/VJ146A2/${name(tile)}` },
                  ],
                },
              ]
            : [],
        },
      });
    }
    if (url.origin === ORIGIN) {
      assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
      if (bad === 'auth') return new Response(null, { status: 401 });
      return new Response(null, {
        status: 303,
        headers: {
          Location:
            bad === 'redirect'
              ? 'https://example.test/secret'
              : `${CDN}/${path.basename(url.pathname)}`,
        },
      });
    }
    assert.equal(url.origin, CDN);
    assert.equal(
      options.headers,
      undefined,
      'the CDN never receives the Earthdata token',
    );
    assert.equal(options.redirect, 'error');
    active++;
    peak = Math.max(peak, active);
    return new Response(
      new ReadableStream({
        async start(controller) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          controller.enqueue(
            bad === 'truncated' ? bytes.subarray(0, 10) : bytes,
          );
          controller.close();
          active--;
        },
      }),
    );
  };
  const create = (overrides = {}) => {
    const service = createBlackMarbleCache({
      root,
      token: () => credential,
      fetchImpl,
      retryMs: 0,
      ...overrides,
    });
    services.push(service);
    return service;
  };
  t.after(async () => {
    await Promise.all(services.map((service) => service.close()));
    await rm(root, { recursive: true, force: true });
  });
  return {
    root,
    create,
    requests,
    setKey: (value) => {
      credential = value;
    },
    fail: (value) => {
      bad = value;
    },
    peak: () => peak,
  };
}

test('fresh setup coalesces acquisition, persists verified global inventory and reuses it without network on later launches', async (t) => {
  const h = await harness(t);
  const service = h.create();
  await Promise.all([service.start(), service.start()]);
  assert.equal(service.getStatus().state, 'complete');
  assert.equal(service.getStatus().completedFiles, 2);
  assert.equal(service.getStatus().totalBytes, bytes.length * 2);
  assert.equal(h.peak(), 2);
  const inventoryText = await readFile(
    path.join(h.root, 'inventory.json'),
    'utf8',
  );
  const inventory = JSON.parse(inventoryText);
  assert.equal(inventory.cells.length, 648);
  assert.equal(inventory.cells.filter((entry) => entry.available).length, 2);
  assert.ok(
    inventory.cells
      .filter((entry) => entry.available)
      .every((entry) => /^[a-f0-9]{64}$/.test(entry.sha256)),
  );
  assert.equal(inventoryText.includes(KEY), false);
  assert.equal(JSON.stringify(service.getStatus()).includes(KEY), false);
  await service.close();
  const again = h.create({
    fetchImpl: () => assert.fail('cached startup must not fetch'),
  });
  await again.start();
  assert.equal(again.getStatus().state, 'complete');
  assert.equal((await readdir(h.root)).includes('download.lock'), false);
});

test('no token means no download; an invalid token is explicit and saving a corrected key resumes the discovered inventory', async (t) => {
  const h = await harness(t);
  h.setKey('');
  const service = h.create();
  await service.start();
  assert.deepEqual(service.getStatus(), { state: 'key-required' });
  assert.equal(h.requests.length, 0);
  h.setKey(KEY);
  h.fail('auth');
  await service.start();
  assert.equal(service.getStatus().issue, 'authentication_failed');
  assert.equal(service.getStatus().state, 'failed');
  const discoveries = h.requests.filter(({ url }) =>
    url.includes('granules.json'),
  ).length;
  h.fail(null);
  await service.start();
  assert.equal(service.getStatus().state, 'complete');
  assert.equal(
    h.requests.filter(({ url }) => url.includes('granules.json')).length,
    discoveries,
  );
});

test('unapproved redirects and truncated HDF5 downloads never publish successful files', async (t) => {
  for (const kind of ['redirect', 'truncated']) {
    const h = await harness(t);
    h.fail(kind);
    const service = h.create();
    await service.start();
    assert.equal(service.getStatus().state, 'failed');
    assert.equal(
      service.getStatus().issue,
      kind === 'redirect' ? 'unapproved_redirect' : 'truncated_download',
    );
    assert.deepEqual(await readdir(path.join(h.root, 'raw')), []);
    assert.ok(
      !h.requests.some(({ url }) => url.startsWith('https://example.test/')),
    );
  }
});

test('a later startup repairs missing or modified files but keeps verified neighbors', async (t) => {
  const h = await harness(t);
  const service = h.create();
  await service.start();
  await service.close();
  await writeFile(
    path.join(h.root, 'raw', name('h26v06')),
    Buffer.alloc(bytes.length),
  );
  const before = h.requests.length;
  const again = h.create();
  await again.start();
  assert.equal(again.getStatus().state, 'complete');
  assert.equal(
    h.requests.slice(before).filter(({ url }) => url.startsWith(ORIGIN)).length,
    1,
  );
  assert.deepEqual(
    await readFile(path.join(h.root, 'raw', name('h26v06'))),
    bytes,
  );
});

test('server shutdown cancels acquisition, and the next instance resumes its persisted catalog', async (t) => {
  const h = await harness(t);
  let began;
  const started = new Promise((resolve) => {
    began = resolve;
  });
  const service = h.create({
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        began();
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
  });
  const active = service.start();
  await started;
  await service.close();
  await active;
  assert.equal(service.getStatus().state, 'paused');
  assert.ok(!(await readdir(h.root)).includes('download.lock'));
  const again = h.create();
  await again.start();
  assert.equal(again.getStatus().state, 'complete');
});

test('development and preview start acquisition only when installed and cancel it on close', () => {
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    let starts = 0,
      closes = 0;
    const plugin = blackMarbleSetup({
      cache: {
        start() {
          starts++;
        },
        close() {
          closes++;
        },
      },
    });
    assert.equal(starts, 0);
    const httpServer = new EventEmitter();
    plugin[hook]({ httpServer });
    assert.equal(starts, 1);
    httpServer.emit('close');
    assert.equal(closes, 1);
  }
});

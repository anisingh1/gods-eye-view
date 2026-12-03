import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { layerCountsEndpoint } from './layerCounts.js';
import { firmsProxy } from '../firms.js';
import { localProviderPlugins } from '../local.js';

test('layer counts come only from configured cache readers, and empty or failing ones are left out', async () => {
  const handler = endpointHandler({
    satellites: () => ({ count: 1272, at: 100 }),
    cctv: () => null,
    flights: async () => ({ count: 0, at: 5 }),
    'local-firms': () => {
      throw new Error('disk gone');
    },
    'ais-live-vessels': async () => ({ count: 9, at: Number.NaN }),
  });
  assert.deepEqual(await countRows(handler), [
    { layerId: 'satellites', count: 1272, at: 100 },
    { layerId: 'ais-live-vessels', count: 9, at: null },
  ]);
});

/** The endpoint's middleware, as a dev or preview server installs it. */
function endpointHandler(readers, hook = 'configureServer') {
  let handler = null;
  layerCountsEndpoint(readers)[hook]({
    middlewares: {
      use(route, fn) {
        assert.equal(route, '/api/layer-counts');
        handler = fn;
      },
    },
  });
  return handler;
}

/** Run one request through the endpoint and collect what it answered. */
async function ask(
  handler,
  { method = 'GET', headers = {}, url = '/', next } = {},
) {
  const sent = { status: 200, headers: {}, body: '' };
  const res = {
    statusCode: 200,
    setHeader(name, value) {
      sent.headers[name.toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      sent.status = status;
      for (const [name, value] of Object.entries(headers))
        sent.headers[name.toLowerCase()] = value;
    },
    end(body = '') {
      if (sent.status === 200 && this.statusCode !== 200)
        sent.status = this.statusCode;
      sent.body = method === 'HEAD' ? '' : String(body);
    },
  };
  await handler(
    {
      method,
      url,
      headers: { host: '127.0.0.1:5173', ...headers },
      socket: {},
    },
    res,
    next,
  );
  return sent;
}

test('the mounted route leaves unknown subpaths to the API fallback', async (t) => {
  const read = t.mock.fn(() => ({ count: 12, at: 100 }));
  const next = t.mock.fn();
  const handler = endpointHandler({ satellites: read });
  await ask(handler, { url: '/unknown', next });
  assert.equal(next.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 0);
  assert.equal((await ask(handler, { url: '/?ignored=1' })).status, 200);
});

async function countRows(handler) {
  const response = await ask(handler);
  assert.equal(response.status, 200);
  return JSON.parse(response.body).counts;
}

test('the endpoint answers GET with the counts, uncached, on dev and preview servers', async () => {
  const readers = {
    satellites: () => ({ count: 12, at: 100 }),
    'ais-live-vessels': () => ({ count: 9, at: null }),
  };
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    const sent = await ask(endpointHandler(readers, hook));
    assert.equal(sent.status, 200, hook);
    assert.equal(sent.headers['cache-control'], 'no-store');
    assert.match(sent.headers['content-type'], /application\/json/);
    const body = JSON.parse(sent.body);
    assert.ok(Number.isFinite(body.now));
    assert.deepEqual(body.counts, [
      { layerId: 'satellites', count: 12, at: 100 },
      { layerId: 'ais-live-vessels', count: 9, at: null },
    ]);
  }
});

test('the endpoint answers HEAD with no body, refuses other methods and cross-site requests', async () => {
  let reads = 0;
  const handler = endpointHandler({
    satellites: () => {
      reads++;
      return { count: 12, at: 100 };
    },
  });
  const head = await ask(handler, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers['cache-control'], 'no-store');
  assert.equal(head.body, '');

  const post = await ask(handler, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET, HEAD');

  const crossSite = await ask(handler, {
    headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' },
  });
  assert.equal(crossSite.status, 403);
  assert.doesNotMatch(crossSite.body, /satellites/);
  assert.equal(reads, 0, 'HEAD and rejected requests skip cache readers');
});

test('count requests have a per-peer window and recover without reading caches while limited', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  const handler = endpointHandler({
    flights: () => ({ count: ++reads, at: now }),
  });
  for (let i = 0; i < 60; i++)
    assert.equal((await ask(handler, { method: 'HEAD' })).status, 200);
  const limited = await ask(handler);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers['retry-after'], '60');
  const limitedHead = await ask(handler, { method: 'HEAD' });
  assert.equal(limitedHead.status, 429);
  assert.equal(limitedHead.headers['retry-after'], '60');
  assert.equal(limitedHead.body, '');
  assert.equal(reads, 0);
  now += 60_000;
  assert.equal((await countRows(handler))[0].count, 1);
});

const tle = (norad) =>
  `SAT ${norad}\n1 ${norad}U 98067A   26001.00000000  .00000000  00000-0  00000-0 0  9990\n2 ${norad}  51.6400 000.0000 0000000   0.0000   0.0000 15.50000000    00\n`;

async function cacheDir(t, { firmsKey } = {}) {
  const previous = process.cwd();
  const key = process.env.FIRMS_MAP_KEY;
  const dir = await mkdtemp(path.join(tmpdir(), 'gev-layer-count-'));
  t.after(async () => {
    process.chdir(previous);
    if (key === undefined) delete process.env.FIRMS_MAP_KEY;
    else process.env.FIRMS_MAP_KEY = key;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  if (firmsKey === undefined) delete process.env.FIRMS_MAP_KEY;
  else process.env.FIRMS_MAP_KEY = firmsKey;
  await mkdir('.gev-cache');
  return dir;
}

test('FIRMS: no count without a key, and with one the count saved beside the cache, never the cache itself', async (t) => {
  const dir = await cacheDir(t);
  // A cache this read must not parse: it is not even JSON.
  await writeFile(path.join(dir, '.gev-cache', 'firms.json'), 'not json');
  const summaryFile = path.join(dir, '.gev-cache', 'firms-count.json');
  const at = Date.UTC(2026, 0, 2, 12);
  let now = at;
  t.mock.method(Date, 'now', () => now);
  await writeFile(
    summaryFile,
    JSON.stringify({
      at,
      minutes: [
        { acqDate: '2026-01-01', acqTime: '1200', count: 3 },
        { acqDate: '2026-01-02', acqTime: '1159', count: 2 },
      ],
    }),
  );
  const handler = endpointHandler({
    'local-firms': firmsProxy().api.readLayerCount,
  });
  const read = t.mock.method(fsp, 'readFile');
  delete process.env.FIRMS_MAP_KEY;
  assert.deepEqual(await countRows(handler), [], 'no key, no count');
  assert.equal(read.mock.callCount(), 0);
  process.env.FIRMS_MAP_KEY = 'fixture';
  assert.deepEqual(await countRows(handler), [
    { layerId: 'local-firms', count: 5, at },
  ]);
  now++;
  assert.deepEqual(await countRows(handler), [
    { layerId: 'local-firms', count: 2, at },
  ]);
  await rm(summaryFile);
  assert.deepEqual(await countRows(handler), [], 'no saved count, no count');
  assert.ok(
    read.mock.calls.every(
      ({ arguments: [file] }) =>
        path.basename(file) === path.basename(summaryFile),
    ),
    'counts read only the compact summary',
  );

  // Refresh through the feed to exercise the writer, then read the same minute boundary
  // from the feed, its warm count reader, and a newly started count reader.
  now = at;
  const csv =
    'latitude,longitude,acq_date,acq_time,confidence,frp\n1,2,2026-01-01,1200,n,4\n1,2,2026-01-02,1159,n,4';
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(csv),
  );
  const plugin = firmsProxy();
  let route;
  plugin.configureServer({
    middlewares: {
      use: (_, handler) => {
        route = handler;
      },
    },
  });
  assert.equal(JSON.parse((await ask(route)).body).count, 6);
  now++;
  const served = JSON.parse((await ask(route)).body).count;
  assert.equal(served, 3);
  for (const reader of [plugin, firmsProxy()]) {
    assert.deepEqual(await reader.api.readLayerCount(), { count: served, at });
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('FIRMS restores raw data without a sidecar write and publishes one summary on refresh', async (t) => {
  await cacheDir(t, { firmsKey: 'fixture' });

  const at = Date.UTC(2026, 0, 2, 12);
  const fire = { acqDate: '2026-01-02', acqTime: '1159' };
  const raw = JSON.stringify({ at, sources: [], fires: [fire, fire] });
  await writeFile('.gev-cache/firms.json', raw);
  let now = at + 1000;
  t.mock.method(Date, 'now', () => now);
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        'latitude,longitude,acq_date,acq_time,confidence,frp\n1,2,2026-01-02,1159,n,4',
      ),
  );
  const rename = t.mock.method(fsp, 'rename');
  const plugin = firmsProxy();
  let route;
  plugin.configureServer({
    middlewares: {
      use: (_, handler) => {
        route = handler;
      },
    },
  });
  assert.equal(JSON.parse((await ask(route)).body).count, 2);
  assert.deepEqual(await plugin.api.readLayerCount(), { at, count: 2 });
  assert.equal(await firmsProxy().api.readLayerCount(), null);
  assert.deepEqual(await fsp.readdir('.gev-cache'), ['firms.json']);
  assert.equal(rename.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);

  now = at + 30 * 60_000;
  const replies = await Promise.all([ask(route), ask(route)]);
  for (const reply of replies) {
    const body = JSON.parse(reply.body);
    assert.equal(body.fetchedAt, now);
    assert.equal(body.count, 3);
  }
  assert.equal(fetch.mock.callCount(), 3, 'one pass over the three sources');
  assert.deepEqual(
    rename.mock.calls.map(({ arguments: [, to] }) => path.basename(to)),
    ['firms.json', 'firms-count.json'],
  );
  const persistedFeed = JSON.parse(
    await fsp.readFile('.gev-cache/firms.json', 'utf8'),
  );
  assert.equal(
    persistedFeed.minutes,
    undefined,
    'only the summary stores minute buckets',
  );
  assert.deepEqual(await firmsProxy().api.readLayerCount(), {
    at: now,
    count: 3,
  });
});

test('FIRMS keeps the last durable count when a raw cache replacement fails', async (t) => {
  await cacheDir(t, { firmsKey: 'fixture' });
  const now = Date.UTC(2026, 0, 2, 12);
  const at = now - 60 * 60_000;
  const fire = { acqDate: '2026-01-02', acqTime: '1059' };
  const rawPath = '.gev-cache/firms.json';
  const raw = JSON.stringify({ at, sources: [], fires: [fire, fire] });
  await writeFile(rawPath, raw);
  await writeFile(
    '.gev-cache/firms-count.json',
    JSON.stringify({ at, minutes: [{ ...fire, count: 2 }] }),
  );
  t.mock.method(Date, 'now', () => now);
  const saveFile = fsp.writeFile;
  t.mock.method(fsp, 'writeFile', async (filename, ...args) => {
    if (path.basename(filename).startsWith('firms.json'))
      throw new Error('raw cache write failed');
    return saveFile(filename, ...args);
  });
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        'latitude,longitude,acq_date,acq_time,confidence,frp\n1,2,2026-01-02,1159,n,4',
      ),
  );
  const plugin = firmsProxy();
  let route;
  plugin.configureServer({
    middlewares: {
      use: (_, handler) => {
        route = handler;
      },
    },
  });
  const fresh = JSON.parse((await ask(route)).body);
  assert.equal(fresh.fetchedAt, now);
  assert.equal(fresh.count, 3);
  assert.deepEqual(await plugin.api.readLayerCount(), { at: now, count: 3 });
  assert.equal(await fsp.readFile(rawPath, 'utf8'), raw);
  assert.deepEqual(await firmsProxy().api.readLayerCount(), { at, count: 2 });
});

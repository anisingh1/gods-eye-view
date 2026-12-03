import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseTerrainPoints } from '../../../src/data/terrainHeightsProxy.js';
import {
  readResponseTextCapped,
  coalesceProxyRequest,
} from '../../../src/sources/httpBody.js';
import { makeRateLimiter, clientKey } from './rate-limit.js';

const source = ['terrain.js']
  .map((file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))
  .join('\n');
const detail = 'fixture-secret-token /internal/example <html>';

// Execute the production middleware with isolated upstreams and cache storage.
// Top-level function closing braces start in column zero in this module.
function extract(name) {
  const start = source.search(
    new RegExp(`(?:export )?(?:async )?function ${name}\\(`),
  );
  assert.ok(start >= 0, `${name} must exist`);
  const end = source.indexOf('\n}', start);
  return source.slice(start, end + 2).replace(/^export /, '');
}

function fixture(name, overrides = {}, preview = false) {
  const logs = [];
  const deps = {
    readResponseTextCapped,
    coalesceProxyRequest,
    // The rate-limited proxies reach for these; give them the real ones so a
    // fixture request is throttled exactly as production would be.
    makeRateLimiter,
    clientKey,
    // terrain.js gates cross-site requests first; fixture requests carry no
    // browser headers, so admit them like a loopback tool.
    admitSameSiteKeyless: () => false,
    path,
    process: { cwd: () => '/fixture', env: {} },
    fsp: {
      readFile: async () => {
        throw new Error('cache absent');
      },
      stat: async () => {
        throw new Error('cache absent');
      },
      mkdir: async () => {},
      writeFile: async () => {},
      rename: async () => {},
    },
    fetch: async () => {
      throw new Error(detail);
    },
    console: {
      warn: (...args) => logs.push(args.join(' ')),
      error: (...args) => logs.push(args.join(' ')),
    },
    setInterval: () => ({ unref() {} }),
    parseTerrainPoints: () => [[1, 2]],
    resolveTerrainHeightRequest: async () => {
      throw new Error(detail);
    },
    ...overrides,
  };
  const plugin = new Function(
    ...Object.keys(deps),
    `${extract(name)}\nreturn ${name}();`,
  )(...Object.values(deps));
  let middleware;
  // A plugin with several routes (CelesTrak: TLEs, then SATCAT) is tested on its first.
  plugin[preview ? 'configurePreviewServer' : 'configureServer']({
    middlewares: {
      use(_route, handler) {
        middleware ??= handler;
      },
    },
  });
  return {
    logs,
    async request(url = '/', method = 'GET') {
      const response = {
        headersSent: false,
        writeHead(status, headers) {
          Object.assign(this, { status, headers, headersSent: true });
        },
        end(body) {
          this.body = body;
        },
      };
      await middleware({ url, method }, response);
      assert.doesNotMatch(
        response.body,
        /fixture-secret-token|internal\/example|<html>/,
      );
      assert.doesNotMatch(
        logs.join('\n'),
        /fixture-secret-token|internal\/example|<html>/,
      );
      return response;
    },
  };
}

test('terrain unexpected failures hide details', async () => {
  const res = await fixture('terrainHeightsProxy').request('/?points=1,2');
  assert.equal(res.status, 500);
  assert.deepEqual(JSON.parse(res.body), {
    error: 'terrain heights proxy error',
  });
});

test('terrain validation and resolver outcomes remain intact', async () => {
  const invalid = await fixture('terrainHeightsProxy', {
    parseTerrainPoints: () => null,
  }).request();
  assert.equal(invalid.status, 400);
  const body = { results: [{ height: 12 }] };
  const app = fixture('terrainHeightsProxy', {
    resolveTerrainHeightRequest: async () => ({
      status: 200,
      body,
      upstreamError: new Error(detail),
    }),
  });
  const res = await app.request('/?points=1,2');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), body);
  assert.equal(app.logs.length, 1);
});

for (const preview of [false, true]) {
  test(`terrain server rejects out-of-range points before upstream resolution in ${preview ? 'preview' : 'development'}`, async () => {
    let calls = 0;
    const app = fixture(
      'terrainHeightsProxy',
      {
        parseTerrainPoints,
        resolveTerrainHeightRequest: async () => {
          calls++;
          return { status: 200, body: { results: [] } };
        },
      },
      preview,
    );
    for (const points of ['181,0', '-181,0', '0,91', '0,-91', '1,2;0,91']) {
      assert.equal(
        (await app.request('/?points=' + encodeURIComponent(points))).status,
        400,
      );
    }
    assert.equal(calls, 0);
    assert.equal((await app.request('/?points=-180,-90;180,90')).status, 200);
    assert.equal(calls, 1);
  });
}

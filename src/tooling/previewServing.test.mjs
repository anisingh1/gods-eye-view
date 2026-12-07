import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { build, createServer, preview } from 'vite';
import { localProviderPlugins } from '../../server/providers/local.js';
import { apiNotFoundPlugin } from '../../server/standalone/api-not-found.js';
import { makeFixtureRoot } from './fixtureRoot.mjs';

const nominatimStorageDir = await makeFixtureRoot('gev-preview-composition-');
test.after(() => rm(nominatimStorageDir, { recursive: true, force: true }));

test('data providers have both hooks; credential editing stays development-only', () => {
  const plugins = localProviderPlugins({ nominatimStorageDir });
  assert.equal(
    plugins.some(({ name }) => name === 'fire-perimeters'),
    false,
  );
  assert.ok(plugins.some(({ name }) => name === 'gnss-integrity'));
  assert.ok(plugins.some(({ name }) => name === 'ghostmaps'));
  for (const name of ['drone-airspace', 'military-installations-proxy'])
    assert.ok(!plugins.some((plugin) => plugin.name === name));
  assert.ok(!plugins.some(({ name }) => name === 'inaturalist'));
  assert.ok(!plugins.some(({ name }) => name === 'acartia'));
  for (const plugin of plugins) {
    if (plugin.name === 'gev-key-setup') {
      assert.equal(plugin.configurePreviewServer, undefined);
      assert.equal(
        plugin.apply({}, { command: 'serve', isPreview: true }),
        false,
      );
      assert.equal(
        plugin.apply({}, { command: 'serve', isPreview: false }),
        true,
      );
      continue;
    }
    assert.equal(typeof plugin.configureServer, 'function', plugin.name);
    assert.equal(typeof plugin.configurePreviewServer, 'function', plugin.name);
  }
});

test('real dev and built-preview servers serve provider JSON and terminate unknown APIs', async (t) => {
  // Physical path: Vite's root and the files written under it must agree on one
  // spelling, and macOS reaches the temp directory through a symlink.
  const root = await makeFixtureRoot('gev-preview-');
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    path.join(root, 'index.html'),
    '<!doctype html><title>Preview fixture</title><p>Built application</p>',
  );
  for (const [name, value] of Object.entries({
    FIRMS_MAP_KEY: '',
    CAMS_ADS_API_KEY: '',
    EARTHDATA_TOKEN: '',
    FIRMS_API_KEY: '',
    TOMTOM_API_KEY: '',
    GOOGLE_MAPS_API_KEY: '',
    GOOGLE_MAPS_SERVER_API_KEY: '',
    MAPILLARY_CLIENT_TOKEN: '',
    OPENAI_API_KEY: '',
  })) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    });
  }
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (raw, options) => {
    const url = new URL(raw);
    if (url.hostname === '127.0.0.1') return nativeFetch(raw, options);
    assert.fail(`Unexpected upstream request: ${url.origin}`);
  });
  const base = {
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
  };
  await build(base);
  for (const isPreview of [false, true]) {
    const config = {
      ...base,
      plugins: [
        ...localProviderPlugins({ nominatimStorageDir }),
        apiNotFoundPlugin(),
      ],
      server: { host: '127.0.0.1', port: 0, hmr: false },
      preview: { host: '127.0.0.1', port: 0 },
    };
    const server = isPreview
      ? await preview(config)
      : await createServer(config);
    if (!isPreview) await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      for (const [route, status] of [
        ['/api/flights', 404],
        ['/api/military', 404],
        ['/api/adsbdb/type/invalid', 404],
        ['/api/firms/status', 200],
        ['/api/fire-perimeters/inciweb/publication/invalid', 404],
        ['/api/gnss-integrity?lat=invalid', 400],
        ['/api/ghostmaps/unknown', 404],
        ['/api/inaturalist/observations', 404],
        ['/api/inaturalist/grid', 404],
        ['/api/acartia/sightings', 404],
        ['/api/terrain/heights?points=invalid', 400],
        ['/api/overpass', 405],
        ['/api/overpass/status', 200],
        ['/api/cctv/sources', 404],
        ['/api/layer-counts', 200],
        ['/api/gbfs/', 404],
        ['/api/celestrak/invalid!', 404],
        ['/api/tomtom/status', 200],
        // The Street Level QA gate intercepts these in the browser; this is
        // the check that the real servers register them.
        ['/api/mapillary/status', 200],
        ['/api/mapillary/tiles/coverage/14/1/2', 503],
        ['/api/radio/unknown', 404],
        ['/api/library/catalog', 200],
        ['/api/library/status/nasa-black-marble', 200],
        ['/api/library/tile/nasa-black-marble/0/0/0', 503],
        ['/api/library/tile/gvp-holocene-volcanoes/0/0/0', 404],
        ['/api/setup/status', isPreview ? 404 : 200],
        ['/api/setup/update', 404],
        ['/api/does-not-exist', 404],
        ['/api', 404],
      ]) {
        const response = await fetch(origin + route);
        assert.equal(
          response.status,
          status,
          `${isPreview ? 'preview' : 'dev'} ${route}`,
        );
        assert.match(
          response.headers.get('content-type'),
          /application\/json/,
          route,
        );
        const body = await response.json();
        if (route === '/api/library/status/nasa-black-marble') {
          assert.equal(body.state, 'key-required');
          assert.equal(body.mapReady, undefined);
        }
        if (route === '/api/layer-counts') {
          assert.ok(Array.isArray(body.counts), route);
          assert.equal(response.headers.get('cache-control'), 'no-store');
        }
        if (route === '/api/mapillary/status')
          assert.deepEqual(body, { configured: false }, route);
        if (route.startsWith('/api/mapillary/tiles'))
          assert.deepEqual(body, { error: 'no_key', keyRequired: true }, route);
        if (
          route === '/api/does-not-exist' ||
          (isPreview && route.startsWith('/api/setup'))
        ) {
          assert.deepEqual(body, { error: 'Unknown API route' });
          assert.equal(response.headers.get('cache-control'), 'no-store');
        }
      }
      if (isPreview) {
        const write = await fetch(origin + '/api/setup/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ GOOGLE_MAPS_API_KEY: 'must-not-save' }),
        });
        assert.equal(write.status, 404);
        assert.deepEqual(await write.json(), { error: 'Unknown API route' });
      }
      for (const route of ['/', '/application-route', '/apiary']) {
        const response = await fetch(origin + route);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /text\/html/);
        assert.match(await response.text(), /Built application/);
      }
    } finally {
      await server.close();
    }
  }
});

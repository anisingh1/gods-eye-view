import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { providerFor } from './imagery.js';
import { createWorldTerrain, createKeylessTerrain } from './mapTerrain.js';
import { createDefaultMapSources } from '../../maps/defaultSources.js';
import { MAP_STACKS } from '../../maps/catalog.js';
import { mapEngine } from '../../maps/engine.js';
import { cesiumMapEngine } from './mapEngine.js';

test('loading the Cesium map engine provides it to the map stacks', () => {
  assert.equal(mapEngine(), cesiumMapEngine);
});

test('Esri defers excess tiles without changing detail or global scheduler limits', async (t) => {
  const pending = [];
  const original = {
    maximumLevel: 23,
    requestImage: () =>
      new Promise((resolve, reject) => pending.push({ resolve, reject })),
  };
  const limits = [
    Cesium.RequestScheduler.maximumRequests,
    Cesium.RequestScheduler.maximumRequestsPerServer,
  ];
  t.mock.method(
    Cesium.ArcGisMapServerImageryProvider,
    'fromUrl',
    async () => original,
  );
  const provider = await cesiumMapEngine.imagery.esri();
  const requests = Array.from({ length: 40 }, (_, x) =>
    provider.requestImage(x, 0, 16, new Cesium.Request()),
  );
  assert.equal(pending.length, 8);
  assert.equal(requests.filter(Boolean).length, 8);
  assert.equal(provider.maximumLevel, 23);
  pending[0].reject(new Error('request failed'));
  await assert.rejects(requests[0], /request failed/);
  const retry = provider.requestImage(8, 0, 16, new Cesium.Request());
  assert.ok(retry, 'failure releases the slot instead of leaking capacity');
  for (const job of pending) job.resolve({});
  await Promise.all([...requests.slice(1).filter(Boolean), retry]);
  assert.deepEqual(limits, [
    Cesium.RequestScheduler.maximumRequests,
    Cesium.RequestScheduler.maximumRequestsPerServer,
  ]);
});

test('world terrain bounds concurrent tile requests and retries deferred work', async (t) => {
  const pending = [];
  const original = {
    requestTileGeometry: () => new Promise((resolve) => pending.push(resolve)),
  };
  t.mock.method(Cesium.IonResource, 'fromAssetId', async () => ({}));
  t.mock.method(Cesium.CesiumTerrainProvider, 'fromUrl', async () => original);
  const { provider } = await createWorldTerrain('fixture');
  const requests = Array.from({ length: 40 }, (_, x) =>
    provider.requestTileGeometry(x, 0, 13),
  );
  assert.equal(pending.length, 8);
  assert.equal(requests.filter(Boolean).length, 8);
  pending[0]({});
  await requests[0];
  const retry = provider.requestTileGeometry(8, 0, 13);
  assert.ok(retry);
  for (const resolve of pending) resolve({});
  await Promise.all([...requests.filter(Boolean), retry]);
});

test('street basemaps require their own keys and preserve the keyless default', async () => {
  const keyless = createDefaultMapSources();
  for (const [id, variable] of [['maptiler-streets', 'MAPTILER_API_KEY']]) {
    const source = keyless.sources.find(
      ({ descriptor }) => descriptor.id === id,
    );
    assert.equal(source?.available, false);
    assert.match(source.unavailableReason(), new RegExp(variable));
  }
  assert.equal(keyless.defaultId, 'esri-imagery');
  const keyed = createDefaultMapSources({
    maptilerApiKey: ' fixture&key ',
    engine: cesiumMapEngine,
  });
  const maptiler = keyed.sources.find(
    ({ descriptor }) => descriptor.id === 'maptiler-streets',
  );
  assert.equal(maptiler.available, true);
  const provider = await maptiler.imagery();
  assert.equal(typeof provider.requestImage, 'function');
  assert.equal(typeof provider.destroy, 'function');
  assert.equal(provider.tileWidth, 256);
  assert.equal(provider.tileHeight, 256);
  assert.equal(provider.maximumLevel, 20);
  provider.destroy();
  assert.equal(provider.isDestroyed(), true);
  assert.throws(
    () => cesiumMapEngine.imagery.maptiler('  '),
    /MAPTILER_API_KEY/,
  );
});

test('only retained maps are registered and retired world imagery cannot acquire a provider', (t) => {
  assert.deepEqual(
    MAP_STACKS.map((stack) => stack.id),
    ['photoreal', 'esri-imagery', 'maptiler-streets'],
  );
  assert.equal(cesiumMapEngine.imagery.osm, undefined);
  assert.equal(cesiumMapEngine.imagery.tomtom, undefined);
  const esri = createDefaultMapSources().sources.find(
    ({ descriptor }) => descriptor.id === 'esri-imagery',
  );
  assert.equal(esri.constructionFallback, undefined);
  assert.equal(esri.tileFailureFallback, undefined);
  t.mock.method(Cesium.BingMapsImageryProvider, 'fromUrl', () =>
    assert.fail('Bing is retired'),
  );
  t.mock.method(Cesium.IonImageryProvider, 'fromAssetId', () =>
    assert.fail('Ion world imagery is retired'),
  );
  assert.throws(
    () => providerFor({ kind: 'world', worldStyle: 'aerial' }),
    /Unknown imagery kind/,
  );
  assert.throws(
    () => providerFor({ kind: 'world', worldStyle: 'aerialLabels' }),
    /Unknown imagery kind/,
  );
});

test('native MapTiler switches suppress ancestor preloading and restore it on removal', () => {
  const provider = cesiumMapEngine.imagery.maptiler('fixture');
  const viewer = {
    scene: { globe: { preloadAncestors: true } },
    imageryLayers: new Cesium.ImageryLayerCollection(),
  };
  const layer = cesiumMapEngine.createImageryLayer(provider);
  try {
    cesiumMapEngine.addImageryLayer(viewer, layer, 0);
    assert.equal(viewer.imageryLayers.length, 2);
    assert.equal(viewer.imageryLayers.get(0).imageryProvider.maximumLevel, 0);
    assert.equal(viewer.imageryLayers.get(0).imageryProvider.tileWidth, 512);
    assert.equal(viewer.imageryLayers.get(1), layer);
    assert.equal(viewer.scene.globe.preloadAncestors, false);
    cesiumMapEngine.removeImageryLayer(viewer, layer);
    assert.equal(viewer.imageryLayers.length, 0);
    assert.equal(viewer.scene.globe.preloadAncestors, true);
  } finally {
    if (!layer.isDestroyed()) cesiumMapEngine.removeImageryLayer(viewer, layer);
    provider.destroy();
  }
});

test('Esri uses Re:Earth without keys and preserves ion terrain when configured', async () => {
  const originalTerrain = Cesium.CesiumTerrainProvider.fromUrl;
  const originalResource = Cesium.IonResource.fromAssetId;
  const calls = [];
  try {
    Cesium.CesiumTerrainProvider.fromUrl = async (resource) => {
      calls.push(resource);
      return { resource };
    };
    Cesium.IonResource.fromAssetId = async () =>
      assert.fail('keyless mode must not acquire ion terrain');
    const keyless = createDefaultMapSources();
    const esri = keyless.sources.find(
      ({ descriptor }) => descriptor.id === 'esri-imagery',
    );
    assert.equal(esri.available, true);
    assert.equal(esri.terrain.id, 'keyless');
    await esri.terrain.create();
    // A Resource, not a bare URL: the retry policy rides on it (terrainRetry.js).
    assert.equal(calls.length, 1);
    assert.ok(calls[0] instanceof Cesium.Resource);
    assert.equal(
      calls[0].url,
      'https://terrain.reearth.land/cesium-mesh/ellipsoid',
    );
    assert.equal(calls[0].retryAttempts, 3);
    assert.equal(typeof calls[0].retryCallback, 'function');
    assert.equal(
      keyless.sources.find(({ descriptor }) => descriptor.id === 'photoreal')
        .available,
      false,
    );
    for (const credentials of [
      { googleApiKey: 'test-key' },
      { cesiumToken: 'test-token' },
    ]) {
      const keyed = createDefaultMapSources({
        ...credentials,
        googleTileset: { show: true },
      });
      assert.equal(
        keyed.sources.find(({ descriptor }) => descriptor.id === 'photoreal')
          .available,
        true,
      );
      assert.equal(
        keyed.sources.find(({ descriptor }) => descriptor.id === 'esri-imagery')
          .terrain.id,
        credentials.cesiumToken ? 'world' : 'keyless',
      );
      const failedTileset = createDefaultMapSources(credentials);
      assert.equal(
        failedTileset.sources.find(
          ({ descriptor }) => descriptor.id === 'photoreal',
        ).available,
        false,
      );
    }
  } finally {
    Cesium.CesiumTerrainProvider.fromUrl = originalTerrain;
    Cesium.IonResource.fromAssetId = originalResource;
  }
});

test('terrain passes its own ion token without relying on SDK defaults', async () => {
  const originalResource = Cesium.IonResource.fromAssetId;
  const originalTerrain = Cesium.CesiumTerrainProvider.fromUrl;
  const calls = [];
  const defaultToken = Cesium.Ion.defaultAccessToken;
  try {
    Cesium.IonResource.fromAssetId = async (id, options) => {
      calls.push({ kind: 'resource', id, options });
      return { id };
    };
    Cesium.CesiumTerrainProvider.fromUrl = async (resource, options) => {
      calls.push({ kind: 'terrain', resource, options });
      return { id: 'terrain' };
    };
    const result = await createWorldTerrain('terrain-token');
    assert.equal(calls[0].options.accessToken, 'terrain-token');
    assert.equal(calls[0].id, 1);
    assert.equal(calls[1].options.requestVertexNormals, true);
    assert.equal(result.provider.id, 'terrain');
    assert.equal(Cesium.Ion.defaultAccessToken, defaultToken);
  } finally {
    Cesium.IonResource.fromAssetId = originalResource;
    Cesium.CesiumTerrainProvider.fromUrl = originalTerrain;
  }
});

test('cancellation after ion metadata prevents terrain construction', async () => {
  const originalResource = Cesium.IonResource.fromAssetId;
  const originalTerrain = Cesium.CesiumTerrainProvider.fromUrl;
  const controller = new AbortController();
  try {
    Cesium.IonResource.fromAssetId = async () => {
      controller.abort();
      return {};
    };
    Cesium.CesiumTerrainProvider.fromUrl = () =>
      assert.fail('cancelled terrain construction');
    await assert.rejects(
      createWorldTerrain('test-token', { signal: controller.signal }),
      { name: 'AbortError' },
    );
  } finally {
    Cesium.IonResource.fromAssetId = originalResource;
    Cesium.CesiumTerrainProvider.fromUrl = originalTerrain;
  }
});

test('credentialed source factories reject an omitted token instead of consuming an SDK default', async () => {
  await assert.rejects(createWorldTerrain(' '), /explicit ion token/);
});

test('both Google 3D routes keep tiles drawing while draped imagery loads', async () => {
  const { createGoogleDirectTileset, createGoogleIonTileset } =
    await import('./google3d.js');
  const calls = [];
  const sdk = {
    createGooglePhotorealistic3DTileset: async (...args) => {
      calls.push(args);
      return 'direct';
    },
    IonResource: { fromAssetId: async (id, options) => ({ id, ...options }) },
    Cesium3DTileset: {
      fromUrl: async (...args) => {
        calls.push(args);
        return 'ion';
      },
    },
  };
  assert.equal(await createGoogleDirectTileset(sdk, 'key'), 'direct');
  assert.equal(await createGoogleIonTileset(sdk, 'token'), 'ion');
  assert.deepEqual(calls[0], [
    { key: 'key', onlyUsingWithGoogleGeocoder: true },
    {
      cacheBytes: 1536 * 1024 * 1024,
      maximumCacheOverflowBytes: 1024 * 1024 * 1024,
      asynchronouslyLoadImagery: true,
      enableCollision: true,
      showCreditsOnScreen: true,
    },
  ]);
  assert.equal(calls[1][0].id, 2275207);
  assert.equal(calls[1][0].accessToken, 'token');
  assert.equal(calls[1][1].asynchronouslyLoadImagery, true);
  assert.equal(calls[1][1].enableCollision, true);
  assert.equal(calls[1][1].showCreditsOnScreen, true);
});

test('unreachable keyless terrain falls back to flat terrain marked as a fallback', async (t) => {
  t.mock.method(Cesium.CesiumTerrainProvider, 'fromUrl', async () => {
    throw new Error('layer.json unreachable');
  });
  t.mock.method(console, 'warn', () => {});
  const result = await createKeylessTerrain();
  assert.ok(result.provider instanceof Cesium.EllipsoidTerrainProvider);
  assert.equal(result.fallback, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createStandaloneLayerSources } from './layerSources.js';

test('traffic retains its local OpenFreeMap lifetime without an installation source', () => {
  const mapTiles = [];
  const mapTileOptions = [];
  const sources = createStandaloneLayerSources(
    {},
    {
      createMapTiles(options) {
        mapTileOptions.push(options);
        const source = {
          clears: 0,
          clear() {
            this.clears++;
          },
          getMetadata: async () => ({
            template:
              'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf',
          }),
          fetchBounds: async () => ({ tiles: [], loadedTiles: [] }),
        };
        mapTiles.push(source);
        return source;
      },
    },
  );

  assert.equal(mapTiles.length, 1);
  assert.equal(sources.installations, undefined);
  const decoded = { roads: ['road'], military: ['site'] };
  assert.deepEqual(mapTileOptions[0].selectDecoded(decoded), {
    roads: ['road'],
  });
  sources.traffic.resetFlowTileCache();
  assert.deepEqual(
    mapTiles.map((source) => source.clears),
    [1],
    'traffic reset still clears its own cache',
  );
});

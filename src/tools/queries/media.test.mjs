import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCatalog, coreTools } from '../index.js';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('radio stations match area and every search term', async () => {
  const radio = {
    async getDirectory() {
      return {
        stations: [
          {
            id: 'a',
            name: 'KUTX',
            lat: 30.28,
            lon: -97.74,
            country: 'United States',
            state: 'Texas',
            tags: ['music', 'indie'],
            languages: ['english'],
            codec: 'MP3',
            bitrate: 128,
            streamUrl: 'https://example.org/kutx.mp3',
            homepage: 'https://kutx.org',
          },
          {
            id: 'b',
            name: 'KMFA Classical',
            lat: 30.3,
            lon: -97.7,
            country: 'United States',
            state: 'Texas',
            tags: ['classical'],
            languages: ['english'],
            codec: 'AAC',
            bitrate: null,
            streamUrl: 'https://example.org/kmfa.aac',
          },
          {
            id: 'c',
            name: 'Jazz Oslo',
            lat: 59.9,
            lon: 10.7,
            country: 'Norway',
            tags: ['jazz'],
            languages: ['norwegian'],
          },
        ],
      };
    },
  };
  const catalog = composeCatalog({ tools: coreTools, services: { radio } });
  const nearby = await catalog.call('find_radio_stations', {
    area: { lat: 30.27, lon: -97.74, radius_km: 20 },
  });
  assert.deepEqual(
    nearby.data.rows.map((row) => row.id),
    ['a', 'b'],
  );
  assert.equal(nearby.data.rows[0].stream_url, 'https://example.org/kutx.mp3');
  const jazz = await catalog.call('find_radio_stations', {
    query: 'jazz norwegian',
  });
  assert.equal(
    jazz.summary,
    '1 radio station matching "jazz norwegian" (from a directory of 3 popular stations).',
  );
  assert.equal(jazz.data.directory_size, 3);
  assert.equal(jazz.data.stale, false);
  assert.equal(jazz.data.rows[0].distance_km, undefined);
  const classicalTexas = await catalog.call('find_radio_stations', {
    query: 'classical texas',
    area: { lat: 30.27, lon: -97.74, radius_km: 20 },
  });
  assert.deepEqual(
    classicalTexas.data.rows.map((row) => row.id),
    ['b'],
  );
  assert.equal(classicalTexas.data.rows[0].bitrate_kbps, null);
  await assert.rejects(
    catalog.call('find_radio_stations', {}),
    /area, a query or both/,
  );
});

test('malformed image results are a programming error', async () => {
  const { defineTool } = await import('../catalog.js');
  const bad = defineTool({
    name: 'bad_image',
    title: 'Bad',
    description: 'Returns a malformed image.',
    inputSchema: { type: 'object' },
    run: async () => ({
      summary: 'x',
      data: {},
      images: [{ mimeType: 'image/png' }],
    }),
  });
  await assert.rejects(
    composeCatalog({ tools: [bad] }).call('bad_image'),
    /malformed images/,
  );
});

test('a stale or degraded radio directory is reported', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      radio: {
        getDirectory: async () => ({
          stations: [],
          stale: true,
          degraded: true,
        }),
      },
    },
  });
  const result = await catalog.call('find_radio_stations', { query: 'jazz' });
  assert.match(
    result.summary,
    /the directory may be stale; the directory is incomplete right now\)\.$/,
  );
  assert.equal(result.data.degraded, true);
});

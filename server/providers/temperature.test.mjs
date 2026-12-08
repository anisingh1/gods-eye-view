import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { temperatureProxy } from './temperature.js';
import {
  decodeTemperatureTile,
  temperatureTileBounds,
  sampleTemperatureTile,
} from '../../src/sources/temperatureTiles.js';
import {
  createFieldScale,
  fieldColor,
} from '../../src/sources/weatherPalette.js';

const now = () => Date.parse('2026-12-08T16:00:00Z');
function install(options) {
  let handler;
  temperatureProxy({ now, ...options }).configureServer({
    middlewares: {
      use(route, callback) {
        assert.equal(route, '/api/temperature');
        handler = callback;
      },
    },
  });
  return async (url, method = 'GET') => {
    const res = {
      writeHead(status, headers) {
        this.statusCode = status;
        this.headers = headers;
      },
      end(body) {
        this.body = body;
      },
      setHeader() {},
    };
    await handler(
      {
        url,
        method,
        headers: { host: 'localhost' },
        socket: { remoteAddress: '127.0.0.1' },
      },
      res,
    );
    return res;
  };
}
test('native IFS detail is single-flight, same-time and delivers matching opaque color and numeric tiles', async () => {
  let indexes = 0,
    ranges = 0,
    decodes = 0;
  const request = install({
    fetchImpl: async (url, options) => {
      assert.match(
        url,
        /20261208\/06z\/ifs\/0p1\/oper\/20261208060000-9h-oper-fc-sfc\./,
      );
      if (url.endsWith('.index')) {
        indexes++;
        return new Response('{"param":"2t","_offset":20,"_length":2}');
      }
      ranges++;
      assert.equal(options.headers.Range, 'bytes=20-21');
      return new Response(Uint8Array.of(1, 2), { status: 206 });
    },
    decodeImpl: async () => {
      decodes++;
      return {
        nx: 3600,
        ny: 1801,
        lo1: 0,
        la1: 90,
        dx: 0.1,
        dy: 0.1,
        values: new Float32Array(3600 * 1801).fill(17),
      };
    },
  });
  const [a, b] = await Promise.all([
    request('/manifest?cycle=2026120806&step=9'),
    request('/manifest?cycle=2026120806&step=9'),
  ]);
  assert.equal(a.statusCode, 200);
  assert.equal(a.body, b.body);
  assert.deepEqual([indexes, ranges, decodes], [1, 1, 1]);
  const manifest = JSON.parse(a.body);
  assert.equal(manifest.resolution, 0.1);
  assert.equal(manifest.runIso, '2026-12-08T06:00:00.000Z');
  assert.equal(manifest.validIso, '2026-12-08T15:00:00.000Z');
  const url = `/tiles/${manifest.id}/4/22/5.png`;
  const [png, packed] = await Promise.all([
    request(url),
    request(`${url}?samples=1`),
  ]);
  assert.equal(png.statusCode, 200);
  assert.equal(png.headers['Content-Type'], 'image/png');
  assert.equal(packed.statusCode, 200);
  const data = decodeTemperatureTile(Uint8Array.from(packed.body).buffer);
  assert.deepEqual(Buffer.from(data.image), png.body);
  assert.equal(
    sampleTemperatureTile(
      data.values,
      temperatureTileBounds(4, 22, 5),
      28.6,
      77.2,
    ),
    17,
  );
  const decoded = await sharp(png.body)
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(decoded.info.width, 256);
  assert.equal(decoded.info.height, 256);
  assert.deepEqual(
    [...decoded.data.subarray(0, 4)],
    [...fieldColor(17, createFieldScale('temperature')).slice(0, 3), 255],
  );
  assert.equal(
    (await request(`/tiles/${manifest.id}/4/32/5.png`)).statusCode,
    400,
  );
  const corrupt = packed.body.slice();
  corrupt.writeFloatLE(NaN, 16);
  assert.throws(
    () => decodeTemperatureTile(Uint8Array.from(corrupt).buffer),
    /value/,
  );
});
test('invalid requests and unpublished detail never masquerade as successful forecasts', async () => {
  let calls = 0;
  const request = install({
    fetchImpl: async () => {
      calls++;
      return new Response('Not published', { status: 404 });
    },
    decodeImpl: async () => {
      assert.fail('unpublished data must not decode');
    },
  });
  for (const url of [
    '/manifest?cycle=2026023106&step=9',
    '/manifest?cycle=2026120818&step=0',
    '/manifest?cycle=2026120806&step=150',
    '/manifest?cycle=2026120806&step=1',
    '/manifest?cycle=2026120806',
    '/manifest?cycle=2026120806&step=',
  ])
    assert.equal((await request(url)).statusCode, 400);
  assert.equal(
    (await request('/manifest?cycle=2026120806&step=9', 'POST')).statusCode,
    405,
  );
  assert.equal(calls, 0);
  assert.equal(
    (await request('/manifest?cycle=2026120806&step=9')).statusCode,
    503,
  );
  assert.equal(
    (await request('/manifest?cycle=2026120806&step=9')).statusCode,
    503,
  );
  assert.equal(calls, 1, 'unpublished detail backs off');
  assert.equal(
    (await request('/tiles/ifs-2026120806-f9-0p1/0/0/0.png')).statusCode,
    404,
  );
});

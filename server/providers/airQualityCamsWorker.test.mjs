import assert from 'node:assert/strict';
import test from 'node:test';
import { camsGribFixture } from './airQualityCamsFixtures.mjs';
import { decodeCamsArchive, gribMessages } from './airQualityCamsWorker.js';
import { bakeCamsInWorker } from './airQualityCams.js';

const RUN = '2026-11-20T00:00:00.000Z';

test('ecCodes decodes native 0.4-degree PM geometry, units, run and steps without resampling', async () => {
  const bytes = camsGribFixture(RUN, { width: 900, height: 2, step: 0.4 });
  const result = await decodeCamsArchive(bytes, RUN);
  assert.equal(result.manifest.global.width, 900);
  assert.equal(result.manifest.global.height, 2);
  assert.equal(result.manifest.global.step, 0.4);
  assert.match(result.manifest.sourceShort, /PM-derived AQI/);
  assert.equal(result.steps[0].grids.pm25[0] / result.manifest.scale.pm25, 16);
  assert.equal(result.steps[0].grids.pm10[0] / result.manifest.scale.pm10, 10);
  assert.equal(result.steps[0].grids.aqi[0], 47);
  assert.equal(result.steps.at(-1).grids.aqi[0], 64);
});

test('malformed GRIB lengths, excessive messages and incompatible run dates are rejected', async () => {
  const bytes = camsGribFixture(RUN);
  assert.equal(gribMessages(bytes).length, 36);
  assert.throws(() => gribMessages(bytes.subarray(0, -1)), /Malformed/);
  assert.throws(() => gribMessages(Buffer.concat([bytes, bytes])), /too many/);
  await assert.rejects(
    decodeCamsArchive(bytes, '2026-11-22T00:00:00.000Z'),
    /requested run/,
  );
});

test('the worker produces little-endian field bytes and stops on cancellation or invalid input', async () => {
  const controller = new AbortController();
  const result = await bakeCamsInWorker(
    camsGribFixture(RUN),
    RUN,
    controller.signal,
  );
  assert.equal(Buffer.from(result.steps[0].grids.pm25).readUInt16LE(0), 320);
  assert.equal(Buffer.from(result.steps[0].grids.aqi).readUInt16LE(0), 47);
  await assert.rejects(
    bakeCamsInWorker(Buffer.from('invalid'), RUN, controller.signal),
    /decode_failed/,
  );
  controller.abort();
  await assert.rejects(
    bakeCamsInWorker(camsGribFixture(RUN), RUN, controller.signal),
    /cancelled/,
  );
});

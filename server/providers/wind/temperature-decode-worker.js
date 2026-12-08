import { parentPort } from 'node:worker_threads';
import { decodeWindGribMessage } from './decode.js';

parentPort.on('message', async ({ id, bytes }) => {
  try {
    const raw = await decodeWindGribMessage(bytes, { maxPoints: 6_500_000 });
    if (
      raw.units !== 'K' ||
      raw.shortName !== '2t' ||
      raw.level !== 2 ||
      raw.ni !== 3600 ||
      raw.nj !== 1801 ||
      Math.abs(raw.di - 0.1) > 1e-6 ||
      Math.abs(raw.dj - 0.1) > 1e-6 ||
      Math.abs(raw.la1 - 90) > 1e-6
    )
      throw new Error(
        'Unexpected ECMWF 0.1-degree temperature geometry or units',
      );
    const values = Float32Array.from(raw.values, (value) => value - 273.15);
    if (
      !values.every(
        (value) => Number.isFinite(value) && value >= -150 && value <= 80,
      )
    )
      throw new Error('Invalid ECMWF temperature values');
    const field = {
      nx: raw.ni,
      ny: raw.nj,
      lo1: raw.lo1,
      la1: raw.la1,
      dx: raw.di,
      dy: raw.dj,
      values,
    };
    parentPort.postMessage({ id, field }, [values.buffer]);
  } catch (error) {
    parentPort.postMessage({ id, error: String(error.message) });
  }
});

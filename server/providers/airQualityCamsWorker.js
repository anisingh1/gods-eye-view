import { parentPort, workerData } from 'node:worker_threads';
import { createEccodes } from '@meri-imperiumi/eccodes-wasm';
import { bakeCamsPmField } from './airQualityCamsGrid.js';

/** Parse GRIB1/2 boundaries without searching inside packed field data. */
export function gribMessages(bytes) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const messages = [];
  for (let offset = 0; offset < data.length;) {
    if (
      offset + 16 > data.length ||
      data.toString('ascii', offset, offset + 4) !== 'GRIB'
    )
      throw new Error('Malformed CAMS GRIB archive');
    const edition = data[offset + 7];
    const length =
      edition === 1
        ? data.readUIntBE(offset + 4, 3)
        : edition === 2
          ? Number(data.readBigUInt64BE(offset + 8))
          : NaN;
    if (
      !Number.isInteger(length) ||
      length < 16 ||
      length > 8 * 1024 * 1024 ||
      offset + length > data.length ||
      data.toString('ascii', offset + length - 4, offset + length) !== '7777'
    )
      throw new Error('Malformed CAMS GRIB message');
    if (messages.length >= 36)
      throw new Error('CAMS GRIB archive has too many fields');
    messages.push(data.subarray(offset, offset + length));
    offset += length;
  }
  return messages;
}

export async function decodeCamsArchive(bytes, run, module = null) {
  const eccodes = module ?? (await createEccodes());
  const decoded = [];
  for (const message of gribMessages(bytes)) {
    let handle;
    try {
      eccodes.writeFile('/gev-cams.grib', message);
      handle = eccodes.openGrib('/gev-cams.grib');
      const shortName = handle.getString('shortName');
      const id =
        shortName === 'pm2p5' ? 'pm25' : shortName === 'pm10' ? 'pm10' : null;
      if (
        !id ||
        handle.getString('typeOfLevel') !== 'surface' ||
        handle.getString('stepType') !== 'instant' ||
        !['kg m**-3', 'kg m-3'].includes(handle.getString('units')) ||
        handle.getString('gridType') !== 'regular_ll'
      )
        throw new Error('Unexpected CAMS surface PM field');
      for (const flag of [
        'iScansNegatively',
        'jScansPositively',
        'jPointsAreConsecutive',
        'alternativeRowScanning',
      ])
        if (handle.getLong(flag) !== 0)
          throw new Error('Unsupported CAMS GRIB scan order');
      const width = handle.getLong('Ni'),
        height = handle.getLong('Nj');
      const step = handle.getDouble('iDirectionIncrementInDegrees');
      if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 2 ||
        height < 2 ||
        width * height > 1_000_000 ||
        Math.abs(step - handle.getDouble('jDirectionIncrementInDegrees')) > 1e-6
      )
        throw new Error('Invalid CAMS native grid');
      const date = String(handle.getLong('dataDate'));
      const time = handle.getLong('dataTime');
      const baseMs = Date.UTC(
        Number(date.slice(0, 4)),
        Number(date.slice(4, 6)) - 1,
        Number(date.slice(6)),
        Math.floor(time / 100),
        time % 100,
      );
      const source = handle.getDoubleArray('values');
      if (source.length !== width * height)
        throw new Error('Invalid CAMS grid length');
      const missing = handle.getDouble('missingValue');
      const values = new Float32Array(source.length);
      for (let i = 0; i < source.length; i++)
        values[i] =
          Number.isFinite(source[i]) && source[i] >= 0 && source[i] !== missing
            ? source[i] * 1e9
            : NaN;
      decoded.push({
        id,
        baseMs,
        hour: handle.getLong('step'),
        values,
        region: {
          width,
          height,
          step,
          wrap: true,
          lon0: handle.getDouble('longitudeOfFirstGridPointInDegrees'),
          lat0: handle.getDouble('latitudeOfFirstGridPointInDegrees'),
        },
      });
    } finally {
      handle?.delete();
      eccodes.writeFile('/gev-cams.grib', new Uint8Array(0));
    }
  }
  return bakeCamsPmField(decoded, run);
}

if (parentPort) {
  try {
    const result = await decodeCamsArchive(workerData.bytes, workerData.run);
    const encoded = new Map();
    for (const step of result.steps)
      for (const [id, values] of Object.entries(step.grids)) {
        if (!encoded.has(values)) {
          const bytes = new Uint8Array(values.length * 2);
          const view = new DataView(bytes.buffer);
          for (let i = 0; i < values.length; i++)
            view.setUint16(i * 2, values[i], true);
          encoded.set(values, bytes);
        }
        step.grids[id] = encoded.get(values);
      }
    parentPort.postMessage({ result }, [
      ...new Set([...encoded.values()].map((bytes) => bytes.buffer)),
    ]);
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
}

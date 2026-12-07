import { CAMS_STEPS } from './airQualityCamsGrid.js';

/** A regular latitude/longitude GRIB1 archive with ECMWF table-210 PM fields. */
export function camsGribFixture(
  run,
  { step = 20, width = 18, height = 10 } = {},
) {
  const messages = [];
  for (const days of [-1, 0])
    for (const hour of CAMS_STEPS)
      for (const [parameter, value] of [
        [73, days === -1 ? 8 : 16],
        [74, 10],
      ]) {
        const date = new Date(Date.parse(run) + days * 86400_000);
        const pds = Buffer.alloc(28);
        pds.writeUIntBE(28, 0, 3);
        pds[3] = 210;
        pds[4] = 98;
        pds[5] = 125;
        pds[6] = 255;
        pds[7] = 128;
        pds[8] = parameter;
        pds[9] = 1;
        pds[12] = date.getUTCFullYear() % 100;
        pds[13] = date.getUTCMonth() + 1;
        pds[14] = date.getUTCDate();
        pds[15] = date.getUTCHours();
        pds[17] = 1;
        pds[18] = hour;
        pds[24] = Math.floor((date.getUTCFullYear() - 1) / 100) + 1;
        pds.writeUInt16BE(9, 26);
        const gds = Buffer.alloc(32);
        gds.writeUIntBE(32, 0, 3);
        gds[4] = 255;
        gds.writeUInt16BE(width, 6);
        gds.writeUInt16BE(height, 8);
        const north = Math.min(90, step * (height - 1));
        const south = north - step * (height - 1);
        gds.writeUIntBE(Math.round(north * 1000), 10, 3);
        gds[16] = 128;
        gds.writeUIntBE(
          (south < 0 ? 0x800000 : 0) | Math.round(Math.abs(south) * 1000),
          17,
          3,
        );
        gds.writeUIntBE(Math.round((width - 1) * step * 1000), 20, 3);
        gds.writeUInt16BE(Math.round(step * 1000), 23);
        gds.writeUInt16BE(Math.round(step * 1000), 25);
        const bds = Buffer.alloc(11 + width * height);
        bds.writeUIntBE(bds.length, 0, 3);
        bds[10] = 8;
        bds.fill(value, 11);
        const header = Buffer.from('GRIB\0\0\0\x01', 'binary');
        header.writeUIntBE(
          header.length + pds.length + gds.length + bds.length + 4,
          4,
          3,
        );
        messages.push(
          Buffer.concat([header, pds, gds, bds, Buffer.from('7777')]),
        );
      }
  return Buffer.concat(messages);
}

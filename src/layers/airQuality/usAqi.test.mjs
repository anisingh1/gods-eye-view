import test from 'node:test';
import assert from 'node:assert/strict';
import { usAqi, usAqiBand } from './usAqi.js';

test('breakpoints match the EPA table', () => {
  assert.equal(usAqi({ pm25: 9.0 }).index, 50);
  assert.equal(usAqi({ pm25: 35.4 }).index, 100);
  // The next row starts at 35.5 µg/m³ = 101 (EPA Table 6, Equation 1).
  assert.equal(usAqi({ pm25: 35.5 }).index, 101);
  assert.equal(usAqi({ o3: 70 * 1.963 }).index, 100);
  assert.equal(usAqi({ co: 9.4 * 1.1456 }).index, 100);
  assert.equal(usAqi({ no2: 100 * 1.882 }).index, 100);
  assert.equal(usAqi({ so2: 75 * 2.62 }).index, 100);
  assert.equal(usAqi({ pm10: 154 }).index, 100);
  assert.equal(usAqi({ pm10: 155 }).index, 101);
  assert.equal(usAqi({ pm25: 0 }).index, 0);
});

test('concentrations are truncated before the table, as the EPA example', () => {
  // EPA: an 8-hour O3 value of 0.07853333 ppm truncates to 0.078 and gives 126.
  assert.equal(usAqi({ o3: 78.53333 * 1.963 }).index, 126);
  // EPA: O3 0.078 ppm, PM2.5 35.9 µg/m³ and CO 8.4 ppm give 126, O3 leading.
  assert.deepEqual(usAqi({ o3: 78 * 1.963, pm25: 35.9, co: 8.4 * 1.1456 }), {
    index: 126,
    leading: 'o3',
  });
  assert.equal(usAqi({ pm25: 35.49 }).index, 100);
});

test('the highest sub-index wins and names its pollutant', () => {
  assert.equal(usAqi({ pm25: 5, o3: 160 }).leading, 'o3');
  assert.equal(usAqi({ pm25: 60, o3: 20 }).leading, 'pm25');
});

test('above the table the index runs on past 500 in the hazardous row (EPA)', () => {
  // EPA: values above 500 use Equation 1 with the concentration for 500.
  assert.equal(usAqi({ pm25: 325.4 }).index, 500);
  assert.equal(usAqi({ pm25: 425.3 }).index, 699);
  assert.equal(usAqi({ pm10: 604 }).index, 500);
  assert.equal(usAqiBand(699).id, 'hazardous');
});

test('ozone rates its 8-hour value, and its 1-hour mean only where the 1-hour rows apply (EPA)', () => {
  const o3 = (eightHour, hour) =>
    usAqi(
      { o3: eightHour * 1.963 },
      hour === undefined ? {} : { hourValues: { o3: hour * 1.963 } },
    );
  // EPA: a 1-hour value of 0.162 ppm and an 8-hour value of 0.078 ppm are
  // both rated and the higher kept, ozone leading. The document prints 148
  // for the 1-hour part, but its own Equation 1 gives
  // 49 / 0.039 × 0.037 + 101 = 147.49, which rounds to 147.
  assert.deepEqual(o3(78, 162), { index: 147, leading: 'o3' });
  assert.equal(o3(78).index, 126);
  // EPA: a 1-hour value of 0.104 ppm is below the 1-hour rows: 126.
  assert.equal(o3(78, 104).index, 126);
  // One value is not put through both tables: 0.162 ppm as an 8-hour value
  // alone is 260 on the 8-hour rows.
  assert.equal(o3(162).index, 260);
  // The 8-hour rows end at 0.200 ppm (300); above, only the 1-hour rows
  // define the index (note 2), and without one it holds at 300.
  assert.equal(o3(200).index, 300);
  assert.equal(o3(300).index, 300);
  assert.equal(o3(210, 405).index, 301);
  assert.equal(o3(210, 604).index, 500);
  assert.equal(usAqiBand(o3(210, 604).index).id, 'hazardous');
  // The index never falls as the 1-hour mean rises.
  let previous = -Infinity;
  for (let ppb = 100; ppb <= 700; ppb++) {
    const index = o3(78, ppb).index;
    assert.ok(index >= previous, `${ppb} ppb: ${index} < ${previous}`);
    previous = index;
  }
});

test('SO2 rates 1-hour values to 304 ppb, and above them a 24-hour average (EPA)', () => {
  const so2 = (hour, day) =>
    usAqi(
      { so2: hour * 2.62 },
      day === undefined ? {} : { dayValues: { so2: day * 2.62 } },
    ).index;
  assert.equal(so2(304), 200);
  // A 1-hour value of 305 ppb or more without a 24-hour average of 305 ppb
  // or more is fixed at 200 exactly.
  assert.equal(so2(305), 200);
  assert.equal(so2(900), 200);
  assert.equal(so2(900, 200), 200);
  // With one, the 24-hour rows rate: 305 ppb is 201, 1004 ppb 500.
  assert.equal(so2(900, 305), 201);
  assert.equal(so2(1200, 1004), 500);
  // A 1-hour value below 305 ppb uses the 1-hour rows.
  assert.equal(so2(75), 100);
});

test('no rated value gives null', () => {
  assert.equal(usAqi({}), null);
  assert.equal(usAqi({ pm25: NaN, pm10: -1, co2: 420 }), null);
  assert.equal(usAqi(null), null);
});

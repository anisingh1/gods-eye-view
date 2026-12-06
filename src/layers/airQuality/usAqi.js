import { EPA_GAS_FACTORS } from './units.js';

/** The five upper limits between the six categories. */
export const US_AQI_LIMITS = Object.freeze([50, 100, 150, 200, 300]);

/**
 * The six categories, in the EPA's names and standard colours (Tables 1 and
 * 2). A portable export, so no i18n here: the labels stay English data and
 * the layer translates them when it shows them.
 */
export const US_AQI_BANDS = Object.freeze([
  // i18n-ignore: EPA category; translated in layer presentation
  { id: 'good', label: 'Good', color: '#00e400' },
  // i18n-ignore: EPA category; translated in layer presentation
  { id: 'moderate', label: 'Moderate', color: '#ffff00' },
  {
    id: 'sensitive',
    // i18n-ignore: EPA category; translated in layer presentation
    label: 'Unhealthy for Sensitive Groups',
    // The pollutant tile card shows this short form; the legend the label.
    // i18n-ignore: EPA category; translated in layer presentation
    short: 'Sensitive groups',
    color: '#ff7e00',
  },
  // i18n-ignore: EPA category; translated in layer presentation
  { id: 'unhealthy', label: 'Unhealthy', color: '#ff0000' },
  // i18n-ignore: EPA category; translated in layer presentation
  { id: 'very-unhealthy', label: 'Very Unhealthy', color: '#8f3f97' },
  // i18n-ignore: EPA category; translated in layer presentation
  { id: 'hazardous', label: 'Hazardous', color: '#7e0023' },
]);

/** The layer's pollutant ids, as the keys of a station's `values`. */
export const AQI_POLLUTANTS = Object.freeze({
  'PM2.5': 'pm25',
  PM10: 'pm10',
  O3: 'o3',
  NO2: 'no2',
  SO2: 'so2',
  CO: 'co',
});

/** A `values` key as the layer's pollutant id. */
export const AQI_PARAMETERS = Object.freeze(
  Object.fromEntries(
    Object.entries(AQI_POLLUTANTS).map(([parameter, key]) => [key, parameter]),
  ),
);

/**
 * Table 6 by pollutant: decimals kept by truncation, and rows of
 * [concentration low, high, index low, high]. PM in µg/m³, O3 and CO in ppm,
 * SO2 and NO2 in ppb.
 */
const TABLE = Object.freeze({
  pm25: {
    digits: 1,
    rows: [
      [0, 9.0, 0, 50],
      [9.1, 35.4, 51, 100],
      [35.5, 55.4, 101, 150],
      [55.5, 125.4, 151, 200],
      [125.5, 225.4, 201, 300],
      [225.5, 325.4, 301, 500],
    ],
  },
  pm10: {
    digits: 0,
    rows: [
      [0, 54, 0, 50],
      [55, 154, 51, 100],
      [155, 254, 101, 150],
      [255, 354, 151, 200],
      [355, 424, 201, 300],
      [425, 604, 301, 500],
    ],
  },
  // 8-hour rows, defined up to 0.200 ppm; the 1-hour rows are `OZONE_HOURLY`.
  o3: {
    digits: 3,
    rows: [
      [0, 0.054, 0, 50],
      [0.055, 0.07, 51, 100],
      [0.071, 0.085, 101, 150],
      [0.086, 0.105, 151, 200],
      [0.106, 0.2, 201, 300],
    ],
  },
  no2: {
    digits: 0,
    rows: [
      [0, 53, 0, 50],
      [54, 100, 51, 100],
      [101, 360, 101, 150],
      [361, 649, 151, 200],
      [650, 1249, 201, 300],
      [1250, 2049, 301, 500],
    ],
  },
  // 1-hour rows; from 305 ppb the table is on 24-hour values (`SO2_DAILY`).
  so2: {
    digits: 0,
    rows: [
      [0, 35, 0, 50],
      [36, 75, 51, 100],
      [76, 185, 101, 150],
      [186, 304, 151, 200],
    ],
  },
  co: {
    digits: 1,
    rows: [
      [0, 4.4, 0, 50],
      [4.5, 9.4, 51, 100],
      [9.5, 12.4, 101, 150],
      [12.5, 15.4, 151, 200],
      [15.5, 30.4, 201, 300],
      [30.5, 50.4, 301, 500],
    ],
  },
});

/** Table 6's 1-hour ozone rows, in ppm (none below 0.125 ppm). */
const OZONE_HOURLY = Object.freeze([
  [0.125, 0.164, 101, 150],
  [0.165, 0.204, 151, 200],
  [0.205, 0.404, 201, 300],
  [0.405, 0.604, 301, 500],
]);

/** Table 6's 24-hour SO2 rows, in ppb (only from 305 ppb). */
const SO2_DAILY = Object.freeze([
  [305, 604, 201, 300],
  [605, 1004, 301, 500],
]);

/** Truncate to `digits` decimals; a tolerance absorbs unit-conversion error. */
const truncate = (value, digits) => {
  const scale = 10 ** digits;
  return Math.floor(value * scale + 1e-6) / scale;
};

/** Equation 1 in one row; above the row it continues on the same line. */
const interpolate = (c, [low, high, indexLow, indexHigh]) =>
  ((indexHigh - indexLow) / (high - low)) * (c - low) + indexLow;

/** Equation 1 in the row holding `c`, or past the last row. */
const onRows = (c, rows) =>
  interpolate(c, rows.find((row) => c <= row[1]) ?? rows.at(-1));

/** A concentration in the table's units, truncated, from the layer's units. */
function tableConcentration(key, value) {
  const factor = EPA_GAS_FACTORS[AQI_PARAMETERS[key]];
  const native = !factor ? value : (value / factor) * (key === 'o3' ? 1e-3 : 1);
  return truncate(native, TABLE[key].digits);
}

/**
 * One pollutant's sub-index before rounding. `hour` is ozone's 1-hour mean
 * and `day` SO2's 24-hour average, where known.
 */
function subIndex(key, value, { hour, day } = {}) {
  const c = tableConcentration(key, value);
  if (key === 'o3') {
    // The 8-hour rows end at 0.200 ppm: above, only the 1-hour rows rate,
    // and without a 1-hour value the index holds at 300.
    const eightHour = c <= 0.2 ? onRows(c, TABLE.o3.rows) : 300;
    const h = usable(hour) ? tableConcentration('o3', hour) : null;
    return h !== null && h >= OZONE_HOURLY[0][0]
      ? Math.max(eightHour, onRows(h, OZONE_HOURLY))
      : eightHour;
  }
  if (key === 'so2') {
    const d = usable(day) ? tableConcentration('so2', day) : null;
    const daily = d !== null && d >= SO2_DAILY[0][0] ? onRows(d, SO2_DAILY) : 0;
    // 1-hour SO2 values do not define 200 and above: fixed at 200, unless
    // a 24-hour average rates higher.
    return Math.max(c >= 305 ? 200 : onRows(c, TABLE.so2.rows), daily);
  }
  return onRows(c, TABLE[key].rows);
}

const usable = (value) => Number.isFinite(value) && value >= 0;

/**
 * The US AQI of one station's values, or null when none can be rated.
 * @param {{pm25?: number, pm10?: number, o3?: number, no2?: number, so2?: number, co?: number}} values
 *   µg/m³, CO in mg/m³, each on its table's averaging period: PM NowCast or
 *   24-hour, O3 NowCast or 8-hour, CO 8-hour, NO2 and SO2 1-hour.
 * @param {{hourValues?: {o3?: number}, dayValues?: {so2?: number}}} [extra]
 *   Ozone's 1-hour mean and SO2's 24-hour average, for their rows.
 * @returns {{index: number, leading: string} | null} The rounded index and
 *   the key of the pollutant that sets it.
 */
export function usAqi(values, { hourValues = {}, dayValues = {} } = {}) {
  let best = null;
  for (const key of Object.keys(TABLE)) {
    if (!usable(values?.[key])) continue;
    const index = Math.round(
      subIndex(key, values[key], {
        hour: hourValues?.[key],
        day: dayValues?.[key],
      }),
    );
    if (!best || index > best.index) best = { index, leading: key };
  }
  return best;
}

/** The category of an index, or null. */
export function usAqiBand(index) {
  if (!Number.isFinite(index)) return null;
  return US_AQI_BANDS[US_AQI_LIMITS.filter((limit) => index > limit).length];
}

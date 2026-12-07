import { formatNumber, getLocale, isolate, msg, t } from '../i18n/index.js';

export function formatCount(n) {
  if (n >= 1000)
    return `${formatNumber(n / 1000, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      useGrouping: false,
    })}K`;
  return String(n);
}

// Unit ids stay English in data, params and AI-tool readings; only the label
// shown on the page is translated. dBZ and °C read the same in every language.
const UNIT_LABELS = Object.freeze({
  'km/h': msg('km/h'),
  'm/s': msg('m/s'),
  mph: msg('mph'),
  hPa: msg('hPa'),
  kt: msg('kt'),
  kts: msg('kts'),
  ft: msg('ft'),
  km: msg('km'),
  m: msg('m'),
  h: msg('h'),
  min: msg('min'),
  s: msg('s'),
  dB: msg('dB'),
});

/** The display label for a unit id; unknown units pass through unchanged. */
export function unitLabel(unit) {
  return Object.hasOwn(UNIT_LABELS, unit) ? t(UNIT_LABELS[unit]) : unit || '';
}

/**
 * What goes between a number and its unit label: a no-break space, except
 * before a Japanese unit word, which follows the number directly (5分, 1時間).
 */
export function quantitySeparator(label) {
  return getLocale() === 'ja' &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(label)
    ? ''
    : '\u00a0';
}

/**
 * A number and its unit that never break apart: "22,0 км/ч". Readings carry
 * no digit grouping ("1008 hPa"), as on weather charts.
 */
export function formatQuantity(value, unit, options) {
  const label = unitLabel(unit);
  const number = formatNumber(value, { useGrouping: false, ...options });
  return label
    ? isolate(`${number}${quantitySeparator(label)}${label}`)
    : number;
}

/**
 * A legend stop such as "0.1", "-40" or "300+" in the active language.
 * Anything that is not a plain number is shown as given. In right-to-left
 * text the stop is isolated, so its sign stays where it is written ("300+",
 * "-40") instead of moving to the other side of the number.
 */
export function formatScaleLabel(label) {
  const match = /^(-?\d+(?:\.\d+)?)(\+?)$/.exec(String(label ?? ''));
  if (!match) return String(label ?? '');
  const decimals = match[1].split('.')[1]?.length || 0;
  return isolate(
    `${formatNumber(Number(match[1]), {
      useGrouping: false,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}${match[2]}`,
  );
}

/** Label the existing ramp positions, including nonlinear concentration scales. */
export function scaleTicks(stops) {
  const ticks = stops.map((stop, index) => ({
    label: String(stop.label),
    at: stop.at ?? index / Math.max(1, stops.length - 1),
  }));
  if (ticks.length <= 8) return ticks;
  const numbers = ticks.map(({ label }) =>
    /^(-?\d+(?:\.\d+)?)(\+?)$/.exec(label),
  );
  if (numbers.some((match) => !match)) return ticks;
  const precision = Math.max(
    2,
    ...numbers.map((match) => match[1].split('.')[1]?.length ?? 0),
  );
  return Array.from({ length: 7 }, (_, index) => {
    if (!index) return ticks[0];
    if (index === 6) return ticks.at(-1);
    const at = index / 6;
    const upper = ticks.findIndex((tick) => tick.at >= at);
    const low = Number(numbers[upper - 1][1]);
    const high = Number(numbers[upper][1]);
    const share =
      (at - ticks[upper - 1].at) / (ticks[upper].at - ticks[upper - 1].at);
    const label = (low + (high - low) * share)
      .toFixed(precision)
      .replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
    return { at, label: label === '-0' ? '0' : label };
  });
}

/**
 * A legend range with its unit: "960 — 1050+ hPa". The unit stays with the
 * last number. In right-to-left text the unit is isolated as well, so a Latin
 * unit keeps its own order ("°C", not "C°"). Units a source supplied as data
 * (`verbatim`) are shown as given.
 */
export function formatScaleRange(low, high, units, verbatim = false) {
  const unit = verbatim ? units || '' : unitLabel(units);
  const range = `${formatScaleLabel(low)} — ${formatScaleLabel(high)}`;
  return unit ? `${range}\u00a0${isolate(unit)}` : range;
}

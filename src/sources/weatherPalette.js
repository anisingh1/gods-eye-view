/** Fixed physical scales shared by forecast tiles, legends and readouts. */
export const WIND_FIELDS = Object.freeze({
  speed: Object.freeze({
    label: 'Wind speed',
    units: 'm/s',
    min: 0,
    max: 30,
    stops: ['#133a67', '#2876a3', '#66c9d1', '#c8dfac', '#f1cf79', '#ee9761'],
  }),
  temperature: Object.freeze({
    label: '2 m air temperature',
    units: '°C',
    min: -40,
    max: 50,
    stops: [
      '#351792',
      '#403b92',
      '#315fc1',
      '#268fce',
      '#31bdd0',
      '#8ad4aa',
      '#f0d255',
      '#ee8a34',
      '#d74638',
      '#850a0a',
    ],
  }),
  pressure: Object.freeze({
    label: 'Mean sea-level pressure',
    units: 'hPa',
    min: 960,
    max: 1050,
    stops: ['#705ca0', '#6985b4', '#a5c3cd', '#d8c99a', '#dbad61'],
  }),
});

export function createFieldScale(kind, stops = WIND_FIELDS[kind]?.stops) {
  if (
    !WIND_FIELDS[kind] ||
    !Array.isArray(stops) ||
    stops.length < 2 ||
    stops.some((color) => !/^#[\da-f]{6}$/i.test(color))
  )
    throw new TypeError('Invalid weather color scale');
  const rgb = stops.map((color) =>
    color.match(/\w\w/g).map((value) => parseInt(value, 16)),
  );
  const colors = Array.from({ length: 128 }, (_, i) => {
    const p = (i / 127) * (rgb.length - 1);
    const a = Math.min(rgb.length - 2, Math.floor(p));
    return rgb[a].map((value, channel) =>
      Math.round(value + (rgb[a + 1][channel] - value) * (p - a)),
    );
  });
  return { ...WIND_FIELDS[kind], stops: [...stops], colors };
}

export function fieldColor(value, scale) {
  const fraction = Math.max(
    0,
    Math.min(1, (value - scale.min) / (scale.max - scale.min)),
  );
  return scale.colors[Math.round(fraction * 127)];
}

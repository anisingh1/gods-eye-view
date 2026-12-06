/** Portable, per-pollutant interpretation. Never an overall station AQI.
 * EEA revised hourly bands: https://airindex.eea.europa.eu/AQI/
 * Upper bounds are inclusive; decimal values are not rounded into a lower band.
 */
import { layerUnits } from './units.js';
import { msg } from '../../i18n/marker.js';
export const EEA_HOURLY_LIMITS = Object.freeze({
  'PM2.5': [5, 15, 50, 90, 140],
  PM10: [15, 45, 120, 195, 270],
  NO2: [10, 25, 60, 100, 150],
  O3: [60, 100, 120, 160, 180],
  SO2: [20, 40, 125, 190, 275],
  // CO is not in the EEA index. Its steps, in mg/m³, are the WHO 24-hour
  // guideline and interim target, then the 8-hour, 1-hour and 15-minute
  // guidelines, on the same six bands.
  CO: [4, 7, 10, 35, 100],
});
export const EEA_HOURLY_BANDS = Object.freeze([
  { label: msg('Good'), color: '#50c9b5' },
  { label: msg('Fair'), color: '#a3cf62' },
  { label: msg('Moderate'), color: '#f2d45c' },
  { label: msg('Poor'), color: '#f29457' },
  { label: msg('Very poor'), color: '#e96070' },
  {
    label: msg('Extremely poor'),
    // The tile card shows this short form; the legend the label.
    // i18n-ignore: EEA category; translated in layer presentation
    short: 'Extreme',
    color: '#bb6bbd',
  },
]);
const usual = msg('Usual outdoor activities are appropriate.');
const symptomatic = msg(
  'If you notice symptoms, ease strenuous outdoor activity.',
);
export const EEA_GENERAL_GUIDANCE = [
  usual,
  usual,
  usual,
  symptomatic,
  symptomatic,
  msg('Reduce strenuous outdoor activity.'),
];
export const EEA_SENSITIVE_GUIDANCE = [
  usual,
  usual,
  symptomatic,
  msg('Consider less physical activity outdoors, especially with symptoms.'),
  msg('Reduce physical activity outdoors, especially with symptoms.'),
  msg('Avoid physical activity outdoors.'),
];

export function hourlyLegend(parameter) {
  const limits = EEA_HOURLY_LIMITS[parameter];
  if (!limits) return [];
  const units = layerUnits(parameter);
  return EEA_HOURLY_BANDS.map((band, i) => ({
    ...band,
    range:
      i === 5
        ? `>${limits[4]} ${units}`
        : `${i ? `>${limits[i - 1]}` : '0'}–${limits[i]} ${units}`,
  }));
}
/**
 * The EEA hourly band of a concentration in µg/m³ (its position 0 to 5), or
 * -1 for a pollutant the scale has no bands for.
 */
export function hourlyBandIndex(parameter, value) {
  const limits = EEA_HOURLY_LIMITS[parameter];
  if (!limits || !Number.isFinite(value)) return -1;
  const severity = limits.findIndex((limit) => value <= limit);
  return severity < 0 ? 5 : severity;
}

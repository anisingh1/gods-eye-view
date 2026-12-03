import { formatNumber, t } from '../i18n/index.js';

export function formatCoordinatePair(lat, lon) {
  const number = (value) =>
    formatNumber(Math.abs(value), {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    });
  return `${number(lat)}°${t(lat < 0 ? 'S' : 'N')} ${number(lon)}°${t(lon < 0 ? 'W' : 'E')}`;
}

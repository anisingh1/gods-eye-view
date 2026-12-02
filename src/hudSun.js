import { lowPrecisionSun } from './geo/lowPrecisionSun.js';

/** Apparent solar elevation in degrees for the HUD's local day/night readout. */
export function observerSolarElevation(lat, lon, dateMs) {
  const rad = Math.PI / 180;
  const sun = lowPrecisionSun(dateMs);
  const rightAscension = Math.atan2(
    Math.cos(sun.obliquityRad) * Math.sin(sun.eclipticLongitudeRad),
    Math.cos(sun.eclipticLongitudeRad),
  );
  const days = dateMs / 86400000 + 2440587.5 - 2451545;
  const sidereal = (280.46061837 + 360.98564736629 * days + lon) * rad;
  return (
    Math.asin(
      Math.sin(lat * rad) * Math.sin(sun.declinationRad) +
        Math.cos(lat * rad) *
          Math.cos(sun.declinationRad) *
          Math.cos(sidereal - rightAscension),
    ) / rad
  );
}

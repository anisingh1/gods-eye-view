/**
 * Draw order of the weather imagery through the globe port: scalar context
 * (air quality, temperature, pressure, then wind),
 * infrared, then precipitation, independent of enable order, and above
 * the port's other layers (zOrder 0) and Active Fires' heat (0.5,
 * `HEAT_IMAGERY_Z`).
 */
/** What each product's imagery shows (the imagery's `shows`): both cloud products are clouds. */
export const WEATHER_IMAGERY_SHOWS = Object.freeze({
  wind: 'wind',
  clouds: 'clouds',
  'clouds-eumetsat': 'clouds',
  radar: 'radar',
});

export const WEATHER_IMAGERY_Z = Object.freeze({
  'air-quality': 0.75,
  temperature: 0.8,
  pressure: 0.9,
  wind: 1,
  clouds: 2,
  'clouds-eumetsat': 2,
  radar: 3,
});

import { createAirQualityLayer } from '../../layers/airQuality/index.js';
/** Wire the panel-controlled air-quality forecast raster. */
export function createApplicationAirQuality(options) {
  return createAirQualityLayer(options);
}

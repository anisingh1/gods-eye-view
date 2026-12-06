import { createUsgsEarthquakeSource } from '../layers/earthquakes/source.js';
import { createLocalAirQualityFieldSource } from '../layers/airQuality/fieldSource.js';
import { createWfigsPerimeterSource } from '../layers/perimeters/source.js';
import { createAdsbGnssSource } from '../layers/gnss/source.js';

/** Construct the existing reference feeds independently of application setup. */
export function createReferenceSources() {
  return {
    earthquakes: createUsgsEarthquakeSource(),
    'air-quality-field': createLocalAirQualityFieldSource(),
    'fire-perimeters': createWfigsPerimeterSource(),
    'gnss-integrity': createAdsbGnssSource(),
  };
}

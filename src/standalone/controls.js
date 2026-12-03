import { createApplicationControls } from '../app/controls.js';
import { applicationServices } from '../services/application.js';
import { getStandaloneCatalog } from './catalog.js';
import { homeCountryView } from '../homeCountry.js';
import { createTomTomLabels } from '../maps/tomtomLabels.js';
import { useDisplayStore } from '../ui/stores/display.js';
import { applicationPinia } from '../ui/vueRuntime.js';
export function createStandaloneControls(options) {
  const controls = createApplicationControls({
    catalog: options?.catalog ?? getStandaloneCatalog(),
    // The planet over the visitor's country; the title's logo goes back here.
    startView: homeCountryView(),
    spotWeatherService: applicationServices.weather,
    ...options,
  });
  const labels = createTomTomLabels({
    viewer: options.scene.viewer,
    maps: options.scene.mapStackController,
    store: useDisplayStore(applicationPinia()),
    ground: options.scene.operations.surface.groundFloor,
  });
  options.defer(() => labels.destroy());
  return controls;
}

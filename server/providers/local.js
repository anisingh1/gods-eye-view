import { airQualityFieldProxy } from './airQualityField.js';
import { createCamsField } from './airQualityCams.js';
import { tomtomProxy } from './traffic.js';
import { firmsProxy } from './firms.js';
import { terrainHeightsProxy } from './terrain.js';
import { overpassProxy } from './overpass.js';
import { regionalBriefProxy } from './regional/briefing.js';
import { geocodeProxy, NOMINATIM_CACHE_DIR } from './regional/place.js';
import { weatherEffectsProxy } from './regional/weather-effects.js';
import { radioBrowserProxy } from './radio.js';
import { transitProxy } from './transit.js';
import { railProxy } from './rail.js';
import { openAiRealtimeProxy } from './openai.js';
import { geminiLiveProxy } from './gemini.js';
import { googlePlacesContextProxy } from './places.js';
import { mapillaryProxy } from './mapillary.js';
import { keySetupEndpoint } from '../standalone/key-setup.js';
import { weatherProxy } from './weather.js';
import { gnssIntegrityProxy } from './gnssIntegrity.js';
import { ghostMapsProxy } from './ghostMaps.js';
import { newsProxy } from './news.js';
import { cycloneProxy } from './cyclones.js';
import { windProxy } from './wind.js';
import { cityTemperatureProxy } from './cityTemperature.js';
import { temperatureProxy } from './temperature.js';
import { libraryProxy } from './library.js';
import { layerCountsEndpoint } from './common/layerCounts.js';
import { blackMarbleSetup, createBlackMarbleCache } from './blackMarble.js';
import { createBlackMarbleImagery } from './blackMarbleImagery.js';

/**
 * Construct the local provider plugins in their established order.
 * `realtime` configures OpenAI; `gemini` explicitly opts into Gemini Live.
 * `nominatimStorageDir` is the absolute geocode cache directory; it defaults
 * to NOMINATIM_CACHE_DIR.
 */
function localProviderPlugins({
  realtime,
  gemini,
  nominatimStorageDir = NOMINATIM_CACHE_DIR,
} = {}) {
  const countReaders = {};
  const blackMarble = createBlackMarbleImagery({
    cache: createBlackMarbleCache(),
  });
  function withCount(layerId, provider) {
    countReaders[layerId] = provider.api.readLayerCount;
    return provider;
  }
  return [
    tomtomProxy(),
    withCount('local-firms', firmsProxy()),
    terrainHeightsProxy(),
    overpassProxy(),
    regionalBriefProxy(),
    geocodeProxy({ storageDir: nominatimStorageDir }),
    weatherEffectsProxy(),
    radioBrowserProxy(),
    transitProxy(),
    railProxy(),
    openAiRealtimeProxy({ realtime }),
    ...(gemini ? [geminiLiveProxy({ realtime: gemini })] : []),
    googlePlacesContextProxy(),
    windProxy(),
    cityTemperatureProxy(),
    temperatureProxy(),
    weatherProxy(),
    cycloneProxy(),
    airQualityFieldProxy({ cams: createCamsField() }),
    mapillaryProxy(),
    gnssIntegrityProxy(),
    libraryProxy({ blackMarble }),
    ghostMapsProxy(),
    newsProxy(),
    layerCountsEndpoint(countReaders),
    blackMarbleSetup({ cache: blackMarble }),
    keySetupEndpoint({
      getProviderSetup: (id) =>
        id === 'earthdata' ? blackMarble.getStatus() : null,
    }),
  ];
}

export { localProviderPlugins };

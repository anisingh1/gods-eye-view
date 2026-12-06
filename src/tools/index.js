import { getWeatherMap, getWind } from './queries/atmosphere.js';
import { findSubmarineCables } from './queries/cables.js';
import { situationBrief } from './queries/brief.js';
import {
  findMilitaryInstallations,
  getCyclones,
  getFirePerimeters,
  getMapFeatures,
  getRegionalBrief,
  getTerrainHeight,
  getWeather,
} from './queries/environment.js';
import { getBhoteKoshiFlood } from './queries/events.js';
import { getActiveFires, getEarthquakes } from './queries/hazards.js';
import { getRecentImagery } from './queries/imagery.js';
import { findInfrastructure } from './queries/infrastructure.js';
import { getTrafficFlow, getTransitVehicles } from './queries/mobility.js';
import { placesNearby, planRoute, searchPlaces } from './queries/places.js';
import { panelRequest } from './queries/panelRequest.js';
import { showInGodsEyeView } from './queries/share.js';
import { findRadioStations } from './queries/media.js';
import { listDataSources, readDataSource } from './queries/sources.js';
import { drawMap } from './queries/drawing.js';
import {
  planTransitJourney,
  getDestinationForecast,
  getTravelAlerts,
  getFlightStatus,
  getTravelProviderStatus,
} from './queries/travelPlanning.js';
import {
  getTransportDetails,
  readTransportPublication,
  searchFlightOffers,
  searchGroundJourneys,
} from './queries/transport.js';

export {
  defineTool,
  composeCatalog,
  ToolError,
  TOOL_ERROR_CODES,
} from './catalog.js';
export {
  AREA_SCHEMA,
  resolveArea,
  areaCenter,
  areaContains,
  distanceKm,
} from './area.js';
export { LIMIT_SCHEMA, DEFAULT_LIMIT, MAX_LIMIT, capRows } from './results.js';
export { toFunctionOutput, toFunctionTools } from './functions.js';
export {
  SURFACES,
  TOOL_SURFACES,
  catalogForSurface,
  toolsForSurface,
} from './surfaces.js';
export {
  createGeocodePlaceService,
  createPlaceSearchService,
  createRouteService,
  placeFromGeocodeResult,
} from './places.js';

/** Every query Core defines, in a stable order. */
export const coreTools = Object.freeze([
  listDataSources,
  readDataSource,
  drawMap,
  getTransportDetails,
  readTransportPublication,
  searchFlightOffers,
  searchGroundJourneys,
  planTransitJourney,
  getDestinationForecast,
  getTravelAlerts,
  getFlightStatus,
  getTravelProviderStatus,
  getEarthquakes,
  getActiveFires,
  findRadioStations,
  searchPlaces,
  placesNearby,
  planRoute,
  getTransitVehicles,
  getTrafficFlow,
  getWeather,
  getWeatherMap,
  getWind,
  getRecentImagery,
  findSubmarineCables,
  findInfrastructure,
  getBhoteKoshiFlood,
  getRegionalBrief,
  getCyclones,
  getFirePerimeters,
  getTerrainHeight,
  findMilitaryInstallations,
  getMapFeatures,
  situationBrief,
  showInGodsEyeView,
  panelRequest,
]);

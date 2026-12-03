/**
 * @module render/cesium/mapImagery
 * @description The map stacks' imagery for the Cesium renderer: OSM, Esri
 * World Imagery, MapTiler Streets and TomTom Maps.
 */
import * as Cesium from 'cesium';
import { ESRI_IMAGERY_CREDIT } from '../../maps/attribution.js';
import {
  maptilerImagerySpec,
  tomtomImagerySpec,
} from '../../maps/streetMaps.js';
import { providerFor } from './imagery.js';

export { ESRI_ATTRIBUTION_HTML } from '../../maps/attribution.js';

export const createMaptilerImagery = (key) =>
  providerFor(maptilerImagerySpec(key));
export const createTomtomImagery = () => providerFor(tomtomImagerySpec());

export function createOsmImagery() {
  return new Cesium.OpenStreetMapImageryProvider({
    url: 'https://tile.openstreetmap.org/',
    credit: '© OpenStreetMap contributors',
  });
}

export function createEsriImagery() {
  return Cesium.ArcGisMapServerImageryProvider.fromUrl(
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
    {
      credit: new Cesium.Credit(ESRI_IMAGERY_CREDIT, true),
      enablePickFeatures: false,
    },
  );
}

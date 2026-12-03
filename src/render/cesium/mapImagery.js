/**
 * @module render/cesium/mapImagery
 * @description The map stacks' imagery for the Cesium renderer: OSM, Esri
 * World Imagery.
 */
import * as Cesium from 'cesium';
import { ESRI_IMAGERY_CREDIT } from '../../maps/attribution.js';

export { ESRI_ATTRIBUTION_HTML } from '../../maps/attribution.js';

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

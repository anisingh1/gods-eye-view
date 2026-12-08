#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import {
  PARAMS,
  encodeUnit,
  fetchPinned,
  simplifyUnit,
} from './build-admin-packs.mjs';

const source = {
  url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_admin_0_countries_ind.geojson',
  sha256: '3e67a5a6ddeff3247ca8400cd2514fd4a5ac6e5432823b25d610a7028597d45f',
};
const { bytes } = await fetchPinned('radioBordersIndia', source);
const countries = JSON.parse(bytes);
const codes = ['IND', 'PAK', 'CHN'];
const features = codes.map((iso) => {
  const feature = countries.features.find(
    (entry) => entry.properties.ADM0_A3 === iso,
  );
  if (!feature) throw new Error(`India-view dataset is missing ${iso}`);
  const polygons =
    feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
  const simplified = simplifyUnit(polygons, PARAMS.countries);
  return {
    name: feature.properties.ADMIN,
    iso,
    type: 'Country',
    d: simplified.decimals,
    polygons: encodeUnit(simplified),
  };
});
const pack = {
  meta: {
    title: 'Radio Kashmir boundaries: Natural Earth India point of view',
    ...source,
    license: 'Public domain',
    curation: PARAMS.countries,
    removes: ['KAS'],
    script: 'scripts/build-radio-borders.mjs',
  },
  features,
};
await writeFile(
  new URL(
    '../src/data/local_data/natural_earth/radio_india.json',
    import.meta.url,
  ),
  JSON.stringify(pack) + '\n',
);
console.log(`Built Radio India-view overrides for ${codes.join(', ')}.`);

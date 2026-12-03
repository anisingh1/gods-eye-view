import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLocale, t } from '../i18n/index.js';
import { EARTH_RADIUS_KM } from '../geoDistance.js';
import { fromDegrees } from '../geo/ellipsoid.js';
import {
  CONTEXT_FEATURE,
  CONTEXT_LINES,
  contextLine,
} from './contextGeometry.js';
import { createControls as createInstallationControls } from '../layers/installations/controls.js';
import {
  describeEntity,
  findRecord,
  formatFact,
  layerBreakdown,
  layerMatches,
  layerRecords,
  nearbyByKind,
  nearbyForLayer,
  nearbyEntities,
  recordKey,
  recordTitle,
  searchEntities,
  viewSummaryForLayer,
} from './entityContext.js';

/** A data manager over fixed layer records. */
function manager(layers) {
  const map = new Map(
    Object.entries(layers).map(([id, { name, records }]) => [
      id,
      { id, name, enabled: true, module: { getAnalystRecords: () => records } },
    ]),
  );
  return {
    layers: map,
    isEnabled: (id) => map.get(id)?.enabled === true,
    getAll: () => [...map.values()],
  };
}

const flights = Array.from({ length: 2500 }, (_, i) => ({
  id: `FLT${i}`,
  icao24: `a${String(i).padStart(5, '0')}`,
  callsign: `FLT${i}`,
  lat: 34 + i * 0.001,
  lon: -118,
  altitudeM: 10000,
}));
const dams = [
  {
    id: 'Grand Coulee Dam',
    name: 'Grand Coulee Dam',
    lat: 47.957,
    lon: -118.981,
    operator: 'Bureau of Reclamation',
  },
  {
    id: '123456',
    name: null,
    lat: 47.9,
    lon: -118.9,
    operator: 'Some Utility',
  },
];
const dm = manager({
  flights: { name: 'Live Flights', records: flights },
  'local-dams': { name: 'Dams', records: dams },
});

test('uncached layer readers return empty results when a host reader fails', () => {
  const layerId = 'local-dams';
  const data = manager({ [layerId]: { records: [] } });
  const layer = data.layers.get(layerId);
  const center = { lat: 0, lon: 0 };
  const unavailable = () => {
    throw new Error('records unavailable');
  };
  layer.module.getAnalystRecords = unavailable;
  assert.deepEqual(layerRecords(data, layerId), []);
  assert.equal(nearbyForLayer(data, layer, center).count, 0);
  const globe = () =>
    viewSummaryForLayer(data, layer, null, center, { hemisphere: true });
  assert.equal(globe(), null);

  layer.module.getNearbyContextPoints = unavailable;
  assert.equal(nearbyForLayer(data, layer, center), null);
  assert.equal(globe(), null);
});

test('globe search resolves records using the point snapshot as receiver', () => {
  const layerId = 'local-dams';
  const data = manager({ [layerId]: { name: 'Dams', records: [] } });
  const layer = data.layers.get(layerId);
  const point = { id: 'dam-a', lat: 0, lon: 0 };
  const record = { ...point, name: 'Cedar Dam' };
  const snapshot = {
    points: [point],
    records: new Map([[point.id, record]]),
    recordForPoint(hit) {
      return this.records.get(hit.id);
    },
  };
  layer.module.getNearbyContextPoints = () => snapshot;
  const result = viewSummaryForLayer(data, layer, null, point, {
    hemisphere: true,
    query: 'cedar',
  });
  assert.equal(result.count, 1);
  assert.equal(result.items[0].title, 'Cedar Dam');
});

test('a failed selected-row conversion uses ordinary records or propagates a second failure', () => {
  const layerId = 'local-dams';
  const center = { lat: 0, lon: 0 };
  const ordinary = { id: 'ordinary', name: 'Cedar ordinary', ...center };
  const data = manager({ [layerId]: { name: 'Dams', records: [ordinary] } });
  const layer = data.layers.get(layerId);
  const snapshot = {
    points: [{ id: 'optimized', ...center }],
    recordForPoint(point, full = true) {
      assert.equal(this, snapshot);
      if (full) throw new Error('selected row conversion failed');
      return { ...point, name: 'Cedar optimized' };
    },
  };
  layer.module.getNearbyContextPoints = () => snapshot;
  let fallbackAttempts = 0;
  const options = {
    query: 'cedar',
    throwOnReadError: true,
    onSnapshotFallback: () => {
      fallbackAttempts++;
    },
  };
  const reads = [
    () => nearbyForLayer(data, layer, center, options),
    () =>
      viewSummaryForLayer(data, layer, null, center, {
        ...options,
        hemisphere: true,
      }),
  ];
  for (const read of reads) {
    const result = read();
    assert.equal(result.count, 1);
    assert.deepEqual(
      result.items.map(({ title }) => title),
      ['Cedar ordinary'],
    );
  }
  assert.equal(fallbackAttempts, 2);

  const failure = new Error('ordinary records failed');
  layer.module.getAnalystRecords = () => {
    throw failure;
  };
  for (const read of reads) assert.throws(read, (error) => error === failure);
  assert.equal(fallbackAttempts, 4);
});

test('a transit click finds its vehicle by the layer key and reads its state', () => {
  const buses = manager({
    transit: {
      name: 'Transit',
      records: [
        {
          id: 'M634',
          key: 'capmetro-austin:M634',
          route: '801',
          operator: 'CapMetro',
          status: 'IN_TRANSIT_TO',
          lat: 30.2,
          lon: -97.7,
        },
      ],
    },
  });
  const card = describeEntity(buses, {
    layerId: 'transit',
    id: 'capmetro-austin:M634',
    lat: 30.21,
    lon: -97.71,
  });
  assert.equal(card?.title, 'M634');
  const facts = Object.fromEntries(
    card.facts.map((fact) => [fact.label, fact.value]),
  );
  assert.equal(facts.Operator, 'CapMetro');
  assert.equal(facts.Status, 'Heading to next stop');
  assert.equal(facts.Key, undefined, 'the layer key is not shown');
});

test('transit vehicles with the same fleet label keep distinct Nearby and card keys', () => {
  const records = [
    { id: '42', label: '42', key: 'first:42', lat: 30.2, lon: -97.7 },
    { id: '42', label: '42', key: 'other:42', lat: 30.3, lon: -97.7 },
  ];
  const vehicles = manager({ transit: { name: 'Transit', records } });
  const group = nearbyForLayer(
    vehicles,
    vehicles.layers.get('transit'),
    records[0],
  );
  assert.deepEqual(
    group.items.map(({ key }) => key),
    ['transit:first:42', 'transit:other:42'],
  );
  const first = describeEntity(vehicles, group.items[0].identity);
  assert.equal(first.identity.id, 'first:42');
  const other = records.pop();
  records[0] = other;
  assert.equal(findRecord(vehicles, first.identity), null);
});

test('transit vehicles break down by motion, mode and reported state', () => {
  const at = { lat: 30.2, lon: -97.7 };
  const buses = manager({
    transit: {
      name: 'Transit',
      records: [
        {
          id: '1',
          mode: 'bus',
          motion: 'moving',
          status: 'IN_TRANSIT_TO',
          ...at,
        },
        {
          id: '2',
          mode: 'bus',
          motion: 'stopped',
          status: 'STOPPED_AT',
          ...at,
        },
        { id: '3', mode: 'rail', motion: 'moving', occupancy: 'FULL', ...at },
      ],
    },
  });
  const breakdown = layerBreakdown(buses, 'transit');
  assert.equal(breakdown.total, 3);
  const split = (title) =>
    Object.fromEntries(
      breakdown.splits
        .find((item) => item.title === title)
        .parts.map((part) => [part.label, part.count]),
    );
  assert.deepEqual(split('Motion'), { Moving: 2, Stopped: 1 });
  assert.deepEqual(split('Mode'), { Bus: 2, Rail: 1 });
  assert.deepEqual(split('Last reported'), {
    'Heading to next stop': 1,
    'Stopped at a stop': 1,
  });
  assert.deepEqual(split('Crowding'), { Full: 1 });
});

test('an unnamed site goes by its operator, not its database number', () => {
  assert.equal(recordTitle(dams[1]), 'Some Utility');
});

test('selected-card nearby rows open a cable at the point used for its distance', () => {
  const layerId = 'telegeography-submarine-cables';
  const here = { lat: 21, lon: -160 };
  const cable = {
    id: 'cable:example',
    name: 'Example Cable',
    feature: 'cable',
    lat: 21,
    lon: -150,
    parts: [here],
  };
  const layers = manager({ [layerId]: { name: 'Cables', records: [cable] } });
  const rows = [
    nearbyEntities(layers, { layerId, ...here }).same[0],
    nearbyByKind(layers, here).other[0],
    nearbyByKind(layers, here, { query: 'example' }).other[0],
  ];
  assert.deepEqual(
    rows.map((row) => [
      row.identity.id,
      row.distanceKm,
      row.identity.lat,
      row.identity.lon,
    ]),
    rows.map(() => [cable.id, 0, here.lat, here.lon]),
  );
  for (const row of rows) {
    const { lat, lon } = describeEntity(layers, row.identity);
    assert.deepEqual({ lat, lon }, here);
  }
});

test('a cable card names its kind once, not again as a fact', () => {
  const layerId = 'telegeography-submarine-cables';
  const landing = {
    id: 'landing:example',
    name: 'Example Beach',
    feature: 'landing point',
    country: 'Example',
    lat: 21,
    lon: -150,
  };
  const card = describeEntity(
    manager({ [layerId]: { name: 'Cables', records: [landing] } }),
    { layerId, id: landing.id },
  );
  assert.equal(card.kind, 'cable landing point');
  assert.deepEqual(
    card.facts.map((fact) => fact.field),
    ['country'],
  );
});

test('a rounded GeoJSON pick stays on its selected part when the card refreshes', () => {
  const layerId = 'local-datacenters';
  const part = { lat: 37.12345648, lon: 179.99999972 };
  const site = {
    id: 'campus',
    name: 'Campus',
    lat: 20,
    lon: 10,
    parts: [part],
  };
  const data = manager({ [layerId]: { records: [site] } });
  const card = describeEntity(data, {
    layerId,
    id: 'campus_2',
    label: site.name,
    lat: 37.123456,
    lon: -180,
  });
  assert.deepEqual({ lat: card.lat, lon: card.lon }, part);
  const refreshed = describeEntity(data, card.identity);
  assert.deepEqual({ lat: refreshed.lat, lon: refreshed.lon }, part);
});

test('search ranks an exact name first and needs two characters', () => {
  assert.deepEqual(searchEntities(dm, 'f'), []);
  const [first] = searchEntities(dm, 'FLT12');
  assert.equal(first.title, 'FLT12');
  assert.equal(searchEntities(dm, 'coulee')[0]?.title, 'Grand Coulee Dam');
});

test('the view summary counts a multipart cable once at its closest visible piece', () => {
  const first = { lat: 0, lon: 0 };
  const closest = { lat: 0, lon: -179 };
  const cable = {
    id: 'cable:test',
    ...first,
    parts: [first, { lat: 0, lon: 175 }, closest],
  };
  const cables = manager({
    'telegeography-submarine-cables': { name: 'Cables', records: [cable] },
  });
  const center = { lat: 0, lon: 179 };
  const rect = { west: 174, east: -178, south: -2, north: 2 };
  const layer = cables.layers.get('telegeography-submarine-cables');

  for (const [view, options] of [
    [null, { hemisphere: true }],
    [rect, {}],
  ]) {
    const group = viewSummaryForLayer(cables, layer, view, center, options);
    assert.ok(group, 'the cable is in view even though its first piece is not');
    assert.equal(group.count, 1);
    assert.equal(group.items.length, 1);
    const { id, lat, lon } = group.items[0].identity;
    assert.equal(id, cable.id);
    assert.deepEqual({ lat, lon }, closest);
  }

  delete cable.lat;
  delete cable.lon;
  const partOnly = viewSummaryForLayer(cables, layer, rect, center);
  assert.equal(partOnly.count, 1, 'a visible part works without a main point');
});

test('Omnibar area counts use the closest qualifying cable part and count the cable once', () => {
  const layerId = 'telegeography-submarine-cables';
  const part = { lat: 0, lon: -179.9 };
  const cable = {
    id: 'example',
    lat: 0,
    lon: 0,
    parts: [{ lat: 0, lon: 178 }, part],
  };
  const data = manager({ [layerId]: { records: [cable] } });
  const center = { lat: 0, lon: 179.9 };
  for (const area of [
    { rect: { west: 177, east: -179, south: -1, north: 1 } },
    { radiusKm: 30 },
  ]) {
    const { count, items } = layerMatches(data, layerId, { center, ...area });
    assert.equal(count, 1);
    assert.equal(items.length, 1);
    const picked = describeEntity(data, items[0].identity);
    assert.deepEqual({ lat: picked.lat, lon: picked.lon }, part);
  }
  assert.equal(layerMatches(data, layerId, { center, radiusKm: 5 }).count, 0);
});

test('the globe view counts only the cap a camera at its height can see', () => {
  // From 10,000 km up the horizon is acos(6371/16371), about 67 degrees
  // from the centre: 60 degrees away is in view, 80 is over the horizon.
  const places = manager({
    'local-datacenters': {
      name: 'Data centers',
      records: [
        { id: 'near', name: 'Near', lat: 0, lon: 60 },
        { id: 'far', name: 'Far', lat: 0, lon: 80 },
      ],
    },
  });
  const center = { lat: 0, lon: 0 };
  const layer = places.layers.get('local-datacenters');
  const group = viewSummaryForLayer(places, layer, null, center, {
    hemisphere: true,
    heightM: 10_000_000,
  });
  assert.equal(group.count, 1);
  assert.equal(group.items[0].title, 'Near');
  assert.equal(
    viewSummaryForLayer(places, layer, null, center, { hemisphere: true })
      .count,
    2,
    'without a height, the hemisphere',
  );
});

test('GeoJSON lines and points share the same Nearby radius threshold', () => {
  const degreesAt = (km) => (km / EARTH_RADIUS_KM) * (180 / Math.PI);
  const near = { lat: degreesAt(24.99998), lon: 0 };
  const far = { lat: degreesAt(26), lon: 0 };
  const layerId = 'local-dams';
  const data = manager({
    [layerId]: {
      records: [
        { id: 'point', ...near },
        {
          id: 'line',
          key: 'geojson:id:line',
          ...far,
          [CONTEXT_LINES]: [contextLine([near, far])],
        },
      ],
    },
  });
  const nearby = nearbyForLayer(
    data,
    data.layers.get(layerId),
    { lat: 0, lon: 0 },
    { radiusKm: 25 },
  );
  assert.equal(nearby.count, 2);
  assert.equal(nearby.items[1].distanceKm, nearby.items[0].distanceKm);
});

test('a GeoJSON crest across the globe limb opens at its closest visible point', () => {
  const layerId = 'local-dams';
  const data = manager({
    [layerId]: {
      name: 'Dams',
      records: [
        {
          id: 'crest',
          key: 'geojson:id:crest',
          name: 'Horizon Crest',
          lat: 0,
          lon: 57,
          [CONTEXT_LINES]: [
            contextLine([
              { lat: 0, lon: 55 },
              { lat: 0, lon: 57 },
            ]),
          ],
        },
        {
          id: 'meridian',
          key: 'geojson:id:meridian',
          name: 'Meridian Crest',
          lat: 15,
          lon: 55,
          [CONTEXT_LINES]: [
            contextLine([
              { lat: -15, lon: 55 },
              { lat: 15, lon: 55 },
            ]),
          ],
        },
      ],
    },
  });
  const center = { lat: 0, lon: 60 };
  const group = viewSummaryForLayer(
    data,
    data.layers.get(layerId),
    null,
    center,
    {
      hemisphere: true,
      heightM: 5_000_000,
      eye: { lat: 0, lon: 0 },
    },
  );
  assert.equal(group?.count, 2);
  assert.deepEqual(
    group.items.map((row) => row.title),
    ['Horizon Crest', 'Meridian Crest'],
  );
  const card = describeEntity(data, group.items[0].identity);
  assert.ok(
    card.lon > 55.5 && card.lon < 56,
    'the anchor is just inside the limb',
  );
  assert.equal(describeEntity(data, card.identity).lon, card.lon);
  assert.equal(
    group.items[1].identity.lat,
    0,
    'a segment can show its middle while both ends are hidden',
  );
});

test("on a tilted globe view the horizon is the camera's, while rows rank from the centre", () => {
  // A camera 5,000 km above (0, 0) whose middle of the screen falls on
  // (0, 25): its horizon is about 56 degrees from (0, 0), so a place at
  // longitude 70 is behind the Earth, though only 45 degrees from the centre.
  const places = manager({
    'local-datacenters': {
      name: 'Data centers',
      records: [
        { id: 'near', name: 'Near', lat: 0, lon: 25 },
        { id: 'under', name: 'Under', lat: 0, lon: 0 },
        { id: 'behind', name: 'Behind', lat: 0, lon: 70 },
      ],
    },
  });
  const group = viewSummaryForLayer(
    places,
    places.layers.get('local-datacenters'),
    null,
    { lat: 0, lon: 25 },
    {
      hemisphere: true,
      heightM: 5_000_000,
      eye: { lat: 0, lon: 0 },
    },
  );
  assert.equal(group.count, 2);
  assert.deepEqual(
    group.items.map((item) => item.title),
    ['Near', 'Under'],
    'nearest the centre first',
  );
  assert.ok(group.items[0].distanceKm < 1, 'measured from the centre');
});

test('sites that share a key are told apart by where the identity says they are', () => {
  const sites = [
    {
      id: 'Amazon Web Services',
      name: 'Amazon Web Services',
      lat: -52.942,
      lon: -70.849,
    },
    {
      id: 'Amazon Web Services',
      name: 'Amazon Web Services',
      lat: -33.557,
      lon: -70.813,
    },
  ];
  const data = manager({
    'local-datacenters': { name: 'Datacenters', records: sites },
  });
  const identity = {
    layerId: 'local-datacenters',
    id: 'Amazon Web Services',
    label: 'Amazon Web Services',
    lat: -33.557,
    lon: -70.813,
  };
  assert.equal(findRecord(data, identity), sites[1]);
  const card = describeEntity(data, identity);
  assert.equal(card.lat, -33.557);
  // The card's own identity finds the same site again, as its refresh does.
  assert.equal(findRecord(data, card.identity), sites[1]);
});

test('a link is built only from a language code, and a level is not a warning', () => {
  const site = {
    id: 'X',
    name: 'X',
    lat: 1,
    lon: 1,
    wikipedia: 'evil.example/a#:Y',
    alert: 'green',
  };
  const data = manager({ 'local-dams': { name: 'Dams', records: [site] } });
  const card = describeEntity(data, {
    layerId: 'local-dams',
    id: 'X',
    lat: 1,
    lon: 1,
  });
  assert.deepEqual(card.links, []);
  assert.deepEqual(card.warnings, []);
});

test("a feature's description is the card's paragraph, not one of its facts", () => {
  const pier = {
    id: 'pier-1',
    name: 'Ferry pier',
    lat: 47.6,
    lon: -122.3,
    [CONTEXT_FEATURE]: {
      properties: {
        description: 'Old ferry   pier,\nrebuilt 1990',
        operator: 'Port',
      },
    },
  };
  const dm = manager({ places: { name: 'Places', records: [pier] } });
  const card = describeEntity(dm, { layerId: 'places', id: 'pier-1' });
  assert.equal(card.description, 'Old ferry pier, rebuilt 1990');
  assert.equal(
    card.facts.some((fact) => fact.field === 'description'),
    false,
  );

  const long = 'é'.repeat(999) + '😀😀';
  const told = describeEntity(dm, {
    layerId: 'places',
    id: 'told',
    record: { id: 'told', name: 'Told', description: long },
  });
  assert.equal(Array.from(told.description).length, 1000);
  assert.ok(told.description.endsWith('…'));
  assert.equal(
    describeEntity(dm, {
      layerId: 'places',
      id: 'quiet',
      record: { id: 'quiet', name: 'Quiet' },
    }).description,
    null,
  );
});

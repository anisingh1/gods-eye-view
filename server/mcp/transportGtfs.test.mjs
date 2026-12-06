import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { createTransportGtfs } from './transportGtfs.js';

const feed = {
  id: 'rail',
  name: 'Test Rail',
  defaultEnabled: true,
  center: { lat: 30, lon: 78 },
  loadRadiusKm: 100,
  staticGtfsUrl: 'https://operator.example/gtfs.zip',
};
const files = {
  'stops.txt': strToU8(
    'stop_id,stop_name,stop_lat,stop_lon,parent_station,platform_code,wheelchair_boarding\nparent,Example Station,30,78,,,1\np1,Example Station Platform 1,30,78,parent,1,1\nwrong,Other Station,30,78,,,2\n',
  ),
  'agency.txt': strToU8('agency_name\nExample Rail\n'),
  'routes.txt': strToU8(
    'route_id,route_long_name,route_type\nr1,Regional train,2\nr2,Bus route,3\n',
  ),
  'trips.txt': strToU8('trip_id,route_id\nt1,r1\nt2,r2\n'),
  'stop_times.txt': strToU8('trip_id,stop_id\nt1,p1\nt2,p1\n'),
};
test('GTFS joins only matched station platforms to rail routes and respects disabled feeds', async () => {
  let calls = 0;
  const service = createTransportGtfs({
    feeds: [feed, { ...feed, id: 'disabled', defaultEnabled: false }],
    fetchImpl: async () => {
      calls++;
      return new Response(zipSync(files));
    },
  });
  const result = await service.details(
    { name: 'Example Station', lat: 30, lon: 78 },
    'railway_station',
  );
  assert.equal(result.feeds.length, 1);
  assert.equal(result.feeds[0].status, 'ok');
  assert.deepEqual(
    result.feeds[0].routes.map((row) => row.name),
    ['Regional train'],
  );
  assert.deepEqual(
    result.feeds[0].stations.map((row) => row.id),
    ['parent', 'p1'],
  );
  assert.equal(result.feeds[0].stations[1].platform, '1');
  assert.equal(result.feeds[0].stations[1].wheelchair, 'accessible');
  await service.details(
    { name: 'Example Station', lat: 30, lon: 78 },
    'railway_station',
  );
  assert.equal(calls, 1);
  assert.equal(service.list().length, 1);
});
test('GTFS distinguishes absent coverage and oversized provider failure', async () => {
  const service = createTransportGtfs({
    feeds: [feed],
    fetchImpl: async () =>
      new Response('', { headers: { 'Content-Length': '999999999' } }),
  });
  assert.equal(
    (await service.details({ lat: -30, lon: -78 }, 'railway_station')).covered,
    false,
  );
  const result = await service.details(
    { name: 'Example Station', lat: 30, lon: 78 },
    'railway_station',
  );
  assert.equal(result.feeds[0].status, 'unavailable');
  assert.match(result.feeds[0].error, /too large/);
  const incomplete = createTransportGtfs({
    feeds: [feed],
    fetchImpl: async () =>
      new Response(zipSync({ 'stops.txt': files['stops.txt'] })),
  });
  const missing = await incomplete.details(
    { name: 'Example Station', lat: 30, lon: 78 },
    'railway_station',
  );
  assert.equal(missing.feeds[0].status, 'unavailable');
  assert.match(missing.feeds[0].error, /missing required station or timetable/);
});

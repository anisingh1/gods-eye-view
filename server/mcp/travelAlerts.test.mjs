import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravelAlerts } from './travelAlerts.js';

const now = () => Date.parse('2026-12-05T12:00:00Z');
const point = { lat: 30, lon: 78, country: 'IN' };
const root = 'https://sachet.ndma.gov.in/cap_public_website/';
const id = '1796495278745009';
function cap({
  polygon = '29,77 31,77 31,79 29,79 29,77',
  expires = '2026-12-06T12:00:00Z',
  link = false,
} = {}) {
  return `<cap:alert xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2"><cap:identifier>IN-${id}_9</cap:identifier><cap:status>Actual</cap:status><cap:scope>Public</cap:scope><cap:msgType>Alert</cap:msgType><cap:info><cap:language>en-IN</cap:language><cap:event>Heavy rain</cap:event><cap:expires>${expires}</cap:expires><cap:area><cap:areaDesc>Region</cap:areaDesc>${polygon ? `<cap:polygon>${polygon}</cap:polygon>` : ''}</cap:area>${link ? `<cap:parameter><cap:valueName>Polygon URL</cap:valueName><cap:value>${root}FetchPolygonXMLFile?identifier=${id}</cap:value></cap:parameter>` : ''}</cap:info></cap:alert>`;
}
test('SACHET HTML RSS presentation and namespaced CAP resolve official polygons before claiming a point match', async () => {
  const calls = [];
  const service = createTravelAlerts({
    now,
    fetchImpl: async (input) => {
      calls.push(input);
      if (String(input).endsWith('rss_india.xml'))
        return new Response(
          `<html><body><a href="${root}FetchXMLFile?identifier=${id}">Heavy rain</a></body></html>`,
        );
      if (String(input).includes('FetchPolygonXMLFile'))
        return new Response(
          `<alert><identifier>IN-${id}_9</identifier><polygon>29,77 31,77 31,79 29,79 29,77</polygon></alert>`,
        );
      return new Response(cap({ polygon: null, link: true }));
    },
  });
  const result = await service.active('auto', point);
  assert.equal(result.records[0].area_match, 'official_geometry');
  assert.equal(result.coverage_complete, true);
  assert.equal(calls.length, 3);
  const cached = await service.active('auto', point);
  assert.equal(calls.length, 3);
  assert.equal(cached.retrieved_at, result.retrieved_at);
});
test('expired/outside warnings are excluded; missing geographic data remains explicitly unresolved', async () => {
  for (const [body, count, complete] of [
    [cap({ expires: '2026-12-04T00:00:00Z' }), 0, true],
    [cap({ polygon: '10,10 11,10 11,11 10,11 10,10' }), 0, true],
    [cap({ polygon: null }), 1, false],
  ]) {
    const service = createTravelAlerts({
      now,
      fetchImpl: async (input) =>
        new Response(
          String(input).endsWith('rss_india.xml')
            ? `<rss><channel><item><link>${root}FetchXMLFile?identifier=${id}</link></item></channel></rss>`
            : body,
        ),
    });
    const result = await service.active('sachet', point);
    assert.equal(result.records.length, count);
    assert.equal(result.coverage_complete, complete);
    assert.match(result.limitation, /No alerts does not mean safe/);
  }
});
test('unapproved links never fetch; broken polygon identities and partial CAP failures remain explicit', async () => {
  let calls = 0;
  const unsafe = createTravelAlerts({
    now,
    fetchImpl: async () => {
      calls++;
      return new Response(
        '<html><a href="https://127.0.0.1/FetchXMLFile?identifier=1796495278745009">Bad</a></html>',
      );
    },
  });
  await assert.rejects(unsafe.active('auto', point), { code: 'malformed' });
  assert.equal(calls, 1);
  const service = createTravelAlerts({
    now,
    fetchImpl: async (input) => {
      if (String(input).endsWith('rss_india.xml'))
        return new Response(
          `<html><a href="${root}FetchXMLFile?identifier=${id}">Rain</a></html>`,
        );
      if (String(input).includes('FetchPolygonXMLFile'))
        return new Response(
          '<alert><identifier>wrong</identifier><polygon>29,77 31,77 31,79 29,79 29,77</polygon></alert>',
        );
      return new Response(cap({ polygon: null, link: true }));
    },
  });
  const result = await service.active('sachet', point);
  assert.equal(result.coverage_complete, false);
  assert.equal(result.records[0].area_match, 'unresolved_country_alert');
  assert.equal(result.records[0].spatial_error.code, 'malformed');
});
test('NWS null geometry retains provider point filtering; unsupported countries fail instead of implying safety', async () => {
  const service = createTravelAlerts({
    now,
    fetchImpl: async (input, init) => {
      assert.match(String(input), /alerts\/active\?point=/);
      assert.ok(init.headers['User-Agent']);
      return Response.json({
        features: [
          {
            geometry: null,
            properties: {
              id: 'official-id',
              event: 'Wind',
              severity: 'Moderate',
            },
          },
        ],
      });
    },
  });
  const data = await service.active('auto', {
    lat: 40.7,
    lon: -74,
    country: 'US',
  });
  assert.equal(data.records[0].area_match, 'provider_point_filter');
  await assert.rejects(service.active('auto', { ...point, country: 'JP' }), {
    code: 'unavailable',
  });
});

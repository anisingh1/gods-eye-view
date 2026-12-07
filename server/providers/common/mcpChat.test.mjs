import test from 'node:test';
import assert from 'node:assert/strict';
import {
  connectChatMcp,
  previousChatPlaces,
  drawingChatPlaces,
} from './mcpChat.js';
import { createLocalMcpServer } from '../../mcp/server.js';
import { textProtocols } from '../../../src/voice/textProtocol.js';
import { DATA_SOURCE_CATALOG } from '../../../src/tools/sourceCatalog.js';

test('expanded source discovery reaches the model with every provider and its exact parameter schema', async () => {
  const mcp = await connectChatMcp({
    signal: new AbortController().signal,
    createServer: () => createLocalMcpServer(),
  });
  const result = await mcp.call('list_data_sources', {});
  assert.equal(result.ok, true);
  assert.equal(result.data.sources.length, DATA_SOURCE_CATALOG.length);
  const weather = result.data.sources.find(
    (source) => source.id === 'travel-forecast-weatherbit',
  );
  assert.ok(weather.operations.forecast.properties.days);
  assert.deepEqual(weather.operations.forecast.required, ['lat', 'lon']);
  assert.ok(
    result.data.sources.find(
      (source) => source.id === 'travel-transit-transitland',
    ).operations.journeys,
  );
});

const hotel = {
  id: 'star',
  name: 'Hotel Star Villa',
  lat: 28.642178,
  lon: 77.217754,
};

test('the MCP route uses the previous hotel even when its follow-up name is misspelled', async () => {
  const calls = [];
  const mcp = await connectChatMcp({
    signal: new AbortController().signal,
    placeResults: [hotel],
    createServer: () => ({
      async handle(request) {
        if (request.method === 'tools/list')
          return {
            result: {
              tools: [
                { name: 'plan_route', description: 'Route', inputSchema: {} },
              ],
            },
          };
        if (request.method === 'tools/call') {
          calls.push(request.params);
          return {
            result: {
              structuredContent: {
                path_lon_lat: [
                  [77.21, 28.63],
                  [hotel.lon, hotel.lat],
                ],
              },
              content: [{ type: 'text', text: 'Route found' }],
            },
          };
        }
        return { result: {} };
      },
    }),
  });
  const from = { lat: 28.63, lon: 77.21 };
  const route = await mcp.call('plan_route', {
    from,
    to: { place: 'Hotel Star Vills' },
    mode: 'drive',
  });
  assert.equal(route.ok, true);
  assert.deepEqual(calls[0].arguments, {
    from,
    to: { lat: hotel.lat, lon: hotel.lon },
    mode: 'drive',
  });
  const refused = await mcp.call('plan_route', {
    from: { place: 'current location' },
    to: { place: hotel.name },
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /browser permission/);
  assert.equal(
    calls.length,
    1,
    'a current-location phrase is never sent to a global geocoder',
  );
});

for (const provider of ['openai', 'gemini']) {
  test(`${provider}: MCP drawings resolve IDs across two previous search groups`, async () => {
    const protocol = textProtocols[provider];
    const other = {
      ...hotel,
      id: 'other',
      name: 'Other Airport',
      lat: 30,
      lon: 78,
    };
    const conversation = [hotel, other].flatMap((row, i) =>
      protocol.results([
        {
          call: { id: `search-${i}`, name: 'search_places' },
          result: { ok: true, tool: 'search_places', data: { rows: [row] } },
        },
      ]),
    );
    const mcp = await connectChatMcp({
      signal: new AbortController().signal,
      drawingPlaces: drawingChatPlaces(conversation, provider),
      createServer: () => createLocalMcpServer(),
    });
    const result = await mcp.call('draw_map', {
      action: 'upsert',
      shapes: [hotel, other].map((row) => ({
        id: `circle-${row.id}`,
        type: 'circle',
        center: { place_id: row.id },
        radius_m: 200000,
      })),
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.data.shapes.map((shape) => shape.center),
      [hotel, other].map(({ lat, lon }) => ({ lat, lon })),
    );
    assert.equal(
      (
        await mcp.call('draw_map', {
          action: 'upsert',
          shapes: [
            {
              id: 'missing',
              type: 'circle',
              center: { place_id: 'referent:1' },
              radius_m: 200000,
            },
          ],
        })
      ).ok,
      false,
    );
  });

  test(`${provider}: prior MCP search receipts retain exact follow-up place identities`, () => {
    const protocol = textProtocols[provider];
    const messages = protocol.results([
      {
        call: { id: 'search', name: 'search_places' },
        result: { ok: true, tool: 'search_places', data: { rows: [hotel] } },
      },
    ]);
    assert.deepEqual(previousChatPlaces(messages, provider), [hotel]);
    messages.push(
      ...protocol.results([
        {
          call: { id: 'empty', name: 'places_nearby' },
          result: { ok: true, tool: 'places_nearby', data: { rows: [] } },
        },
      ]),
    );
    assert.deepEqual(previousChatPlaces(messages, provider), []);
  });
}

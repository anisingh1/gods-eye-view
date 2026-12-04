import test from 'node:test';
import assert from 'node:assert/strict';
import { connectChatMcp, previousChatPlaces } from './mcpChat.js';
import { textProtocols } from '../../../src/voice/textProtocol.js';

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

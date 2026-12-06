import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTransportDetails } from './transportContext.js';

test('transport enrichment uses the existing MCP tool and verifies the returned facility identity', async () => {
  const details = {
    place: { id: 'ChI_airport' },
    sources: { google: { status: 'ok' } },
  };
  const fetched = await loadTransportDetails('ChI_airport', {
    fetchImpl: async (url, init) => {
      assert.equal(url, '/mcp');
      assert.deepEqual(JSON.parse(init.body).params, {
        name: 'get_transport_details',
        arguments: { place_id: 'ChI_airport' },
      });
      return Response.json({
        result: { structuredContent: details, isError: false },
      });
    },
  });
  assert.deepEqual(fetched, details);
  await assert.rejects(
    loadTransportDetails('other', {
      fetchImpl: async () =>
        Response.json({ result: { structuredContent: details } }),
    }),
    /did not match/,
  );
});

test('transport enrichment exposes HTTP and MCP tool failures instead of returning empty details', async () => {
  await assert.rejects(
    loadTransportDetails('airport', {
      fetchImpl: async () => new Response(null, { status: 403 }),
    }),
    /HTTP 403/,
  );
  await assert.rejects(
    loadTransportDetails('airport', {
      fetchImpl: async () =>
        Response.json({
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Google is unavailable' }],
          },
        }),
    }),
    /Google is unavailable/,
  );
});

test('transport enrichment rejects oversized response bodies', async () => {
  await assert.rejects(
    loadTransportDetails('airport', {
      fetchImpl: async () => new Response(' '.repeat(512 * 1024 + 1)),
    }),
    /limit|large|exceed/i,
  );
});

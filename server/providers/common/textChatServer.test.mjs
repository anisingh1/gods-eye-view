import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createGeminiChatHandler } from '../gemini/chat.js';
import { chatSchema, createOpenAiChatHandler } from '../openai/chat.js';
import { GEV_REALTIME_TOOLS } from '../openai/tools.js';
import {
  realtimeDirectives,
  realtimeInstructions,
} from '../openai/instructions.js';
import { TEXT_WORDING, textInstructions } from './textInstructions.js';
import { connectChatMcp } from './mcpChat.js';
import { createLocalMcpServer } from '../../mcp/server.js';

const tools = [
  {
    name: 'fly_to',
    description: 'Fly',
    parameters: {
      type: 'object',
      properties: { lat: { type: 'number', minimum: -90, maximum: 90 } },
      required: ['lat'],
      additionalProperties: false,
    },
  },
];
const providers = {
  gemini: {
    create: createGeminiChatHandler,
    input: { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
    reply: (bad = false) => ({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              {
                thoughtSignature: 'opaque',
                functionCall: {
                  name: 'fly_to',
                  id: 'c',
                  args: { lat: bad ? 100 : 1 },
                },
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 7,
        candidatesTokenCount: 2,
        totalTokenCount: 10,
        thoughtsTokenCount: 1,
      },
    }),
  },
  openai: {
    create: createOpenAiChatHandler,
    input: { messages: [{ role: 'user', content: 'Hello' }] },
    reply: (bad = false) => ({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                type: 'function',
                id: 'c',
                function: {
                  name: 'fly_to',
                  arguments: bad ? '{' : '{"lat":1}',
                },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
    }),
  },
};

for (const [name, provider] of Object.entries(providers)) {
  test(`${name}: transport MCP receipts reach both the next agent round and browser Context`, async (t) => {
    const place = {
      id: 'ChI_airport',
      name: 'Example Airport',
      lat: 30,
      lon: 78,
      type: 'airport',
      types: ['airport'],
    };
    const bodies = [];
    const f = await fixture(
      t,
      provider,
      async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        return Response.json(
          agentReply(
            name,
            bodies.length === 1
              ? [
                  {
                    name: 'get_transport_details',
                    args: { place_id: place.id, sources: ['google'] },
                  },
                ]
              : [],
          ),
        );
      },
      {
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer: (settings) =>
              createLocalMcpServer({
                ...settings,
                fetchImpl: async () => Response.json({ place }),
              }),
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.toolTrace, [
      { tool: 'get_transport_details', transport: 'mcp', ok: true },
    ]);
    assert.equal(result.mapResults[0].tool, 'get_transport_details');
    assert.equal(result.mapResults[0].data.place.id, place.id);
    assert.ok(JSON.stringify(bodies[1]).includes('aircraft_jet_approval'));
  });
  test(`${name}: a genuine MCP drawing call returns a browser command and tool receipt`, async (t) => {
    let rounds = 0;
    const f = await fixture(t, provider, async () =>
      Response.json(
        agentReply(
          name,
          ++rounds === 1
            ? [
                {
                  name: 'draw_map',
                  args: {
                    action: 'upsert',
                    shapes: [
                      {
                        id: 'airport-buffer',
                        type: 'circle',
                        center: { lat: 31, lon: 77 },
                        radius_m: 200000,
                      },
                    ],
                  },
                },
              ]
            : [],
        ),
      ),
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.toolTrace, [
      { tool: 'draw_map', transport: 'mcp', ok: true },
    ]);
    assert.equal(result.mapResults[0].data.shapes[0].radius_m, 200000);
    assert.equal(result.mapResults[0].data.requires_browser_render, true);
    assert.equal(rounds, 2);
  });

  test(`${name}: all earlier chat messages reach every backend LLM round beyond 96 messages`, async (t) => {
    const protocol = (await import('../../../src/voice/textProtocol.js'))
      .textProtocols[name];
    const history = Array.from({ length: 55 }, (_, i) => [
      protocol.user(i === 0 ? 'Find hotels in Delhi' : `Follow-up ${i}`),
      protocol.note(i === 0 ? 'Hotel Star Villa is in Delhi.' : `Answer ${i}`),
    ]).flat();
    history.push(protocol.user('Give me directions to that hotel'));
    const bodies = [];
    const f = await fixture(t, provider, async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const conversation =
        name === 'openai' ? body.messages.slice(1) : body.contents;
      assert.deepEqual(conversation.slice(0, history.length), history);
      return Response.json(
        agentReply(
          name,
          bodies.length === 1
            ? [
                {
                  name: 'list_data_sources',
                  args: {},
                },
              ]
            : [],
        ),
      );
    });
    const response = await f.send(protocol.request(history));
    assert.equal(response.status, 200);
    await response.json();
    assert.equal(bodies.length, 2);
    const conversation =
      name === 'openai' ? bodies[1].messages.slice(1) : bodies[1].contents;
    assert.ok(
      conversation.length > history.length,
      'the next model round also includes the current MCP exchange',
    );
  });

  test(`${name}: successful MCP directions reach the browser with source geometry`, async (t) => {
    let rounds = 0;
    const geometry = [
      [77.2197, 28.6328],
      [77.218, 28.64],
      [77.217754, 28.642178],
    ];
    const f = await fixture(
      t,
      provider,
      async () =>
        Response.json(
          agentReply(
            name,
            ++rounds === 1
              ? [
                  {
                    name: 'plan_route',
                    args: {
                      from: { lat: 28.6328, lon: 77.2197 },
                      to: { lat: 28.642178, lon: 77.217754 },
                      mode: 'drive',
                    },
                  },
                ]
              : [],
          ),
        ),
      {
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer: (settings) =>
              createLocalMcpServer({
                ...settings,
                fetchImpl: async (url) => {
                  assert.equal(new URL(url).pathname, '/api/route');
                  return Response.json({
                    ok: true,
                    geometry,
                    distanceM: 1612,
                    durationS: 152,
                  });
                },
              }),
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.mapResults[0].tool, 'plan_route');
    assert.deepEqual(result.mapResults[0].data.path_lon_lat, [
      [77.2197, 28.6328],
      [77.218, 28.64],
      [77.21775, 28.64218],
    ]);
    assert.equal(result.mapResults[0].data.distance_m, 1612);
    assert.equal(rounds, 2);
  });

  test(`${name}: successful MCP place searches reach the browser as map results`, async (t) => {
    let rounds = 0;
    const f = await fixture(
      t,
      provider,
      async () =>
        Response.json(
          agentReply(
            name,
            ++rounds === 1
              ? [
                  {
                    name: 'search_places',
                    args: {
                      query: 'hotels',
                      area: { lat: 29.47, lon: 79.65, radius_km: 5 },
                    },
                  },
                ]
              : [],
          ),
        ),
      {
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer: (settings) =>
              createLocalMcpServer({
                ...settings,
                fetchImpl: async (url) => {
                  assert.equal(
                    new URL(url).pathname,
                    '/api/google/text-search',
                  );
                  return Response.json({
                    places: [
                      {
                        id: 'hotel',
                        name: 'Hotel',
                        latitude: 29.47,
                        longitude: 79.65,
                      },
                    ],
                  });
                },
              }),
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.mapResults[0].tool, 'search_places');
    assert.equal(result.mapResults[0].data.rows[0].id, 'hotel');
    assert.equal(result.mapResults[0].data.rows[0].lat, 29.47);
    assert.equal(rounds, 2);
  });
}

function agentReply(name, calls = [], text = 'Answer from source data') {
  const response = providers[name].reply();
  if (name === 'openai') {
    response.choices[0] = {
      message: {
        role: 'assistant',
        content: calls.length ? null : text,
        ...(calls.length
          ? {
              tool_calls: calls.map((call, index) => ({
                id: `agent-${index}`,
                type: 'function',
                function: {
                  name: call.name,
                  arguments: JSON.stringify(call.args),
                },
              })),
            }
          : {}),
      },
      finish_reason: calls.length ? 'tool_calls' : 'stop',
    };
  } else
    response.candidates[0] = {
      content: {
        role: 'model',
        parts: calls.length
          ? calls.map((call, index) => ({
              functionCall: { ...call, id: `agent-${index}` },
            }))
          : [{ text }],
      },
      finishReason: 'STOP',
    };
  return response;
}

for (const [name, provider] of Object.entries(providers)) {
  test(`${name}: each backend model round consumes the existing cost throttle`, async (t) => {
    let requests = 0;
    const f = await fixture(
      t,
      provider,
      async () => {
        requests++;
        return Response.json(
          agentReply(name, [{ name: 'list_data_sources', args: {} }]),
        );
      },
      { resolveRateLimit: () => '1' },
    );
    const response = await f.send();
    assert.equal(response.status, 429);
    const body = await response.json();
    assert.equal(body.code, 'RATE_LIMITED');
    assert.equal(body.usage.totalTokens, 10);
    assert.equal(
      requests,
      1,
      'internal rounds cannot amplify the provider request allowance',
    );
  });
  test(`${name}: backend MCP call budget stops oversized plans before execution`, async (t) => {
    const f = await fixture(t, provider, async () =>
      Response.json(
        agentReply(
          name,
          Array.from({ length: 17 }, () => ({
            name: 'list_data_sources',
            args: {},
          })),
        ),
      ),
    );
    const response = await f.send();
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, 'TOOL_LIMIT');
  });

  test(`${name}: cancellation interrupts an MCP call even when its transport never settles`, async (t) => {
    let started = false;
    let sourceSignal;
    const f = await fixture(
      t,
      provider,
      async () =>
        Response.json(
          agentReply(name, [{ name: 'list_data_sources', args: {} }]),
        ),
      {
        timeoutMs: 40,
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer(settings) {
              const server = createLocalMcpServer(settings);
              return {
                handle(message, context) {
                  if (message.method !== 'tools/call')
                    return server.handle(message, context);
                  started = true;
                  sourceSignal = context.signal;
                  return new Promise(() => {});
                },
              };
            },
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 504);
    assert.equal(started, true);
    assert.equal(sourceSignal.aborted, true);
  });

  test(`${name}: backend discovers MCP tools and completes a multi-source-tool turn without browser execution`, async (t) => {
    const methods = [];
    const sourceRequests = [];
    const bodies = [];
    const calls = [
      { name: 'list_data_sources', args: { source: 'gnss-integrity' } },
      {
        name: 'read_data_source',
        args: {
          source: 'gnss-integrity',
          operation: 'snapshot',
          parameters: { lat: 10, lon: 20 },
        },
      },
    ];
    const f = await fixture(
      t,
      provider,
      async (_url, init) => {
        const body = JSON.parse(init.body);
        bodies.push(body);
        return Response.json(
          agentReply(
            name,
            bodies.length <= 2 ? [calls[bodies.length - 1]] : [],
          ),
        );
      },
      {
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer(settings) {
              const server = createLocalMcpServer({
                ...settings,
                fetchImpl: async (url) => {
                  sourceRequests.push(String(url));
                  return Response.json({
                    rows: [{ lat: 10, lon: 20, score: 0.3 }],
                    stale: true,
                  });
                },
              });
              return {
                handle(message, context) {
                  methods.push(message.method);
                  return server.handle(message, context);
                },
              };
            },
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(bodies.length, 3);
    const offered =
      name === 'openai'
        ? bodies[0].tools.map(({ function: tool }) => tool.name)
        : bodies[0].tools[0].functionDeclarations.map(({ name }) => name);
    assert.ok(offered.includes('read_data_source'));
    assert.ok(
      !offered.includes('panel_request'),
      'app-only MCP tools cannot be invoked by the model',
    );
    assert.equal(body.exchanges.length, 4);
    assert.equal(body.usage.totalTokens, 30);
    assert.deepEqual(
      body.toolTrace,
      calls.map(({ name: tool }) => ({ tool, transport: 'mcp', ok: true })),
    );
    assert.deepEqual(methods, [
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
      'tools/call',
    ]);
    assert.deepEqual(sourceRequests, [
      `${f.origin}/api/gnss-integrity?lat=10&lon=20`,
    ]);
    assert.match(JSON.stringify(bodies[2]), /"stale\\?":true/);
    const followup =
      name === 'openai'
        ? {
            messages: [
              ...provider.input.messages,
              ...body.exchanges,
              body.content,
              { role: 'user', content: 'And now?' },
            ],
          }
        : {
            contents: [
              ...provider.input.contents,
              ...body.exchanges,
              body.content,
              { role: 'user', parts: [{ text: 'And now?' }] },
            ],
          };
    assert.equal(
      (await f.send(followup)).status,
      200,
      'server-owned exchanges remain valid conversation history',
    );
  });

  test(`${name}: the backend agent reads wildlife through MCP without a map layer`, async (t) => {
    const bodies = [];
    const f = await fixture(
      t,
      provider,
      async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        return Response.json(
          agentReply(
            name,
            bodies.length === 1
              ? [
                  {
                    name: 'read_data_source',
                    args: {
                      source: 'wildlife-sightings',
                      operation: 'observations',
                      area: { bbox: [-124, 47, -122, 49] },
                      parameters: { taxon_name: 'Orcinus orca' },
                    },
                  },
                ]
              : [],
          ),
        );
      },
      {
        connectMcp: (options) =>
          connectChatMcp({
            ...options,
            createServer: (settings) =>
              createLocalMcpServer({
                ...settings,
                fetchImpl: async (url) => {
                  assert.equal(
                    new URL(url).origin,
                    'https://api.inaturalist.org',
                  );
                  const time = new Date(Date.now() - 3_600_000).toISOString();
                  return Response.json({
                    total_results: 1,
                    results: [
                      {
                        id: 123,
                        geojson: { type: 'Point', coordinates: [-123, 48] },
                        quality_grade: 'research',
                        observed_on: time.slice(0, 10),
                        time_observed_at: time,
                        taxon: { name: 'Orcinus orca' },
                        private_location: 'never expose',
                      },
                    ],
                  });
                },
              }),
          }),
      },
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.toolTrace, [
      { tool: 'read_data_source', transport: 'mcp', ok: true },
    ]);
    assert.equal(bodies.length, 2);
    assert.match(JSON.stringify(bodies[1]), /inaturalist:123/);
    assert.doesNotMatch(JSON.stringify(bodies[1]), /never expose/);
    assert.equal(result.exchanges.length, 2);
    assert.equal(
      result.toolResults,
      undefined,
      'no wildlife action needs browser execution',
    );
  });

  test(`${name}: mixed UI and MCP calls execute data only on the backend and return receipts`, async (t) => {
    const f = await fixture(t, provider, async () =>
      Response.json(
        agentReply(name, [
          { name: 'list_data_sources', args: { source: 'news' } },
          { name: 'fly_to', args: { lat: 1 } },
        ]),
      ),
    );
    const response = await f.send();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.toolResults.length, 1);
    assert.equal(result.toolResults[0].index, 0);
    assert.equal(result.toolResults[0].result.ok, true);
    assert.deepEqual(
      result.toolTrace.map(({ tool }) => tool),
      ['list_data_sources'],
    );
  });

  test(`${name}: invalid mixed batches cannot execute their valid MCP calls`, async (t) => {
    const f = await fixture(t, provider, async () =>
      Response.json(
        agentReply(name, [
          { name: 'list_data_sources', args: { source: 'news' } },
          { name: 'fly_to', args: { lat: 100 } },
        ]),
      ),
    );
    const result = await (await f.send()).json();
    assert.equal(result.invalidCalls.length, 1);
    assert.deepEqual(result.toolTrace, []);
  });
}
async function fixture(t, provider, fetchImpl, overrides = {}) {
  const calls = [];
  const handler = provider.create({
    tools,
    resolveApiKey: () => 'fixture-only',
    resolveRateLimit: () => '0',
    resolveHost: () => '',
    resolveAllowedHosts: () => '',
    environment: {},
    fetchImpl:
      fetchImpl ||
      (async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body), options });
        return Response.json(provider.reply(true));
      }),
    ...overrides,
  });
  const server = http.createServer((req, res) => void handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    calls,
    origin,
    raw: (options, body) =>
      new Promise((resolve, reject) => {
        const request = http.request(origin, options, (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              body: text ? JSON.parse(text) : null,
            }),
          );
        });
        request.on('error', reject);
        if (body === undefined) request.end();
        else request.end(body);
      }),
    send: (input) =>
      fetch(origin, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(input ?? provider.input),
      }),
  };
}
for (const [name, provider] of Object.entries(providers)) {
  test(`${name} text route validates calls, retains usage and only accepts paired history`, async (t) => {
    const f = await fixture(t, provider);
    const response = await f.send();
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.invalidCalls[0].index, 0);
    assert.equal(body.usage.totalTokens, 10);
    assert.equal(body.usage.outputTokens, 3);
    const nullCall = provider.reply();
    if (name === 'gemini')
      nullCall.candidates[0].content.parts[0].functionCall.args = null;
    else nullCall.choices[0].message.tool_calls[0].function.arguments = 'null';
    const nullFixture = await fixture(t, provider, async () =>
      Response.json(nullCall),
    );
    const nullBody = await (await nullFixture.send()).json();
    assert.equal(nullBody.invalidCalls.length, 1);
    assert.match(nullBody.invalidCalls[0].error, /must be an object/);

    const input =
      name === 'gemini'
        ? {
            contents: [
              ...provider.input.contents,
              body.content,
              {
                role: 'user',
                parts: [
                  {
                    functionResponse: {
                      name: 'fly_to',
                      id: 'c',
                      response: { ok: false, error: 'Invalid' },
                    },
                  },
                ],
              },
            ],
          }
        : {
            messages: [
              ...provider.input.messages,
              body.content,
              { role: 'tool', tool_call_id: 'c', content: '{"ok":false}' },
            ],
          };
    assert.equal((await f.send(input)).status, 200);
    const orphan =
      name === 'gemini'
        ? { contents: [...input.contents.slice(0, -1)] }
        : { messages: input.messages.slice(0, -1) };
    assert.equal((await f.send(orphan)).status, 400);
    assert.equal(
      (await f.send({ ...provider.input, model: 'caller-model' })).status,
      400,
    );
    if (name === 'openai') {
      assert.equal(
        f.calls[0].url,
        'https://api.openai.com/v1/chat/completions',
      );
      assert.equal(f.calls[0].body.stream, false);
      assert.equal(f.calls[0].body.n, 1);
      assert.equal(f.calls[0].body.model, 'gpt-4.1-mini');
      assert.equal(f.calls[0].body.messages[0].role, 'system');
      assert.equal(
        (await f.send({ messages: [{ role: 'system', content: 'override' }] }))
          .status,
        400,
      );
    }
  });
  test(
    `${name} client disconnect aborts upstream and cancels a late body`,
    {
      timeout: 5000,
    },
    async (t) => {
      let finish,
        signal,
        cancelled = 0,
        ready;
      const acquired = new Promise((resolve) => (ready = resolve));
      // A deadline this far out cannot be what aborts the upstream call.
      const f = await fixture(
        t,
        provider,
        (_url, options) => {
          signal = options.signal;
          ready();
          return new Promise((resolve) => (finish = resolve));
        },
        { timeoutMs: 1e9 },
      );
      const request = http.request(f.origin, {
        method: 'POST',
        headers: { Origin: f.origin, 'Content-Type': 'application/json' },
      });
      request.on('error', () => {});
      request.end(JSON.stringify(provider.input));
      await acquired;
      const aborted = once(signal, 'abort');
      request.destroy();
      await aborted;
      assert.equal(signal.aborted, true);
      finish({
        body: {
          cancel: async () => {
            cancelled++;
          },
        },
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.ok(cancelled > 0);
    },
  );
  test(`${name} invalid upstream content still returns reported usage`, async (t) => {
    const f = await fixture(t, provider, async () =>
      Response.json({
        ...provider.reply(),
        ...(name === 'gemini' ? { candidates: [] } : { choices: [] }),
      }),
    );
    const response = await f.send();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).usage.totalTokens, 10);
  });
  test(`${name} route refuses bad methods, media types and bodies before upstream`, async (t) => {
    const f = await fixture(t, provider, undefined, { timeoutMs: 2000 });
    const json = { Origin: f.origin, 'Content-Type': 'application/json' };
    const get = await f.raw({ method: 'GET', headers: { Origin: f.origin } });
    assert.equal(get.status, 405);
    assert.equal(get.headers.allow, 'POST');
    const text = await f.raw(
      {
        method: 'POST',
        headers: { Origin: f.origin, 'Content-Type': 'text/plain' },
      },
      JSON.stringify(provider.input),
    );
    assert.equal(text.status, 415);
    // The declared length alone refuses; the short body never completes it.
    const declared = await f.raw(
      { method: 'POST', headers: { ...json, 'Content-Length': 600 * 1024 } },
      '{}',
    );
    assert.equal(declared.status, 413);
    const streamed = await f.raw(
      { method: 'POST', headers: { ...json, 'Transfer-Encoding': 'chunked' } },
      JSON.stringify({ ...provider.input, padding: 'x'.repeat(600 * 1024) }),
    );
    assert.equal(streamed.status, 413);
    assert.equal(f.calls.length, 0);
  });
  test(`${name} route names a missing key without calling upstream`, async (t) => {
    const f = await fixture(t, provider, undefined, {
      resolveApiKey: () => ' ',
    });
    const response = await f.send();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: 'Add an API key in Provider Settings',
      code: 'API_KEY_MISSING',
    });
    assert.equal(f.calls.length, 0);
  });
  test(
    `${name} upstream deadline answers 504 and aborts the call`,
    {
      timeout: 5000,
    },
    async (t) => {
      let signal;
      const f = await fixture(
        t,
        provider,
        (_url, options) => {
          signal = options.signal;
          return new Promise(() => {});
        },
        { timeoutMs: 50 },
      );
      const response = await f.send();
      assert.equal(response.status, 504);
      assert.equal(signal.aborted, true);
    },
  );
  test(`${name} route refuses redirects and unexpected destinations`, async (t) => {
    const f = await fixture(t, provider);
    assert.equal((await f.send()).status, 200);
    assert.equal(f.calls[0].options.redirect, 'error');
    const moved = await fixture(t, provider, async () => {
      const response = Response.json(provider.reply());
      Object.defineProperty(response, 'url', {
        value: 'https://example.test/',
      });
      return response;
    });
    assert.equal((await moved.send()).status, 502);
    const redirected = await fixture(t, provider, async () => {
      const response = Response.json(provider.reply());
      Object.defineProperty(response, 'redirected', { value: true });
      return response;
    });
    assert.equal((await redirected.send()).status, 502);
  });
  test(`${name} route caps the upstream response and never echoes the key`, async (t) => {
    const large = await fixture(t, provider, async () =>
      Response.json({ ...provider.reply(), padding: 'x'.repeat(600 * 1024) }),
    );
    assert.equal((await large.send()).status, 502);
    const echo = provider.reply();
    if (name === 'gemini')
      echo.candidates[0].content.parts = [{ text: 'key fixture-only' }];
    else
      echo.choices[0].message = {
        role: 'assistant',
        content: 'key fixture-only',
      };
    const echoed = await fixture(t, provider, async () => Response.json(echo));
    const response = await echoed.send();
    assert.equal(response.status, 502);
    assert.ok(!(await response.text()).includes('fixture-only'));
  });
  test(`${name} upstream 429 and 503 keep their status and a sane Retry-After`, async (t) => {
    for (const [status, retryAfter, expected] of [
      [429, '7', '7'],
      [503, '7200', '3600'],
      [429, 'Wed, 21 Oct 2015 07:28:00 GMT', undefined],
      [500, '7', undefined],
    ]) {
      const f = await fixture(t, provider, async () =>
        Response.json({}, { status, headers: { 'Retry-After': retryAfter } }),
      );
      const response = await f.send();
      assert.equal(response.status, status === 500 ? 502 : status);
      assert.equal(response.headers.get('retry-after') ?? undefined, expected);
      assert.deepEqual(await response.json(), {
        error: 'Could not connect. Try again.',
        ...(status === 429 ? { code: 'RATE_LIMITED' } : {}),
      });
    }
  });
  test(`${name} rejected key cools down until it changes or the window ends`, async (t) => {
    for (const status of [401, 403]) {
      let clock = 1_000_000;
      let key = 'fixture-only';
      let upstream = 0;
      const f = await fixture(
        t,
        provider,
        async () => {
          upstream++;
          return Response.json({}, { status });
        },
        { now: () => clock, resolveApiKey: () => key },
      );
      assert.equal((await f.send()).status, 502);
      const cooling = await f.send();
      assert.equal(cooling.status, 502);
      assert.equal(cooling.headers.get('retry-after'), '60');
      assert.equal(upstream, 1, 'a rejected key must not reach upstream again');
      key = 'replacement-key';
      assert.equal((await f.send()).status, 502);
      assert.equal(upstream, 2, 'a new key is tried at once');
      clock += 59_000;
      assert.equal((await f.send()).status, 502);
      assert.equal(upstream, 2);
      clock += 1_000;
      assert.equal((await f.send()).status, 502);
      assert.equal(upstream, 3, 'the cooldown ends after a minute');
    }
  });
  test(`${name} an invalid-key 400 cools down like 401, and every refusal names the key`, async (t) => {
    let upstream = 0;
    let body = {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        details: [{ reason: 'API_KEY_INVALID' }],
      },
    };
    const f = await fixture(t, provider, async () => {
      upstream++;
      return Response.json(body, { status: 400 });
    });
    const first = await f.send();
    assert.equal(first.status, 502);
    assert.equal((await first.json()).code, 'API_KEY_REJECTED');
    const cooling = await f.send();
    assert.equal((await cooling.json()).code, 'API_KEY_REJECTED');
    assert.equal(upstream, 1, 'the rejected key is not sent again');
    // Any other 400 is a plain failure and does not cool the key down.
    body = { error: { code: 400, status: 'INVALID_ARGUMENT' } };
    const plain = await fixture(t, provider, async () => {
      upstream++;
      return Response.json(body, { status: 400 });
    });
    const other = await plain.send();
    assert.equal(other.status, 502);
    assert.equal((await other.json()).code, undefined);
    await plain.send();
    assert.equal(upstream, 3);
  });
  test(`${name} a 403 or an out-of-credit 429 cools down with its own code`, async (t) => {
    for (const [status, body, code] of [
      [
        403,
        { error: { code: 'unsupported_country_region_territory' } },
        'ACCESS_DENIED',
      ],
      [429, { error: { code: 'insufficient_quota' } }, 'QUOTA_EXCEEDED'],
    ]) {
      let upstream = 0;
      const f = await fixture(t, provider, async () => {
        upstream++;
        return Response.json(body, { status });
      });
      const first = await f.send();
      assert.equal(first.status, 502);
      assert.equal((await first.json()).code, code);
      const cooling = await f.send();
      assert.equal((await cooling.json()).code, code);
      assert.equal(upstream, 1, `${code} is not retried at once`);
    }
  });
  test(`${name} only an exact invalid-key reason marks a 400 as a rejected key`, async (t) => {
    let upstream = 0;
    const f = await fixture(t, provider, async () => {
      upstream++;
      return Response.json(
        { error: { code: 400, message: 'Field API_KEY_INVALID is unknown' } },
        { status: 400 },
      );
    });
    const reply = await f.send();
    assert.equal(reply.status, 502);
    assert.equal((await reply.json()).code, undefined);
    await f.send();
    assert.equal(upstream, 2);
  });
  test(`${name} refusal bodies are read within 16 KB and released when unread`, async (t) => {
    // An oversized error body is not parsed, so its reason does not count.
    const padded = await fixture(t, provider, async () =>
      Response.json(
        {
          error: {
            message: 'x'.repeat(20 * 1024),
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        },
        { status: 400 },
      ),
    );
    const reply = await padded.send();
    assert.equal(reply.status, 502);
    assert.equal((await reply.json()).code, undefined);
    // A 401 body is never read, and is cancelled rather than left open.
    let cancelled = false;
    const unread = await fixture(
      t,
      provider,
      async () =>
        new Response(
          new ReadableStream({
            pull: () => {},
            cancel: () => {
              cancelled = true;
            },
          }),
          { status: 401 },
        ),
    );
    assert.equal((await (await unread.send()).json()).code, 'API_KEY_REJECTED');
    assert.equal(cancelled, true);
  });
  test(`${name} uses Google Places for place searches even when Overpass is configured`, async (t) => {
    for (const overpass of [false, true]) {
      const f = await fixture(t, provider, undefined, {
        tools: GEV_REALTIME_TOOLS,
        overpassConfigured: () => overpass,
      });
      assert.equal((await f.send()).status, 200);
      const { body } = f.calls[0];
      const offered =
        name === 'openai'
          ? body.tools.map((tool) => tool.function.name)
          : body.tools[0].functionDeclarations.map((tool) => tool.name);
      const prompt =
        name === 'openai'
          ? body.messages[0].content
          : body.systemInstruction.parts[0].text;
      assert.equal(offered.includes('osm_query'), false);
      assert.equal(prompt.includes('osm_query'), false);
      assert.ok(offered.includes('search_places'));
      assert.ok(offered.includes('places_nearby'));
      assert.match(prompt, /ALL place\/POI searches/);
      assert.match(prompt, /airports in Himachal Pradesh/);
      assert.match(
        prompt,
        /never describe a limited search as a complete regional inventory/,
      );
      assert.ok(offered.includes('resolve_area'));
      // Chat Completions answers 400 invalid_function_parameters for a
      // pattern with Unicode property classes, as resolve_area's area ids
      // use; OpenAI chat leaves those patterns out.
      if (name === 'openai')
        assert.doesNotMatch(JSON.stringify(body.tools), /\\\\[pP]\{/);
    }
  });
  test(`${name} throttled replies say they are rate limited`, async (t) => {
    const local = await fixture(t, provider, undefined, {
      resolveRateLimit: () => '1',
    });
    await local.send();
    const limited = await local.send();
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).code, 'RATE_LIMITED');
    const upstream = await fixture(t, provider, async () =>
      Response.json({}, { status: 429, headers: { 'Retry-After': '7' } }),
    );
    const busy = await upstream.send();
    assert.equal(busy.status, 429);
    assert.equal(busy.headers.get('retry-after'), '7');
    assert.equal((await busy.json()).code, 'RATE_LIMITED');
  });
  test(`${name} chat throttle follows the provider throttle unless set`, async (t) => {
    const burst = async (overrides, count) => {
      const f = await fixture(t, provider, undefined, overrides);
      const statuses = [];
      for (let i = 0; i < count; i++) statuses.push((await f.send()).status);
      return { statuses, calls: f.calls.length, last: f };
    };
    const unset = await burst(
      {
        resolveRateLimit: () => undefined,
        resolveProviderRateLimit: () => undefined,
      },
      31,
    );
    assert.equal(
      unset.calls,
      30,
      'the default cap is the provider default, 30',
    );
    assert.equal(unset.statuses.at(-1), 429);
    const follows = await burst(
      { resolveRateLimit: () => '', resolveProviderRateLimit: () => '2' },
      3,
    );
    assert.deepEqual(follows.statuses, [200, 200, 429]);
    const own = await burst(
      { resolveRateLimit: () => '3', resolveProviderRateLimit: () => '2' },
      4,
    );
    assert.deepEqual(own.statuses, [200, 200, 200, 429]);
    const off = await burst(
      { resolveRateLimit: () => '0', resolveProviderRateLimit: () => '2' },
      4,
    );
    assert.deepEqual(off.statuses, [200, 200, 200, 200]);
    const capped = await fixture(t, provider, undefined, {
      resolveRateLimit: () => '1',
    });
    assert.equal((await capped.send()).status, 200);
    const refused = await capped.send();
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('retry-after'), '60');
    assert.deepEqual(await refused.json(), {
      error: 'Could not connect. Try again.',
      code: 'RATE_LIMITED',
    });
  });
}

test('text adapts speech wording while retaining shared Radio and annotation policies', () => {
  const directives = realtimeDirectives();
  assert.equal(realtimeInstructions(), directives.join('\n'));
  const text = textInstructions();
  assert.match(text, /text-only chat/);
  assert.ok(!text.includes('mic session is active'));
  for (const line of directives.filter(
    (line) =>
      (line.includes('radio') && !line.startsWith('PREAMBLES:')) ||
      line.startsWith('annotate_map results:'),
  ))
    assert.ok(text.includes(line));
});

test('every spoken phrase chat rewrites still occurs in the voice directives', () => {
  const voice = realtimeDirectives().join('\n');
  const text = textInstructions();
  for (const [spoken, written] of TEXT_WORDING) {
    assert.ok(voice.includes(spoken), `voice directives lost "${spoken}"`);
    assert.ok(!text.includes(spoken), `chat still says "${spoken}"`);
    assert.ok(text.includes(written), `chat lacks "${written}"`);
  }
});

test('chat throttles read their own variables and fall back per provider', async (t) => {
  const names = [
    'GEV_RATELIMIT_OPENAI_CHAT_PER_MIN',
    'GEV_RATELIMIT_OPENAI_PER_MIN',
    'GEV_RATELIMIT_GEMINI_CHAT_PER_MIN',
    'GEV_RATELIMIT_GEMINI_PER_MIN',
  ];
  const saved = Object.fromEntries(names.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
  const allowed = async (provider, count) => {
    const f = await fixture(t, provider, undefined, {
      resolveRateLimit: undefined,
    });
    let ok = 0;
    for (let i = 0; i < count; i++) if ((await f.send()).status === 200) ok++;
    return ok;
  };
  for (const key of names) delete process.env[key];
  process.env.GEV_RATELIMIT_OPENAI_PER_MIN = '2';
  process.env.GEV_RATELIMIT_GEMINI_PER_MIN = '3';
  assert.equal(await allowed(providers.openai, 5), 2);
  assert.equal(await allowed(providers.gemini, 5), 3);
  process.env.GEV_RATELIMIT_OPENAI_CHAT_PER_MIN = '4';
  process.env.GEV_RATELIMIT_GEMINI_CHAT_PER_MIN = '0';
  assert.equal(await allowed(providers.openai, 6), 4);
  assert.equal(await allowed(providers.gemini, 6), 6);
});

const AZURE_CHAT_ENV = {
  AZURE_OPENAI_API_KEY: 'azure-fixture-key',
  AZURE_OPENAI_ENDPOINT: 'https://fixture.openai.azure.com',
  AZURE_OPENAI_DEPLOYMENT: 'agent-deployment',
};

test('Azure chat completes backend MCP source calls without an OpenAI key on the same connection', async (t) => {
  const environment = { ...AZURE_CHAT_ENV };
  const upstreams = [];
  const sourceRequests = [];
  const planned = [
    { name: 'list_data_sources', args: {} },
    {
      name: 'read_data_source',
      args: {
        source: 'gnss-integrity',
        operation: 'snapshot',
        parameters: { lat: 10, lon: 20 },
      },
    },
  ];
  const f = await fixture(
    t,
    providers.openai,
    async (url, init) => {
      upstreams.push({
        url,
        headers: init.headers,
        body: JSON.parse(init.body),
      });
      Object.assign(environment, {
        AZURE_OPENAI_API_KEY: 'rotated-fixture-key',
        AZURE_OPENAI_ENDPOINT: 'https://next.services.ai.azure.com',
        AZURE_OPENAI_DEPLOYMENT: 'next-deployment',
      });
      return Response.json(
        agentReply(
          'openai',
          planned[upstreams.length - 1] ? [planned[upstreams.length - 1]] : [],
        ),
      );
    },
    {
      environment,
      resolveApiKey: () => '',
      connectMcp: (options) =>
        connectChatMcp({
          ...options,
          createServer: (settings) =>
            createLocalMcpServer({
              ...settings,
              fetchImpl: async (url) => {
                sourceRequests.push(String(url));
                return Response.json({
                  rows: [{ lat: 10, lon: 20, score: 0.3 }],
                });
              },
            }),
        }),
    },
  );
  const history = Array.from({ length: 55 }, (_, i) => [
    {
      role: 'user',
      content: i === 0 ? 'Find hotels in Delhi' : `Follow-up ${i}`,
    },
    {
      role: 'assistant',
      content: i === 0 ? 'Hotel Star Villa is in Delhi.' : `Answer ${i}`,
    },
  ]).flat();
  history.push({ role: 'user', content: 'Give me directions to that hotel' });
  const response = await f.send({ messages: history });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(upstreams.length, 3);
  for (const { url, headers, body } of upstreams) {
    assert.equal(
      url,
      'https://fixture.openai.azure.com/openai/v1/chat/completions',
    );
    assert.equal(headers['api-key'], AZURE_CHAT_ENV.AZURE_OPENAI_API_KEY);
    assert.equal(headers.Authorization, undefined);
    assert.equal(body.model, AZURE_CHAT_ENV.AZURE_OPENAI_DEPLOYMENT);
    assert.deepEqual(
      body.messages.slice(1, history.length + 1),
      history,
      'every Azure model round carries the complete prior conversation',
    );
    assert.ok(
      body.tools.some(({ function: tool }) => tool.name === 'read_data_source'),
    );
  }
  assert.deepEqual(
    result.toolTrace,
    planned.map(({ name }) => ({
      tool: name,
      transport: 'mcp',
      ok: true,
    })),
  );
  assert.deepEqual(sourceRequests, [
    `${f.origin}/api/gnss-integrity?lat=10&lon=20`,
  ]);
  assert.equal(result.usage.totalTokens, 30);
  assert.ok(
    !JSON.stringify(result).includes(AZURE_CHAT_ENV.AZURE_OPENAI_API_KEY),
  );
});

test('Azure accepts resource and v1 base endpoints and uses deployment names verbatim', async (t) => {
  for (const endpoint of [
    'https://fixture.openai.azure.com/',
    'https://fixture.openai.azure.com/openai/v1/',
    'https://fixture.services.ai.azure.com/openai/v1',
  ]) {
    const f = await fixture(t, providers.openai, undefined, {
      environment: {
        ...AZURE_CHAT_ENV,
        AZURE_OPENAI_ENDPOINT: endpoint,
        AZURE_OPENAI_DEPLOYMENT: 'realtime-team-text-chat',
      },
    });
    assert.equal((await f.send()).status, 200);
    assert.equal(f.calls[0].body.model, 'realtime-team-text-chat');
    assert.equal(
      new URL(f.calls[0].url).pathname,
      '/openai/v1/chat/completions',
    );
  }
});

test('incomplete or unsafe Azure configuration never falls back to the OpenAI key', async (t) => {
  for (const override of [
    { AZURE_OPENAI_ENDPOINT: '' },
    { AZURE_OPENAI_DEPLOYMENT: '' },
    { AZURE_OPENAI_DEPLOYMENT: 'not a deployment' },
    ...[
      'not-a-url',
      'http://fixture.openai.azure.com',
      'https://api.openai.com',
      'https://fixture.openai.azure.com.attacker.test',
      'https://user:password@fixture.openai.azure.com',
      'https://fixture.openai.azure.com:8443',
      'https://fixture.openai.azure.com/other/path',
      'https://fixture.openai.azure.com/?api-version=old',
      'https://fixture.openai.azure.com/#fragment',
    ].map((endpoint) => ({ AZURE_OPENAI_ENDPOINT: endpoint })),
  ]) {
    const f = await fixture(t, providers.openai, undefined, {
      environment: { ...AZURE_CHAT_ENV, ...override },
    });
    const response = await f.send();
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'AZURE_OPENAI_CONFIG_INVALID');
    assert.equal(f.calls.length, 0);
  }
});

test('an absent Azure key preserves the existing OpenAI route and authorization', async (t) => {
  const f = await fixture(t, providers.openai, undefined, {
    environment: { ...AZURE_CHAT_ENV, AZURE_OPENAI_API_KEY: ' ' },
  });
  assert.equal((await f.send()).status, 200);
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(f.calls[0].options.headers.Authorization, 'Bearer fixture-only');
  assert.equal(f.calls[0].options.headers['api-key'], undefined);
});

test('a rejected Azure key fails closed and uses the existing rejected-key cooldown', async (t) => {
  const upstreams = [];
  const f = await fixture(
    t,
    providers.openai,
    async (url) => {
      upstreams.push(url);
      return Response.json({}, { status: 401 });
    },
    { environment: { ...AZURE_CHAT_ENV } },
  );
  assert.equal((await f.send()).status, 502);
  const cooling = await f.send();
  assert.equal(cooling.status, 502);
  assert.equal((await cooling.json()).code, 'API_KEY_REJECTED');
  assert.deepEqual(upstreams, [
    'https://fixture.openai.azure.com/openai/v1/chat/completions',
  ]);
});

test('the ChatGPT OAuth lock also refuses Azure chat', async (t) => {
  const f = await fixture(t, providers.openai, undefined, {
    environment: { ...AZURE_CHAT_ENV, GEV_PREFER_CODEX_OAUTH: 'true' },
  });
  const response = await f.send();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'CODEX_OAUTH_REQUIRED');
  assert.equal(f.calls.length, 0);
});

test('the ChatGPT OAuth lock refuses OpenAI chat but not Gemini chat', async (t) => {
  for (const [value, code] of [
    ['true', 'CODEX_OAUTH_REQUIRED'],
    ['maybe', 'CODEX_OAUTH_REQUIRED'],
    ['false', undefined],
  ]) {
    const environment = { GEV_PREFER_CODEX_OAUTH: value };
    const openai = await fixture(t, providers.openai, undefined, {
      environment,
    });
    const response = await openai.send();
    const body = await response.json();
    assert.equal(response.status, code ? 503 : 200);
    assert.equal(body.code, code);
    if (code) {
      assert.equal(typeof body.error, 'string');
      assert.equal(openai.calls.length, 0, 'the API key must not be billed');
    }
    const gemini = await fixture(t, providers.gemini, undefined, {
      environment,
    });
    assert.equal((await gemini.send()).status, 200);
  }
});

test('OpenAI empty tool arrays are removed before history is returned', async (t) => {
  const f = await fixture(t, providers.openai, async () =>
    Response.json({
      choices: [
        {
          message: { role: 'assistant', content: 'Hello', tool_calls: [] },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  );
  const body = await (await f.send()).json();
  assert.equal(body.content.tool_calls, undefined);
});

test('OpenAI chat schemas drop only the patterns Chat Completions refuses', () => {
  assert.match(JSON.stringify(GEV_REALTIME_TOOLS), /\\\\[pP]\{/);
  assert.deepEqual(
    chatSchema({
      type: 'object',
      properties: {
        id: { type: 'string', pattern: '^ne:[\\p{L}]+$', maxLength: 80 },
        code: { type: 'string', pattern: '^[A-Z]{2}$' },
        list: { type: 'array', items: [{ pattern: '\\P{N}' }] },
      },
    }),
    {
      type: 'object',
      properties: {
        id: { type: 'string', maxLength: 80 },
        code: { type: 'string', pattern: '^[A-Z]{2}$' },
        list: { type: 'array', items: [{}] },
      },
    },
  );
});

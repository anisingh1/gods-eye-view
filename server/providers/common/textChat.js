import { readRequestBody } from './request.js';
import {
  clientKey,
  makeCostRateLimiter,
  resolvePerMinuteCap,
} from './rate-limit.js';
import { waitForSignal } from '../../../src/sources/requestDeadline.js';
import { readResponseJsonCapped } from '../../../src/sources/httpBody.js';
import { isGeminiRequestOriginAllowed } from '../gemini/request.js';
import { parseUsage, chatSchema } from './textTools.js';
import {
  connectChatMcp,
  MCP_CHAT_GUIDANCE,
  previousChatPlaces,
  drawingChatPlaces,
} from './mcpChat.js';
import { CHAT_LOCATION_TOOL } from '../../../src/voice/chatLocations.js';
import { textProtocols } from '../../../src/voice/textProtocol.js';

const MAX_BYTES = 512 * 1024;
const FAILURE = 'Could not connect. Try again.';
// A rejected key is not retried upstream for this long, unless the key changes.
const REJECTED_KEY_COOLDOWN_MS = 60_000;

// What an upstream failure says about the key or the account. Gemini answers
// an invalid key with 400 and an ErrorInfo reason, not 401; OpenAI answers an
// account without credit with 429 insufficient_quota, which waiting won't fix.
// A 403 is the key's project, region or permissions, so it cools down too but
// does not blame the key. Only small error bodies are read.
async function upstreamRefusal(response, signal) {
  const { status } = response;
  if (status === 401) return 'API_KEY_REJECTED';
  if (status === 403) return 'ACCESS_DENIED';
  if (![400, 429].includes(status)) return null;
  let error;
  try {
    error = (await readResponseJsonCapped(response, 16 * 1024, signal))?.error;
  } catch {
    return null;
  }
  if (
    status === 400 &&
    Array.isArray(error?.details) &&
    error.details.some((detail) => detail?.reason === 'API_KEY_INVALID')
  )
    return 'API_KEY_REJECTED';
  if (status === 429 && error?.code === 'insufficient_quota')
    return 'QUOTA_EXCEEDED';
  return null;
}

// Pass through only a delay in whole seconds, capped at an hour.
function upstreamRetryAfter(response) {
  const value = String(response.headers?.get?.('retry-after') ?? '').trim();
  if (!/^\d{1,6}$/.test(value)) return null;
  return String(Math.min(Math.max(Number(value), 1), 3600));
}

export function createTextChatHandler({
  provider,
  prepare,
  parse,
  fetchImpl = (...args) => fetch(...args),
  resolveApiKey,
  resolveCredentials = () => ({ apiKey: resolveApiKey() }),
  resolveHost = () => process.env.HOST,
  resolveAllowedHosts = () => process.env.GEV_ALLOWED_HOSTS,
  resolveRateLimit = () =>
    process.env[`GEV_RATELIMIT_${provider.toUpperCase()}_CHAT_PER_MIN`],
  // An unset chat throttle follows the provider's own cost throttle.
  resolveProviderRateLimit = () => undefined,
  providerPerMin = 30,
  // Returns { error, code } when the route must refuse before any key is used.
  refuse = () => null,
  now = Date.now,
  timeoutMs = 60000,
  connectMcp = connectChatMcp,
} = {}) {
  let limiter;
  let rejected = null;
  return async (req, res) => {
    if (req.aborted || res.destroyed || res.writableEnded) return;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (status, value, code) => {
      if (req.aborted || res.destroyed || res.writableEnded) return;
      res.statusCode = status;
      if (status >= 400) res.setHeader('Connection', 'close');
      let serialized = JSON.stringify(
        typeof value === 'string'
          ? { error: value, ...(code ? { code } : {}) }
          : value,
      );
      if (Buffer.byteLength(serialized) > MAX_BYTES) {
        res.statusCode = 413;
        serialized = JSON.stringify({
          error: 'Agent response exceeded the response budget',
        });
      }
      res.end(serialized);
    };
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return reply(405, 'Method not allowed');
    }
    const lifetime = new AbortController();
    const disconnect = () => {
      if (!res.writableEnded) lifetime.abort();
    };
    req.once('aborted', disconnect);
    res.once('close', disconnect);
    const timer = setTimeout(() => lifetime.abort(), timeoutMs);
    timer.unref?.();
    let response;
    let usage = null;
    try {
      if (
        !isGeminiRequestOriginAllowed(req, resolveHost(), resolveAllowedHosts())
      )
        return reply(403, FAILURE);
      const refusal = refuse();
      if (refusal) return reply(503, refusal.error, refusal.code);
      // Keep every MCP/model round on the same connection during key rotation.
      const credentials = resolveCredentials();
      if (credentials.error)
        return reply(503, credentials.error, credentials.code);
      const apiKey = String(credentials.apiKey || '').trim();
      if (!apiKey)
        return reply(
          503,
          'Add an API key in Provider Settings',
          'API_KEY_MISSING',
        );
      if (rejected && (rejected.key !== apiKey || now() >= rejected.until))
        rejected = null;
      if (rejected) {
        res.setHeader(
          'Retry-After',
          String(Math.max(1, Math.ceil((rejected.until - now()) / 1000))),
        );
        return reply(502, FAILURE, rejected.code);
      }
      if (limiter === undefined)
        limiter = makeCostRateLimiter(
          resolveRateLimit(),
          resolvePerMinuteCap(resolveProviderRateLimit(), providerPerMin),
        );
      if (limiter && !limiter(clientKey(req))) {
        res.setHeader('Retry-After', '60');
        return reply(429, FAILURE, 'RATE_LIMITED');
      }
      if (
        !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')
      )
        return reply(415, FAILURE);
      if (Number(req.headers['content-length']) > MAX_BYTES)
        return reply(413, FAILURE);
      const raw = await readRequestBody(req, MAX_BYTES, lifetime.signal);
      let input;
      try {
        input = JSON.parse(raw);
      } catch {
        return reply(400, FAILURE);
      }
      const prepared = prepare(input, credentials);
      if (!prepared) return reply(400, FAILURE);
      if (prepared.errorStatus) return reply(prepared.errorStatus, FAILURE);
      const { endpoint, body, headers } = prepared;
      // Use the socket's own endpoint, never a caller-provided Host.
      const { localAddress, localPort, encrypted } = req.socket;
      const address = localAddress.includes(':')
        ? `[${localAddress}]`
        : localAddress;
      const conversation =
        provider === 'openai' ? body.messages : body.contents;
      const mcp = await connectMcp({
        apiBase: `${encrypted ? 'https' : 'http'}://${address}:${localPort}`,
        signal: lifetime.signal,
        placeResults: previousChatPlaces(conversation, provider),
        drawingPlaces: drawingChatPlaces(conversation, provider),
      });
      const nativeTools =
        provider === 'openai'
          ? body.tools.map(({ function: tool }) => ({ ...tool }))
          : body.tools[0].functionDeclarations.map(
              ({ parametersJsonSchema, ...tool }) => ({
                ...tool,
                parameters: parametersJsonSchema,
              }),
            );
      const activeTools = [
        ...new Map(
          [
            ...nativeTools.filter(
              ({ name }) => !['analyst_query', 'osm_query'].includes(name),
            ),
            CHAT_LOCATION_TOOL,
            ...mcp.definitions,
          ].map((tool) => [tool.name, tool]),
        ).values(),
      ];
      if (provider === 'openai') {
        body.tools = activeTools.map(({ name, description, parameters }) => ({
          type: 'function',
          function: {
            name,
            description,
            parameters: chatSchema(parameters),
            strict: false,
          },
        }));
        body.messages[0].content += MCP_CHAT_GUIDANCE;
      } else {
        body.tools = [
          {
            functionDeclarations: activeTools.map(
              ({ name, description, parameters }) => ({
                name,
                description,
                parametersJsonSchema: parameters,
              }),
            ),
          },
        ];
        body.systemInstruction.parts[0].text += MCP_CHAT_GUIDANCE;
      }
      const protocol = textProtocols[provider];
      const exchanges = [];
      const toolTrace = [];
      const mapResults = [];
      const lastUser = conversation.findLastIndex((item) =>
        protocol.isUser(item),
      );
      let totalCalls = conversation
        .slice(lastUser + 1)
        .reduce(
          (count, item) =>
            count +
            (provider === 'openai'
              ? (item.tool_calls?.length ?? 0)
              : (item.parts?.filter((part) => part.functionCall).length ?? 0)),
          0,
        );
      let unknownUsage = false;
      for (let round = 0; round < 8; round++) {
        if (round > 0 && limiter && !limiter(clientKey(req))) {
          res.setHeader('Retry-After', '60');
          return reply(429, { error: FAILURE, code: 'RATE_LIMITED', usage });
        }
        if (Buffer.byteLength(JSON.stringify(body)) > MAX_BYTES)
          return reply(413, {
            error: 'Agent context exceeded the request budget',
            usage,
          });
        lifetime.signal.throwIfAborted();
        const acquisition = Promise.resolve(
          fetchImpl(endpoint, {
            method: 'POST',
            redirect: 'error',
            signal: lifetime.signal,
            headers: { 'Content-Type': 'application/json', ...headers(apiKey) },
            body: JSON.stringify(body),
          }),
        );
        void acquisition.then(
          (late) => {
            response = late;
            if (lifetime.signal.aborted)
              void late.body?.cancel().catch(() => {});
          },
          () => {},
        );
        response = await waitForSignal(acquisition, lifetime.signal);
        lifetime.signal.throwIfAborted();
        if (response.redirected || (response.url && response.url !== endpoint))
          throw new Error('Unexpected destination');
        if (!response.ok) {
          const refusal = await upstreamRefusal(response, lifetime.signal);
          if (refusal) {
            void response.body?.cancel().catch(() => {});
            rejected = {
              key: apiKey,
              code: refusal,
              until: now() + REJECTED_KEY_COOLDOWN_MS,
            };
            return reply(
              502,
              usage ? { error: FAILURE, code: refusal, usage } : FAILURE,
              refusal,
            );
          }
          void response.body?.cancel().catch(() => {});
          if (![429, 503].includes(response.status))
            return reply(502, usage ? { error: FAILURE, usage } : FAILURE);
          const retryAfter = upstreamRetryAfter(response);
          if (retryAfter) res.setHeader('Retry-After', retryAfter);
          return reply(response.status, {
            error: FAILURE,
            ...(usage ? { usage } : {}),
            ...(response.status === 429 ? { code: 'RATE_LIMITED' } : {}),
          });
        }
        const data = await readResponseJsonCapped(
          response,
          MAX_BYTES,
          lifetime.signal,
        );
        lifetime.signal.throwIfAborted();
        const nextUsage = parseUsage(provider, data);
        unknownUsage ||= nextUsage === null;
        usage = unknownUsage
          ? null
          : usage
            ? Object.fromEntries(
                Object.keys(nextUsage).map((key) => [
                  key,
                  usage[key] + nextUsage[key],
                ]),
              )
            : nextUsage;
        const result = parse(data, activeTools);
        if (!result || JSON.stringify(result).includes(apiKey))
          return reply(502, { error: FAILURE, usage });
        const { content, calls } = protocol.decode(result);
        if (!calls.length || result.invalidCalls?.length)
          return reply(200, {
            ...result,
            usage,
            exchanges,
            toolTrace,
            mapResults,
          });
        totalCalls += calls.length;
        if (totalCalls > 16)
          return reply(422, {
            error: 'Agent tool-call limit reached; narrow the question',
            code: 'TOOL_LIMIT',
            usage,
          });
        const toolResults = [];
        for (const [index, call] of calls.entries()) {
          if (!mcp.has(call.name)) continue;
          const result = await mcp.call(call.name, call.args ?? {});
          if (JSON.stringify(result).includes(apiKey))
            return reply(502, { error: FAILURE, usage });
          toolResults.push({ index, result });
          if (
            result.ok &&
            [
              'search_places',
              'places_nearby',
              'plan_route',
              'draw_map',
              'get_transport_details',
            ].includes(call.name)
          )
            mapResults.push({ tool: call.name, data: result.data });
          toolTrace.push({ tool: call.name, transport: 'mcp', ok: result.ok });
        }
        if (toolResults.length !== calls.length)
          return reply(200, {
            ...result,
            usage,
            exchanges,
            toolTrace,
            toolResults,
            mapResults,
          });
        const completed = [
          content,
          ...protocol.results(
            calls.map((call, index) => ({
              call,
              result: toolResults[index].result,
            })),
          ),
        ];
        exchanges.push(...completed);
        conversation.push(...completed);
      }
      reply(422, {
        error: 'Agent step limit reached; narrow the question',
        code: 'TOOL_LIMIT',
        usage,
      });
    } catch (error) {
      reply(
        error?.code === 'BODY_TOO_LARGE'
          ? 413
          : lifetime.signal.aborted
            ? 504
            : 502,
        { error: FAILURE, usage },
      );
    } finally {
      if (lifetime.signal.aborted)
        void response?.body?.cancel().catch(() => {});
      clearTimeout(timer);
      req.off('aborted', disconnect);
      res.off('close', disconnect);
    }
  };
}

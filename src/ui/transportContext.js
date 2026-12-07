import { readResponseJsonCapped } from '../sources/httpBody.js';
import { MCP_PROTOCOL_VERSIONS } from '../tools/mcp/protocol.js';

/** Reuse the local MCP tool, including its Google identity and source policies. */
export async function loadTransportDetails(
  placeId,
  { signal, fetchImpl = globalThis.fetch } = {},
) {
  const deadline = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
    : AbortSignal.timeout(60000);
  const response = await fetchImpl('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'mcp-protocol-version': MCP_PROTOCOL_VERSIONS[0],
    },
    signal: deadline,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'get_transport_details',
        arguments: { place_id: placeId },
      },
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `Transport details request failed (HTTP ${response.status})`,
    );
  }
  const payload = await readResponseJsonCapped(response, 512 * 1024, deadline);
  if (payload.error || payload.result?.isError)
    throw new Error(
      payload.error?.message ||
        payload.result?.content?.find((item) => item.type === 'text')?.text ||
        'Transport details are unavailable',
    );
  const details = payload.result?.structuredContent;
  if (details?.place?.id !== placeId || !details.sources)
    throw new Error('Transport details did not match the selected place');
  return details;
}

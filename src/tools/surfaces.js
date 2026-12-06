/**
 * Which surfaces offer each tool. A tool is on every surface unless this
 * table turns it off; edit an entry to turn a tool on or off for MCP, voice,
 * or both. Applications can pass overrides when they compose a surface.
 * Tools off a surface stay reachable from tools that combine others, such as
 * situation_brief using get_weather.
 */

import { ToolError } from './catalog.js';

export const SURFACES = Object.freeze(['mcp', 'voice']);

const voiceOff = Object.freeze({ voice: false });

export const TOOL_SURFACES = Object.freeze({
  list_data_sources: voiceOff,
  read_data_source: voiceOff,
  draw_map: voiceOff,
  get_transport_details: voiceOff,
  read_transport_publication: voiceOff,
  search_flight_offers: voiceOff,
  search_ground_journeys: voiceOff,
  plan_transit_journey: voiceOff,
  get_destination_forecast: voiceOff,
  get_travel_alerts: voiceOff,
  get_flight_status: voiceOff,
  get_travel_provider_status: voiceOff,
  // Voice runs inside the app, so a link to it adds nothing.
  show_in_gods_eye_view: voiceOff,
  // Only the Locus panel calls this, to load the app.
  panel_request: voiceOff,
  // Voice receives text only, so tools that answer with an image are off.
  get_weather_map: voiceOff,
  get_recent_imagery: voiceOff,
  get_earthquakes: voiceOff,
  get_active_fires: voiceOff,
  find_infrastructure: voiceOff,
});

/**
 * The tools a surface offers, in their original order. `overrides` uses the
 * table's shape and wins over it, such as `{ get_weather_map: { voice: true } }`.
 * An override naming an unknown tool or surface throws, so a typo cannot
 * silently do nothing.
 */
export function toolsForSurface(tools, surface, overrides = {}) {
  if (!SURFACES.includes(surface))
    throw new TypeError(`Unknown tool surface: ${surface}`);
  const names = new Set(tools.map((tool) => tool.name));
  for (const [name, entry] of Object.entries(overrides)) {
    if (!names.has(name)) throw new TypeError(`Unknown tool: ${name}`);
    for (const key of Object.keys(entry)) {
      if (!SURFACES.includes(key))
        throw new TypeError(`Unknown tool surface for ${name}: ${key}`);
    }
  }
  return tools.filter(
    (tool) =>
      (overrides[tool.name]?.[surface] ??
        TOOL_SURFACES[tool.name]?.[surface]) !== false,
  );
}

/**
 * A view of a composed catalog that lists and calls only the tools a surface
 * offers. Tools that combine others still reach the whole catalog, so a
 * composite such as situation_brief keeps its sections on every surface.
 */
export function catalogForSurface(catalog, surface, overrides = {}) {
  const offered = new Set(
    toolsForSurface(catalog.list(), surface, overrides).map(
      (tool) => tool.name,
    ),
  );
  return Object.freeze({
    list: () => catalog.list().filter((tool) => offered.has(tool.name)),
    get: (name) => (offered.has(name) ? catalog.get(name) : undefined),
    async call(name, args, options) {
      if (!offered.has(name))
        throw new ToolError(
          'unsupported',
          `No tool named ${name} is available`,
        );
      return catalog.call(name, args, options);
    },
  });
}

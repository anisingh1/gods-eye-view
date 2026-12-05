# MCP tool inventory

Verified against the local server's `tools/list` on 2026-12-04.
The app exposes **27 MCP tools: 26 model-visible tools and one panel-only tool**.
Being listed does not guarantee a provider is configured, online, or has coverage.

The descriptions below are the exact strings returned by `tools/list` at the
verification date. The agent also receives input schemas and system instructions;
it does not choose tools from their descriptions alone. Update this inventory
when tool registration, descriptions, or visibility changes.

## Discovery

| Tool and definition                                  | Agent-visible description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [list_data_sources](../src/tools/queries/sources.js) | Discover all data sources and their MCP query tools, including imagery and feeds not enabled on the map. Give source to see its read operations and exact parameter schemas. Availability, credentials and coverage are checked when invoked; a listing is not proof that a feed is online.                                                                                                                                                                                                                                                                        |
| [read_data_source](../src/tools/queries/sources.js)  | Read fresh source data independently of map layers. First call list_data_sources with source to discover supported operations and exact parameters. Supports wildlife sightings (iNaturalist and Acartia, backend only), air-quality stations/model samples, GNSS, GhostMaps catalog, shipwrecks, drone airspace, news, rail, weather history including EUMETSAT, street photographs, library datasets and raster overlays. Results are bounded; inspect truncated_paths and never interpret omitted rows as absent. Raster images are not numerical observations. |

## Places, routing and transport

| Tool and definition                                      | Agent-visible description                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [search_places](../src/tools/queries/places.js)          | Find businesses, landmarks and other points of interest matching a query within an area, using Google Places. Use for airport, hotel, hospital, school and other place/category searches. Include the named region in query. Results are limited to five matches within at most 50 km of the area center; not an exhaustive inventory. |
| [places_nearby](../src/tools/queries/places.js)          | Notable places around a point within a radius, most notable first, using Google Places.                                                                                                                                                                                                                                                |
| [plan_route](../src/tools/queries/places.js)             | Walking, driving or cycling route between two locations over OpenStreetMap, with distance, duration and a simplified path.                                                                                                                                                                                                             |
| [get_transit_vehicles](../src/tools/queries/mobility.js) | Live positions of buses, trains and other transit vehicles in an area from public GTFS-Realtime feeds, optionally for one route.                                                                                                                                                                                                       |
| [get_traffic_flow](../src/tools/queries/mobility.js)     | Live road traffic in a city-sized area from TomTom: average speed as a share of free-flow speed, congested and closed road length, and a breakdown by road category.                                                                                                                                                                   |

**Known description mismatch:** `search_places` describes a 50 km search limit,
but the [Google request](../server/providers/places/google.js) uses
`locationBias`, not a strict radius restriction. Five results is the app's
configured cap, not a general Google Places API limit. The tool filters results
against the resolved area's bounding box, not an exact administrative polygon.

## Weather and hazards

| Tool and definition                                        | Agent-visible description                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [get_weather](../src/tools/queries/environment.js)         | Current weather at a location: conditions, temperature, feels-like, precipitation, cloud cover, wind and visibility.                                                                                                                                                                                                                            |
| [get_weather_map](../src/tools/queries/atmosphere.js)      | The latest NOAA weather map image over an area: precipitation radar (contiguous US), regional or global infrared satellite clouds, or lightning density (the Americas). Returns the image itself.                                                                                                                                               |
| [get_wind](../src/tools/queries/atmosphere.js)             | Forecast wind 10 m above ground at a location from the GFS or IFS global model: speed and the direction it blows from.                                                                                                                                                                                                                          |
| [get_earthquakes](../src/tools/queries/hazards.js)         | Earthquakes of magnitude 2.5 or more from the USGS feed for the last 24 hours, strongest first. Optionally limited to an area and a minimum magnitude.                                                                                                                                                                                          |
| [get_active_fires](../src/tools/queries/hazards.js)        | Satellite fire detections from NASA FIRMS in the last 24 hours (or the 24 hours to window_end, when the source names one) within an area, most intense (fire radiative power) first. Optionally limited to a minimum fire radiative power in megawatts and a confidence level — the same filter as the Active Fires layer's intensity controls. |
| [get_cyclones](../src/tools/queries/environment.js)        | Active tropical cyclones from the NOAA National Hurricane Center and Central Pacific Hurricane Center, and from the Joint Typhoon Warning Center elsewhere, optionally limited to an area.                                                                                                                                                      |
| [get_fire_perimeters](../src/tools/queries/environment.js) | Mapped wildfire perimeters from the US WFIGS service in an area, largest first, with size, containment, cause, personnel, and `last_growth`: when each was last mapped (WFIGS mapping time, else the record's last edit).                                                                                                                       |
| [get_bhote_koshi_flood](../src/tools/queries/events.js)    | The 26 August 2026 Bhote Koshi outburst flood in Nepal as Locus maps it: the evidence trail of geolocated public witness posts from the collapse to Devighat in story order, the mapped flood path, and the before and after satellite imagery. A visualization, not an official hazard model; capture times are unverified.                    |

## Geography, imagery and infrastructure

| Tool and definition                                                | Agent-visible description                                                                                                                                                                                                         |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [get_recent_imagery](../src/tools/queries/imagery.js)              | The most recent clear satellite image of an area from NASA Harmonized Landsat and Sentinel-2 (30 m), falling back to the VIIRS daily overview. Areas up to 1000 km across. Returns the image itself.                              |
| [get_terrain_height](../src/tools/queries/environment.js)          | Ground elevation above sea level at up to 20 points, with the geoid and ellipsoid heights.                                                                                                                                        |
| [get_map_features](../src/tools/queries/environment.js)            | Named OpenStreetMap features at a location: the administrative areas containing it, named parks, land uses and water nearby, or monuments and memorials within 2.5 km.                                                            |
| [find_infrastructure](../src/tools/queries/infrastructure.js)      | Datacenters (with operator and capacity) or dams (with river and power output) mapped in OpenStreetMap within an area, nearest the center first.                                                                                  |
| [find_submarine_cables](../src/tools/queries/cables.js)            | Undersea telecommunication cables and landing points from the TeleGeography map: those passing through or landing in an area, and/or those whose name matches, with any facts the data gives (owners, status, length, landings…). |
| [find_military_installations](../src/tools/queries/environment.js) | Military installations mapped in OpenStreetMap within an area of at most 10° on each side, nearest the center first.                                                                                                              |

## Briefings, radio and presentation

| Tool and definition                                       | Agent-visible description                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [get_regional_brief](../src/tools/queries/environment.js) | What and where a location is, its current weather, and recent news headlines for the region.                                                                                                                                                                                                                                                                                                              |
| [situation_brief](../src/tools/queries/brief.js)          | One overview of an area: current weather, recent earthquakes, active fires and tropical cyclones, each summarized with its top items. Sections that are unavailable are marked as such.                                                                                                                                                                                                                   |
| [find_radio_stations](../src/tools/queries/media.js)      | Internet radio stations from a directory of popular Radio Browser stations, not every station, by area and/or a search term matched against name, tags, language and country. Each result includes the broadcaster's public stream URL.                                                                                                                                                                   |
| [show_in_gods_eye_view](../src/tools/queries/share.js)    | Shows a view in Locus: in clients that display apps, the live Locus globe in the conversation; everywhere, a link that opens it. Pass the view another answer returned, or describe one: an area framed from above or a camera position, with chosen data layers and map, with marks drawn on the map, or opening street-level photos (Google Street View, Mapillary, KartaView or Panoramax) at a place. |

## Panel-only tool

This tool is returned by MCP discovery but filtered out of the chat model's tools.

| Tool and definition                                   | Description                                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [panel_request](../src/tools/queries/panelRequest.js) | Loads a file or data for the Locus panel from the app's server. Only the panel calls this; it does not answer questions. |

## Map drawing

| Tool and definition                         | Agent-visible description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [draw_map](../src/tools/queries/drawing.js) | Draw pins, lines, polygons and WGS84 geodesic-radius circles on the live typed-chat map. Use stable shape IDs to upsert/update or remove individual drawings; clear removes only this tool's drawings and only when explicitly requested. For a 200 km circle use radius_m:200000. Centers/vertices accept exact lat/lon or place_id from earlier Google Places search receipts, including multiple searches in conversation history; never use referent:n or guess coordinates. Drawings persist across searches for the page lifetime, with at most 100 shapes. Returns a rendering command, not proof it was displayed; the browser applies it and reports rendering failures. External MCP clients must apply the returned command in a compatible map client. |

## Where tool selection is defined

| Purpose                                                     | Source                                                                |
| ----------------------------------------------------------- | --------------------------------------------------------------------- |
| MCP descriptions, parameter schemas and implementations     | [queries/](../src/tools/queries/)                                     |
| Master tool registration                                    | [index.js](../src/tools/index.js)                                     |
| Source discovery and read-operation schemas                 | [sourceCatalog.js](../src/tools/sourceCatalog.js)                     |
| Local MCP server composition                                | [server.js](../server/mcp/server.js)                                  |
| MCP discovery, model-visibility filtering and chat guidance | [mcpChat.js](../server/providers/common/mcpChat.js)                   |
| Combining MCP tools and browser tools for each LLM call     | [textChat.js](../server/providers/common/textChat.js)                 |
| Browser-action descriptions                                 | [toolDescriptions.js](../server/providers/openai/toolDescriptions.js) |
| Browser-action parameter schemas                            | [actionSchemas.js](../src/voice/actionSchemas.js)                     |
| Shared behavioral instructions                              | [instructions.js](../server/providers/openai/instructions.js)         |
| Text-chat adaptation of shared instructions                 | [textInstructions.js](../server/providers/common/textInstructions.js) |
| Browser location resolver description and schema            | [chatLocations.js](../src/voice/chatLocations.js)                     |

### MCP tools versus browser tools

The typed-chat agent receives both the model-visible MCP tools above and native
browser tools. `annotate_map`, `resolve_area`, camera controls and
`resolve_chat_location` are browser tools, **not MCP tools**. Browser actions are
handed back to the UI runner; MCP data calls execute on the backend.
`analyst_query` and `osm_query` are excluded from typed chat.

Browser tool availability and capabilities are separate from data-source access.
Use `draw_map`, not the legacy `annotate_map` browser action, for explicit
radius-based circles and coordinate-defined lines/polygons. See
[MCP map drawings](./TOOLS.md#mcp-map-drawings) for the command contract and limits.

## Inspect the current inventory

From the repository root, this read-only command lists definitions without
calling data providers:

```bash
node --input-type=module <<'NODE'
import { createLocalMcpServer } from './server/mcp/server.js';
const server = createLocalMcpServer();
const response = await server.handle({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/list',
  params: {},
});
if (response.error) throw new Error(JSON.stringify(response.error));
for (const tool of response.result.tools) {
  const visibility = tool._meta?.ui?.visibility;
  console.log(JSON.stringify({
    name: tool.name,
    description: tool.description,
    modelVisible: !visibility || visibility.includes('model'),
    inputSchema: tool.inputSchema,
  }));
}
NODE
```

For transport setup, implementation contracts and service requirements, see
[Tools](./TOOLS.md).

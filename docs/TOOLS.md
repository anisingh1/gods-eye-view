# Tools and the MCP server

Tools answer questions from God's Eye View data for language-model clients.
They are defined once and exposed through adapters: the Model Context Protocol
(MCP) and function calling, which voice uses.

To use them from Claude or Codex, see [MCP setup](MCP_SETUP.md).
For airport, railway-station and bus-terminal enrichment, see
[transport context sources](TRANSPORT_CONTEXT.md).

## Layers

| Owner                                                              | Responsibility                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `src/tools/`                                                       | Tool definitions, catalog composition, argument validation, shared `area` and result helpers     |
| `src/tools/queries/`                                               | Queries, one file per domain, reading only portable source contracts                             |
| `src/tools/mcp/`                                                   | MCP protocol (JSON-RPC) and a stateless HTTP transport; knows the catalog interface, not queries |
| `src/tools/functions.js`                                           | Function-calling adapter: tool records and results for function-calling clients                  |
| `src/tools/services.js`                                            | The default services: the layers' source factories and request services, given a resolving fetch |
| `server/mcp/`                                                      | Node composition: points the sources at a running app's `/api` routes; serves stdio and `/mcp`   |
| `server/standalone/voiceTools.js`, `src/standalone/toolCatalog.js` | Standalone voice composition: the session's tool list and the browser catalog                    |

Dependencies point downward only. `gods-eye-view/tools` and
`gods-eye-view/tools/mcp` are portable exports: they reach no application,
rendering, Node, Cesium or browser-global code, which
`npm run check:boundaries` enforces. Voice uses the function-calling adapter;
typed chat uses the Node MCP composition described below.

## Definitions and composition

`defineTool({ name, kind, title, description, inputSchema, requires, run })`
validates and freezes a tool. `kind` is `query` (answers from data, read-only)
or `action`. `inputSchema` uses a JSON Schema subset that `src/tools/schema.js`
checks completely; unsupported keywords are rejected at definition time.
`run(args, { services, signal })` resolves to `{ summary, data }`: one sentence
for people and a structured object for programs. A tool may also return `images`,
each `{ mimeType, data }` with base64 data; the MCP adapter sends them as image
content. MCP results carry the summary and the data as JSON text, plus the data
as `structuredContent`, for clients that read only one of them.

`composeCatalog({ tools, services, replace, interceptors })` builds a catalog:

- **Tools**: an application adds its own tools to `coreTools`. Reusing a name
  fails unless the name is listed in `replace`.
- **Services**: each tool names the services it reads in `requires`. Tools
  whose services are not supplied are left out.
- **Interceptors**: `(call, next) => next(call)` functions wrap every call,
  outermost first. They can observe, reject or change a call.
- **Composite tools**: `run` receives `tools`, with `has(name)` and
  `call(name, args)`, to call other tools through the same catalog, so
  replaced tools and interceptors apply. Interceptors see such calls with
  `parent`, the calling tool's name.

### Surfaces

`src/tools/surfaces.js` lists which tools MCP and voice offer. A tool is on
both unless `TOOL_SURFACES` turns it off; edit an entry to turn a tool on or
off for one surface. MCP now includes all data queries, including place
search, routing, weather, wind, regional briefs, radio and transit.
`catalogForSurface(catalog, surface, overrides)` is the
view a surface exposes: it lists and calls only the tools it offers, while
composite tools still reach the whole catalog. `toolsForSurface` gives the
same selection as a list of definitions, such as for the voice session's tool
list. Voice leaves out tools that answer with images, link to the app, or
repeat what its app actions answer.

Expected failures throw `ToolError` with one of `invalid_arguments`,
`unavailable`, `unsupported`, `malformed` or `retry_later`. Other errors are
reported to clients without details.

## Backend chat agent

Typed chat follows `browser -> chat route -> model -> MCP -> source`.
Both OpenAI and Gemini chat routes initialize an MCP client, discover tools
with `tools/list`, and execute data queries with `tools/call`. The transport
is in-process JSON-RPC to the same MCP server used by stdio and HTTP clients;
it does not bypass MCP with direct catalog calls.

The backend runs successive model/tool rounds before returning an answer.
Browser-only actions, such as moving the camera, are handed back to the
existing UI runner. Mixed batches include receipts for already completed
MCP calls so the browser never executes them twice. Completed MCP exchanges
remain in page-owned conversation history for follow-up questions.
Voice orchestration is unchanged.

### MCP map drawings

The model-visible `draw_map` MCP action prepares commands that typed chat
automatically applies to the current map. It supports pins, lines, polygons
and WGS84 geodesic-radius circles. A circle of 200 km uses
`radius_m: 200000`, not a screen-sized highlight or landmark footprint.
Circle boundaries are rendered as a 256-segment approximation whose vertices
are at the requested ellipsoidal surface distance.

Agent-created content belongs to the session-owned `user-map` layer:
`user-map:places`, `user-map:route`, and `user-map:drawings:*` renderer sets.
It is independent of Data Layers (including radio station markers) and user
annotations. The **Clear all drawings** button
beside the top-right map-view button becomes enabled when agent-created search
pins, routes or drawings are present and clears all three. It also removes
search-pin Context records and cancels pending transport enrichment, so late
responses cannot restore cleared pins. Other data layers and user annotations
are unchanged.

Future agent-rendered features must register their content with
`tools.userMapLayer.register(id, { clear })`, use renderer sets under
`user-map:*`, and publish their current logical item count through the returned
handle. The toolbar reads the layer's aggregate state and clears all registered
content, without enumerating feature types. Clear operations must cancel pending
work and remove owned renderer data and Context records. Successful clears reset
the registered item count to zero automatically.

Click a drawing to select it. The selection has a white outline and resize
handles. Drag inside a circle or polygon (or the middle of a line) to move it;
drag near its boundary/handles to resize it. Circle resizing changes its WGS84
radius; polygon/line resizing scales the entire shape about its center,
preserving proportions. Pins can be selected, moved and deleted.
Interactive circle resizing is capped at 2,000 km; polygon/line scaling is
limited to 10,000 km from the center to avoid wrapping around the globe.
Arrow keys move the selection by approximately 10 screen pixels; Shift increases
the step fivefold. Delete/Backspace deletes the selected drawing. Escape or
clicking empty map space deselects. Keyboard editing does not intercept typing
in inputs or controls. Camera gestures are suspended only during a drawing
drag and restored on release, focus loss, cancellation and disposal.

Use `action: "upsert"` with stable shape IDs to add/update drawings,
`action: "remove"` with `ids` to remove named drawings, and
`action: "clear"` to remove only this tool's drawings. Removal and clearing
must follow an explicit user request. Drawings survive new searches until
removed or the page is disposed; they are not persisted across reloads.
Each call accepts at most 20 shapes and the page holds at most 100.
Circles accept radii from 1 m to 2,000 km; lines/polygons accept up to 64 points.
Polygons use a single ring (no holes).

Centers and vertices use `{lat, lon}`. In typed chat they may instead use
`{place_id: "<exact Google result ID>"}`: the MCP bridge resolves IDs from
search receipts across multiple groups in conversation history, bounded to
the 200 most recent distinct IDs. Numbered `referent:n` strings are not IDs.
Ambiguous group references require clarification rather than invented coordinates.
Successful commands retain camera tilt and frame their shapes unless `frame`
is false. Rendering/shape-limit failures produce explicit UI errors.

```json
{
  "action": "upsert",
  "shapes": [
    {
      "id": "airport-coverage",
      "type": "circle",
      "center": { "lat": 31.8767, "lon": 77.1544 },
      "radius_m": 200000,
      "label": "200 km coverage",
      "color": "#4285f4"
    }
  ]
}
```

The MCP result is explicitly a **prepared rendering command**, not proof of
display. External stdio/HTTP MCP clients must apply the returned command in a
compatible map client; they do not mutate an unrelated open browser. Drawing
definitions live in [drawing.js](../src/tools/queries/drawing.js), and the
typed-chat renderer is [mapDrawings.js](../src/ui/mapDrawings.js).

Typed chat uses Google Places (`search_places` and `places_nearby`) for all
place/POI searches, including airports. It does not offer the browser
`osm_query` action, even when Overpass is configured, and does not fall back
to another POI search provider. Missing Google credentials or service failures
are reported explicitly. Domain observations (weather, earthquakes, wildlife,
etc.) still use their dedicated data sources; navigation geocoding and outline
services retain their existing provider chains.
Include a named region in the search query as well as the area. Google search
currently returns at most five matches within 50 km of the area centre, so
"all airports in a state" must not be presented as a complete inventory.

Every typed-chat LLM call includes the complete retained conversation for the
current chat session: user messages, assistant replies, tool calls and their
paired results, followed by the new message and any current tool exchanges.
This applies to OpenAI, Azure OpenAI and Gemini, including every backend MCP
round and browser-action continuation. Earlier turns are not silently dropped
or their stored tool receipts shortened as the chat grows. Individual source
and tool responses still have their existing result-size bounds.

The browser and server retain the 512 KiB request-body limit. If the full
conversation exceeds it, chat reports an explicit conversation-limit error
instead of sending partial history. Model-specific context limits also apply.
History is held only in the current page/session, not persisted across reloads;
stopping the chat session clears it.

Chat location navigation retains the current camera tilt. Successful
`search_places` and `places_nearby` queries also return source-owned map results
to the browser, independent of the model's written answer. The latest search
replaces the previous search's category-icon pins and frames them without changing
tilt. Pins use airplane, rail, bus, ferry, bed, food, cafe, medical, park, shopping,
landmark and parking glyphs where the source category is known; unclassified
places use a neutral dot, never a guessed category or a result number. SVGs are
rasterized at 96x126 pixels but displayed at 32x42 for sharper HiDPI rendering.
Source-result framing follows any browser map actions in the turn so those
actions cannot leave the map somewhere unrelated to the results. Chat collapses
to its input bar, keeping the complete answer available through Restore; framing
leaves room above that bar so it does not hide pins. Clicking a pin opens Context
with the returned name, address, category, coordinates and distance when provided;
on phones it opens the Context sheet. Pins live for the page session; they
require no layer toggle. Empty results clear earlier pins. No ratings, prices,
opening hours or availability are inferred when the source has not provided them.

Typed chat keeps the latest place-search references for follow-up directions,
alongside the full conversation history. The chat-only browser tool
`resolve_chat_location` resolves a source ID or name against those results,
accepting a single-character typo and requiring clarification for ambiguous
matches. Backend MCP routing also resolves matching named endpoints against
the previous search receipts instead of geocoding the same hotel globally.

For "my current location", this tool requests fresh browser geolocation with
permission (HTTPS or localhost required). It never substitutes the camera or
map centre. Denied, unavailable or timed-out location requests are reported;
the user must allow access or provide an explicit starting address.
Coordinates are sent to the backend and routing provider to calculate directions.
Successful MCP `plan_route` receipts draw a blue, terrain-clamped route, retaining
hotel pins and camera tilt. A new search clears the previous route. Unavailable
routing is reported, not replaced with a straight line presented as directions.

Named tool locations use the map's shared geocoding chain: offline coordinate
and Alps lookup, configured Google Geocoding, keyless Photon, then the local
Nominatim route only when configured. Backend Google lookups use the server
credential. A disabled Nominatim endpoint does not prevent hotel or other
place searches. Geocoding failures are reported separately from empty matches;
business searches still require Google Places credentials.
`PHOTON_URL` applies to backend lookups too: unset uses the existing public
default, an HTTPS URL selects that instance, and empty or `off` disables Photon.

Detailed outlines have separate coverage and configuration from place search.
Configure operator-approved `OVERPASS_UPSTREAMS` and `NOMINATIM_URL` endpoints
in the server environment; neither has an implicit public default. For local,
light usage with public-provider approval, an example is:

```dotenv
OVERPASS_UPSTREAMS=https://overpass.private.coffee/api/interpreter
NOMINATIM_URL=https://nominatim.openstreetmap.org/search
NOMINATIM_DAILY_CAP=50
```

Public services may be unavailable or throttled; keep the existing request
gates, caching and cooldowns, follow each operator's terms, and use a dedicated
provider for production. Default building navigation now falls back to the
same bounded OpenFreeMap tile cache as annotation outlines when Overpass cannot
answer. It accepts only complete footprints containing the target point, not
an arbitrary nearby building. The outline warning remains when no provider
has suitable real geometry; a working place search does not guarantee an
outline for every hotel.

Each backend request has a 60-second deadline and at most eight model rounds.
The current user turn is limited to 16 tool calls, including calls carried
over through UI handoffs. Disconnects cancel the model and MCP work.
Usage is summed across backend model requests; missing usage stays unknown.
Every backend model round consumes the existing chat cost throttle, not just
the initial browser request.

### Source discovery

`list_data_sources` lists current application sources, their layers and
query tools. Pass `source` for the exact operation parameter schemas.
`read_data_source` exposes the previously map-only acquisition feeds:
CAMS air-quality forecast grids and samples, GNSS integrity,
GhostMaps product catalog, shipwrecks, drone airspace, news, rail,
NOAA/EUMETSAT weather history and images, street-photo discovery, Data Library
datasets, basemap metadata and raster overlays. The other domain tools
continue using their existing source adapters. No layer must be enabled.

Read operations accept only fixed routes and validated parameters, never
arbitrary URLs. `limit` defaults to 25 and is capped at 200; `offset` pages
top-level record collections. `truncated_paths` reports omitted records and
next offsets. An optional `area` filters point collections before pagination;
`spatially_filtered: false` explicitly means the area could not be applied.
Use provider parameters such as library `bbox` to bound the
upstream request too. Source staleness and observation metadata are retained.
Listing a source is not proof that its key is configured or its feed is online.

Wildlife is available **only to backend MCP consumers**, with no map layer or UI
toggle. Discover it with `list_data_sources({source: "wildlife-sightings"})`.
Use `read_data_source` with `source: "wildlife-sightings"`, operation
`observations` (iNaturalist; requires `area`) or `marine-mammals` (Acartia;
Salish Sea only). iNaturalist accepts `taxon_name`/`taxon_id`, `research_only`,
`days` (1–30, default 7) and `page`; Acartia accepts `days` (1–7, default 7).
For example:

```json
{
  "source": "wildlife-sightings",
  "operation": "observations",
  "area": { "bbox": [-123.5, 47, -122, 49] },
  "parameters": { "taxon_name": "Orcinus orca", "days": 7 },
  "limit": 25
}
```

`offset` pages within an iNaturalist provider page of 200; inspect
`provider_next_page` for more upstream pages (at most 50 pages/10,000 results;
narrow the query when `provider_truncated` is true). Split antimeridian-crossing areas
into two queries. Counts describe reports, not animal populations or absence.
Private records are excluded; obscured iNaturalist positions become 0.2-degree
cell centres with date only, and Acartia coordinates are rounded to 0.01 degree.
Comments, private coordinates and photos are not returned. Source links,
per-record licences and attribution accompany the records. Respect the source
terms in [Data Sources](../DATA_SOURCES.md), including noncommercial restrictions.

Projected wildlife data is cached in memory for 10 minutes (40 entries), shared
across chat requests, never written to disk. Fixed provider URLs, response caps,
20-second deadlines, per-process 30-request/minute provider limits and an
8,000-request/rolling-day iNaturalist budget bound acquisition; provider
`Retry-After` is honoured. Failures are explicit tool errors, not empty feeds.

Capabilities remain honest: basemaps expose descriptors, not invented feature
records; GhostMaps exposes product metadata, not searchable KMZ placemarks.
MCP image tools return images to image-capable external clients. Typed chat
currently receives their metadata and an explicit omitted-image notice, not
pixels, and must not infer visual conditions from those results. Google
Street View metadata requires `GOOGLE_MAPS_SERVER_API_KEY`.

The source registry is checked against every application acquisition contract
and layer, so a newly added source needs an explicit MCP coverage entry.

## Services

`gods-eye-view/tools/services` builds the default set with
`createToolServices({ fetchImpl, appUrl })`. Services are the portable source factories the layers already use, such as
`createUsgsEarthquakeSource` and `createFirmsSource`,
plus a `places` service with `resolve(name, { signal })`. Sources request
relative `/api/...` paths through an injected `fetchImpl`, so the same tool
code runs wherever an application routes those paths.
The `weather`, `regional`, `terrain`, `summary` and `features` services are the
application request services from `gods-eye-view/application/requests`.
`situation_brief` runs each section whose services are supplied and mark the
others unavailable. `app` is `{ baseUrl }`, the address links open. `createGeocodePlaceService` resolves place names through `/api/geocode`;
`createPlaceSearchService` searches `/api/google/*` and reports when no search key
is configured; `createRouteService` plans routes through `/api/route`.

## Views

`gods-eye-view/view` (`src/view/index.js`) describes what the app shows,
independent of how it is shown: a camera (lat, lon, altitude, heading,
pitch), retained data layers and map imagery. `createView` builds and bounds
one, `viewToParams` and `viewFromParams` write and read its share-link
representation, and `viewUrl` gives the address that opens it. Views do not
offer visual styles, entity following or ride modes.

A view can also carry `annotations`, the marks the app's `annotate_map`
action draws (pins, highlights, areas, arrows, routes and labels at a place
name or coordinates). Links carry them in the `an` parameter, and the app
draws them once the link has been restored.

A view can open street-level photos too: `street_level` names a source
(`google` for Street View, `mapillary`, `kartaview`, `panoramax`, or none for
the lit one) and a point, by default the spot the camera looks at. Street View
shows only on the Google 3D map, so a `google` source sets `map` to
`photoreal` and refuses another. Links carry it as `sl=<source>,<lat>,<lon>`: once restored, the app
runs `show_street_level`, which flies there and opens the nearest photo. A
plain link with a `google` source only arms the panel for OPEN GOOGLE STREET
VIEW; a view posted into the embedded app opens it, and so does the panel
page's own opening link, but only for a tool result issued in the last five
minutes (an older one, such as a host remounting the panel, only arms);
`?embed=1` on a published link does not. Mapillary,
KartaView and Panoramax, which do not bill per image, open at once.

Tools take a view as `VIEW_ARGUMENTS`: an `area` to frame from above, or a
`camera`, plus `layers`, `map`, `annotations` and
`street_level`. A tilted camera over an area looks at its center from behind;
camera fields given with an area override its framing. A passed-through
view's `street_level` point moves with a new `area` or camera position (a
turned camera keeps it). `resolveViewArguments` turns them into a view. The
app's own links (the address bar, Copy Link, `/share/<code>`) do not carry
`sl`; see `docs/SHARE-LINK-FORMAT.md`.

### The God's Eye View panel

`show_in_gods_eye_view` names an MCP Apps view (`io.modelcontextprotocol/ui`):
`_meta.ui.resourceUri` is `ui://gods-eye-view/globe`, a `text/html;profile=mcp-app`
resource from `createGlobePanelResource({ runtime })` in
`src/tools/globePanel.js`, with the panel's script from
`src/app/globePanelRuntime.js`. Clients that display apps render it inside
the conversation. The panel completes the MCP Apps handshake
(`ui/initialize`, `ui/notifications/initialized`,
`ui/notifications/size-changed`), and for each
`ui/notifications/tool-result` carrying a view it loads the app in inline
embed mode the first time and posts later views to that same app, so the
globe changes without reloading. Its "Open in God's Eye View" button asks
the host to open the link (`ui/open-link`).

Hosts serve panels from their own sites and may refuse other addresses;
Codex, for one, refuses any address on the user's machine. So the panel
never requests the app's server itself. It loads everything from the app's
own paths through `panel_request`, a tool meant for the panel: it is
marked `_meta.ui.visibility: ["app"]`, and each call must carry the key the
MCP server puts in its panel page. Any client can read that page, so the key
keeps the tool from clients that only list it, and is not access control. The
MCP server requests the path from the app's server and returns the response,
compressed and in parts when large.
The same path works in every host. Only
map imagery, tiles and fonts load directly, from the providers the
resource's `csp` lists. `panel_request` refuses Provider Settings
(`/api/setup`), credential and model endpoints (`/api/realtime`,
`/api/openai`), `/mcp` and the development server's internal routes, in any
letter case, encoding or dot suffix.

The panel loads the app's panel build, which `npm run build:panel` writes to
`dist/panel` and the servers serve at `/panel/`: one app script, one
stylesheet, and Cesium's script, which carries its workers and starts them
from memory (`CESIUM_WORKERS`). Files those workers load themselves are
embedded in a prelude the panel runs ahead of them, since a worker's
requests reach the panel page's own site. Rebuild it after changing
the app.

Hosts differ in ways the panel works around, all inside the panel only:
images and stylesheet files arrive as `data:` URLs, since some hosts refuse
`blob:` images; code that needs an https address for the app gets
`GEV_APP_BASE_URL`, since some hosts serve the page from their own scheme;
the globe keeps drawing from a timer when the host reports the panel hidden
and stops animation frames; and 2D canvases are kept in memory
(`willReadFrequently`), since a host that treats the panel as off screen may
drop their GPU contents and show the overlays as black over the globe.

Tools declare a UI resource with `defineTool({ ui: { resourceUri } })`, and
an app-only tool with `ui: { visibility: ['app'] }`;
`createMcpServer({ resources })` serves `resources/list` and
`resources/read`.

### Embed mode

`?embed=1` presents the globe without ordinary panels, welcome or setup
prompts; required provider attribution stays visible. A framing page changes
the view by posting `{ type: 'gev:view', id, view }` to the frame. The app
applies map, layers, annotations and camera through its actions, and
answers `{ type: 'gev:view-applied', id, ok, steps }` to the origin that
sent the view. It posts `{ type: 'gev:ready' }` once it can take views, and
only its parent page can send them. See `src/app/embed.js`.

No page may frame the app by default: every document keeps
`X-Frame-Options: DENY` and `frame-ancestors 'none'`. Setting
`GEV_EMBED_FRAME_ANCESTORS` lets the pages it names (CSP frame-ancestors
sources, or `*` for any page) frame embed-mode documents only. The MCP Apps
panel loads the app into its own page and needs no framing.

Answers that have something to show include `data.view`: the view that
shows them, with the matching layers on and an area framed from above, plus `url` to open it (null when the
app's address is not configured). `suggestView` in `src/tools/views.js`
builds one.

## The `area` argument

Location-scoped tools take `area` as exactly one of a `place` name, a `bbox`
(`[west, south, east, north]`, crossing the antimeridian when west exceeds
east), or `lat`, `lon` and `radius_km`. Lists default to 25 rows, at most 200,
and report `total`, `returned` and `truncated`.

## MCP

`createMcpServer({ catalog, name, version, instructions, descriptions, decorate })`
implements `initialize`, `ping`, `tools/list` and `tools/call` for protocol
revisions 2025-11-25, 2025-06-18 and 2025-03-26. `descriptions` overrides a
tool's title or description for this surface; `decorate(definition, tool)`
merges extra fields into each listed definition. `createMcpHttpHandler(server)`
returns a `Request`-to-`Response` handler for stateless Streamable HTTP: one
JSON-RPC message per POST, answered with JSON. The host owns routing and any
access control in front of it.

## Voice

Voice offers the catalog's queries next to its app actions.
`toFunctionTools(tools, { exclude })` turns tools into
`{ type: 'function', name, description, parameters }` records, and
`toFunctionOutput(name, result)` turns a result into
`{ ok, tool, summary, data }`, counting images in `images_omitted` instead of
sending them.

The voice session token endpoint takes its tool list as `realtime.tools`.
`realtimeSessionTools(additional)` appends function tools to the app actions,
skipping names an action already uses. The standalone server supplies the
core queries that `src/tools/surfaces.js` offers on voice, excluding image
answers, app links and queries already covered by `analyst_query`.

In the browser, `initGevVoiceCommands({ toolCatalog })` takes a function that
resolves a catalog. App action names go to the action runner; other names the
catalog has go to `catalog.call` with the call's abort signal. The standalone
entry composes the catalog with `createToolServices` over the page's fetch and
loads it the first time voice calls a query.

## Running locally

Start the app (`npm run dev` or `npm run preview`), then register the stdio
server with an MCP client, for example Claude Code:

```bash
claude mcp add gods-eye-view -- npm --prefix /path/to/gods-eye-view run --silent mcp
```

`npm run mcp -- --api-base http://localhost:4173` selects another server.

The development and preview servers also serve the same tools over HTTP at
`/mcp`, for clients that connect by URL:

```bash
claude mcp add --transport http gods-eye-view http://localhost:4173/mcp
```

The route accepts only requests from this machine that name a loopback host
on the port they reached and, when a browser sends an `Origin`, come from
that same host. It refuses requests a proxy forwarded and refuses all
requests while launcher sharing is on. This is local transport safety, not
authentication. The
local server's tools request the app's `/api` routes and the public feeds
the sources already use. The panel's `panel_request` also requests the app's
own files and data routes for the panel: it requires the key in the panel's
page, and refuses Provider Settings, credential and model endpoints, `/mcp`
and the development server's internal routes. See SECURITY.md.

## Tools

See the [MCP tool inventory](./MCP_TOOLS.md) for all 27 registered tools,
their exact agent-visible descriptions, model visibility, definition-file links,
and a read-only command to inspect the current catalog.

| Tool                          | Reads            | Returns                                                                                                                                                                                                                     |
| ----------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `draw_map`                    | Browser renderer | Prepared pin, line, polygon or geodesic-circle command; typed chat renders it                                                                                                                                               |
| `get_earthquakes`             | `earthquakes`    | USGS M2.5+ events in the last 24 hours, strongest first                                                                                                                                                                     |
| `get_active_fires`            | `fires`          | NASA FIRMS detections in an area, highest radiative power first                                                                                                                                                             |
| `find_radio_stations`         | `radio`          | Radio Browser stations by area and/or search terms, with stream URLs                                                                                                                                                        |
| `search_places`               | `placeSearch`    | Points of interest matching a query within an area (Google Places)                                                                                                                                                          |
| `places_nearby`               | `placeSearch`    | Notable places around a place or point (Google Places)                                                                                                                                                                      |
| `plan_route`                  | `routing`        | Walking, driving or cycling route over OpenStreetMap, with a simplified path                                                                                                                                                |
| `get_transit_vehicles`        | `transit`        | Live GTFS-Realtime vehicle positions in an area, optionally one route                                                                                                                                                       |
| `get_traffic_flow`            | `traffic`        | TomTom flow in a city-sized area: speed vs free flow, congested and closed road                                                                                                                                             |
| `get_weather`                 | `weather`        | Current conditions at a place or point                                                                                                                                                                                      |
| `get_weather_map`             | `weatherMaps`    | The latest NOAA radar, satellite or lightning map image over an area                                                                                                                                                        |
| `get_wind`                    | `wind`           | GFS or IFS model wind 10 m above ground at a location                                                                                                                                                                       |
| `get_recent_imagery`          | `imagery`        | The most recent clear Landsat/Sentinel-2 image of an area (VIIRS fallback)                                                                                                                                                  |
| `find_submarine_cables`       | `cables`         | TeleGeography cables and landing points by area or name (CC BY-NC-SA 3.0)                                                                                                                                                   |
| `find_infrastructure`         | `infrastructure` | OpenStreetMap datacenters or dams in an area, nearest first (ODbL)                                                                                                                                                          |
| `get_bhote_koshi_flood`       | `events`         | The 2026 Bhote Koshi flood: evidence trail in story order, flood path and imagery dates (CC BY-NC 4.0)                                                                                                                      |
| `get_regional_brief`          | `regional`       | What and where a location is, its weather and recent headlines                                                                                                                                                              |
| `get_cyclones`                | `cyclones`       | Active NHC/CPHC tropical cyclones, optionally in an area                                                                                                                                                                    |
| `get_fire_perimeters`         | `perimeters`     | Mapped WFIGS wildfire perimeters in an area, largest first, with when each was last mapped (WFIGS mapping time, else the record's last edit)                                                                                |
| `get_terrain_height`          | `terrain`        | Ground, geoid and ellipsoid heights at up to 20 points                                                                                                                                                                      |
| `find_military_installations` | `installations`  | OpenStreetMap military sites in an area of at most 10° per side                                                                                                                                                             |
| `get_map_features`            | `features`       | Administrative areas, named places or monuments at a location (needs Overpass)                                                                                                                                              |
| `situation_brief`             | `weather`        | Weather, earthquakes, fires and cyclones for an area, by section                                                                                                                                                            |
| `show_in_gods_eye_view`       | `app`            | A view in God's Eye View: the live panel in clients with MCP Apps, and a link everywhere; takes another answer's view or an area or camera, layers, map, marks or street-level photos (Street View or Mapillary) at a place |
| `panel_request`               | `app`            | Panel only: loads a path from the app's server for the God's Eye View panel                                                                                                                                                 |

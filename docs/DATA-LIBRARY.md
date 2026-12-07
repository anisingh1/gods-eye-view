# Data Library

DATA LAYERS is the curated set of core layers. The Data Library holds
additional global sources, niche themes and community contributions.
A viewer opens it from **DATA LAYERS ▸ Browse data library**, adds what they
want, and the entry appears in the panel under **Library**. Nothing in the
library is on until someone adds it.

The **Geo** section groups **Day & Night** and **Terrain** (Mapterhorn's global
shaded relief). Terrain is a permanent core layer, initially off, with no
library add, zoom or remove actions. Its former library share token stays
reserved; new Terrain selections use core layer state.

On Google 3D only, the **Day & Night** switch also uses Black Marble
automatically on the night side, with a soft sunset-to-civil-dusk transition.
The boundary follows the world clock, recalculated once per simulated minute;
this is historical night-lights imagery, not observations at the selected time.
It reuses the prepared HD/global tiles and a bounded browser cache, and reports
NASA setup/preparation failures beside the switch. Ready imagery has no extra
caption. Night imagery uses 90% opacity with 65% brightness and a black backdrop
where source pixels are missing; daylight stays transparent. Esri's existing
lighting is unchanged. Black Marble is an internal source for this switch, not
a selectable Data Library layer. Its retired library share token stays reserved.

While new Google geometry waits for night tiles during pan/zoom, a GPU night-only
loading shade prevents the bright daytime basemap from flashing through. It
follows the scene sun and layer opacity; ready imagery bypasses it completely.
Only the current minute's imagery is staged: invisible next-minute layers would
otherwise hold up Google's entire imagery pass. Overlapping HD sources are
fetched concurrently within the existing four-request upstream limit, preserving
their compositing order and global fallback on errors.

Google model imagery crossing the international dateline uses local, wrapped
bounds, continuous vertex coordinates and tiles from both sides of ±180°.
This avoids stretched world textures and bright/dark seams without lowering
imagery resolution. The Cesium adapter owns this correction; dependencies are
not modified.

Runtime behaviour is described in [CURRENT-STATE.md](CURRENT-STATE.md#data-library).
This page is the authoring guide.

## Map legends

All library colour indexes appear in the map's corner legend stack alongside
core-layer legends, not in their Data Layers rows. This includes static
`display.legend` palettes, `display.colorBy` categories and their live counts,
Terrarium elevation classes, and coverage-outline swatches. Disabling or
removing a layer removes its legend. Retained partial, stale or degraded data
keeps its key with a matching status label; unavailable layers do not show one.
The stack scrolls when needed and follows the corner controls on mobile.
Zoom/remove actions and other row controls stay in Data Layers.

The current library entries with explicit colour scales or categories are:

| Entry                            | Colour index      |
| -------------------------------- | ----------------- |
| Global power plants (WRI)        | Fuel categories   |
| Biodiversity records (GBIF)      | Record density    |
| Disaster alerts (GDACS)          | Alert levels      |
| Port disruptions (IMF PortWatch) | Disruption levels |
| Surface water occurrence (JRC)   | Water occurrence  |
| Geologic map (Macrostrat)        | Geologic periods  |
| NASA EONET open natural events   | Event categories  |

Terrain (Mapterhorn) additionally derives its six-class
elevation index from `source.encoding: "terrarium"`. Entries with
`display.outline` also expose a coverage-outline key.

## The one rule: live sources only

A library entry points at data its provider hosts. That can be a query API, a
static file at a stable URL the provider controls, or a tile endpoint. The
data is never copied into this repository. If the upstream goes away, the
entry goes stale; this project never becomes the host of record. That is what
lets every self-hosted instance serve the whole library with no data of its
own.

The shipped catalog contains only globally intended offerings. Country-only
and subnational entries are retired; their share tokens remain permanently
reserved in the append-only ledger. Generic acquisition formats remain
supported even when no current offering uses them.

It also keeps the existing rule in [CONTRIBUTING.md](../CONTRIBUTING.md): do
not add data you have no right to redistribute. A live source still needs a
licence that allows this use, and the manifest must say what it is.

## Kinds

| Kind      | What it is                                                                                                                                                                                                               | Renders through                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `dataset` | Vector features: `geojson`, `geojsonl`, `csv` (lat/lon columns), `json` (a record list with lat/lon fields), `arcgis` (a FeatureServer or MapServer layer, paged) or `geoparquet` (one file, or a partitioned set on S3) | The GeoJSON layer Datacenters and Dams use; view-bounded and GeoParquet sets draw as ground-clamped dots and polygons |
| `tiles`   | Raster tiles: `xyz` with a `{z}/{x}/{y}` template (`{reverseY}` for TMS rows), or `bbox` with a `{bbox-epsg-3857}` template (WMS GetMap, ArcGIS `export`/`exportImage`)                                                  | The active map's imagery host (globe or Google 3D tiles)                                                              |

A `dataset` or `tiles` entry needs no JavaScript. Provider entries (code implementing a family
contract, such as a Street Level provider) are not supported yet and are
refused by the validator.

## Add an entry

1. Create `src/library/entries/<id>.json`. The id is 3–48 lowercase letters,
   digits or dashes and is permanent.
2. Add one import line for it in `src/library/catalog.js` (keep the list in
   file-name order).
3. For a `dataset` or `tiles` entry, run `npm run library:next -- <id>` and
   append `["<id>", "<token>"]` to `src/library/ledger.json`. Tokens are
   permanent: never change or reuse a row, even when an entry is removed.
4. Run `npm run library:docs` to regenerate the DATA_SOURCES.md table.
5. Run `npm run library:check -- --base-ref origin/main`,
   `npm run library:probe`, `npm test` and `npm run qa:data-library`.
6. Open a pull request with a `changelog.d/` fragment.

Start new entries at `"status": "community"`. Maintainers move an entry to
`verified` after reviewing its licence and seeing it stay healthy; `stale` and
`archived` mark entries whose upstream has stopped answering. Archived entries
are hidden from Browse unless a viewer already added them.

## Manifest reference

```json
{
  "id": "wri-global-power-plants",
  "kind": "dataset",
  "family": "infrastructure",
  "title": "Global power plants (WRI)",
  "provider": "WRI",
  "description": "The largest power plants worldwide, ranked by capacity.",
  "icon": "ϟ",
  "maintainer": "github:your-handle",
  "coverage": { "global": true },
  "source": {
    "format": "csv",
    "url": "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv",
    "fetch": "browser-direct",
    "cacheSeconds": 86400,
    "maxFeatures": 10000
  },
  "display": {
    "color": "#ffc23d",
    "label": "name",
    "fields": ["primary_fuel", "capacity_mw"],
    "rank": { "field": "capacity_mw", "order": "desc" }
  },
  "licence": {
    "name": "CC BY 4.0",
    "url": "https://creativecommons.org/licenses/by/4.0/"
  },
  "attribution": {
    "text": "World Resources Institute, Global Power Plant Database (2021)",
    "url": "https://datasets.wri.org/dataset/globalpowerplantdatabase"
  },
  "status": "community",
  "reviewed": "2026-10-21"
}
```

Unknown fields are errors, so a typo cannot silently drop a cap or a licence.

| Field                                                                                                    | Required        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`, `kind`, `family`, `title` (≤ 60), `provider` (≤ 32), `description` (≤ 240), `maintainer`, `status` | yes             | `family` is one of movement, cameras, infrastructure, events, weather, environment, imagery. `provider` is the short name the panel row shows.                                                                                                                                                                                                                                                                                                                           |
| `coverage`                                                                                               | yes             | `global: true`, ISO 3166-1 alpha-2 `countries`, and/or a `bbox` `[west, south, east, north]`.                                                                                                                                                                                                                                                                                                                                                                            |
| `source.url`                                                                                             | yes             | https, a real hostname, no credentials or fragment.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `source.format`                                                                                          | yes             | Datasets: `geojson`, `geojsonl`, `csv`, `json`, `arcgis`, `geoparquet`. Tiles: `xyz` (`{z}`, `{x}` and `{y}` or `{reverseY}`), `bbox` (one `{bbox-epsg-3857}`, filled with the tile's Web Mercator bounds in metres), or server-native `black-marble` (NASA product metadata URL, `fetch: proxied`, no invented XYZ template).                                                                                                                                           |
| `source.records`                                                                                         | no              | JSON only: the property path to the record list, such as `stations` for `{ "stations": [ … ] }`. Omit when the response is the list itself.                                                                                                                                                                                                                                                                                                                              |
| `source.fetch`                                                                                           | datasets, tiles | `browser-direct` when the upstream sends CORS headers and needs no key; otherwise `proxied`.                                                                                                                                                                                                                                                                                                                                                                             |
| `source.query`                                                                                           | no              | Query parameters added to the URL. For `arcgis`, `where` and `outFields`; geometry is always WGS84 GeoJSON.                                                                                                                                                                                                                                                                                                                                                              |
| `source.columns`                                                                                         | no              | CSV or JSON: `{ "lat": "…", "lon": "…" }` when the fields are not lat/latitude/y and lon/lng/longitude/x.                                                                                                                                                                                                                                                                                                                                                                |
| `source.cacheSeconds`                                                                                    | no              | 60–86,400, default 3,600. How long the proxy keeps a response.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `source.maxBytes`                                                                                        | no              | Body cap, default 16 MiB, at most 32 MiB.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `source.maxFeatures`                                                                                     | no              | Feature cap, default 10,000, at most 20,000. A capped dataset reads PARTIAL.                                                                                                                                                                                                                                                                                                                                                                                             |
| `source.maxPages`                                                                                        | no              | ArcGIS pages to follow, default 5, at most 10.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `source.view`                                                                                            | no              | `{ "maxAltitudeM": 300–50000, "sample": [w, s, e, n] }`. Makes a huge ArcGIS layer view-bounded: below that camera height it loads what is in view, one page at a time; above it the row asks the viewer to zoom in. Needs `arcgis` or `geoparquet`, and `browser-direct`. `sample` is where Zoom to layer lands and what `library:probe` queries.                                                                                                                       |
| `source.partitions`                                                                                      | no              | GeoParquet only: `{ "listUrl": "<S3 ListObjectsV2 URL with prefix>", "keyBase": "<URL keys are relative to>" }`, both on the source host. Needs `source.view`. The library indexes each file by its footer bbox and reads only the files in view.                                                                                                                                                                                                                        |
| `source.minZoom`, `source.maxZoom`                                                                       | no              | Tiles only, 0–22.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `source.encoding`                                                                                        | no              | Tiles (`xyz`): `terrarium` when the pixels are elevation as terrain-RGB (height = R × 256 + G + B / 256 − 32768 m). The browser draws them as shaded relief: one orange ramp in six elevation classes (legend in metres), lit from the north-west; sea (exactly 0 m) is transparent. The elevation legend appears in the bottom-right map corner alongside the other global layer legends, rather than in the Data Layers row, while the layer is enabled and available. |
| `source.tileSize`                                                                                        | no              | Tiles: 256 (default) or 512 px.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `source.bounded`                                                                                         | no              | Tiles with `coverage.bbox`: `true` requests tiles inside the bbox only. Required for aerial imagery, whose servers paint a fill (white, a flat ocean, a coarse world mosaic) everywhere they have no photos. A 4xx tile answer is treated as "no imagery here", never retried or counted as an error.                                                                                                                                                                    |
| `source.key`                                                                                             | no              | `{ "id": "<key registry id>", "in": "query" \| "header", "name": "…" }`. The id must exist in `src/keySetupCore.mjs`. A keyed entry must be `proxied`, so the key never reaches the browser.                                                                                                                                                                                                                                                                             |
| `display.color`, `display.label`, `display.fields` (≤ 4, two shown)                                      | no              | Datasets only, except `opacity`.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `display.rank`                                                                                           | no              | `{ "field": "…", "order": "desc" \| "asc" }`. Keeps the most important features when capped and lets the map prefer them at global zoom. Numbers or ISO dates. Without it, a zoomed-out view shows whichever features come first.                                                                                                                                                                                                                                        |
| `display.colorBy`                                                                                        | no              | View-bounded datasets: `{ "field": "…", "colors": { "<value>": "#rrggbb" }, "labels": { "<value>": "…" } }`, up to 12 values. Colours each feature by value; the corner map legend lists each label with the count in view.                                                                                                                                                                                                                                              |
| `display.legend`                                                                                         | no              | `[{ "label": "…", "color": "#rrggbb" }]`, up to 12: a static corner map legend, such as a tile layer's colour scale. Take the colours from the provider's own legend or colour map.                                                                                                                                                                                                                                                                                      |
| `display.outline`                                                                                        | no              | Tiles: `countries` outlines every part of each covered country, `coverage` only the parts inside `coverage.bbox`, `bbox` the bbox rectangle itself (a state, county or city inside a country). Use it for aerial imagery so its edge shows.                                                                                                                                                                                                                              |
| `display.aerial`                                                                                         | no              | Tiles: `true` for aerial or satellite photography. It drapes above every other imagery layer, including core overlays, and stays there when another layer is switched on. Pair it with `source.bounded`.                                                                                                                                                                                                                                                                 |
| `display.noDataColor`                                                                                    | no              | Tiles: `#rrggbb` of the provider's no-imagery fill, drawn transparent (within a small tolerance for JPEG noise along its edge). Measure it from a tile outside the coverage; do not guess. Globe maps only: Google 3D tiles ignore it.                                                                                                                                                                                                                                   |
| `display.opacity`                                                                                        | no              | Tiles: (0, 1].                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `imagery`                                                                                                | no              | Tiles: what a photo layer is. `type` (`ortho`, `satellite-mosaic`, `oblique`, `historic`), `resolution` as the provider publishes it ("10 cm (plains) / 25 cm (Alps)"), `resolutionM` (the finest, in metres), `trueOrtho`, and optional `vintage` ("2021–present"), `updateCycle`, `orthoQuality` and `registry` (an https link to where the metadata came from). Browse shows it as a spec list on the card.                                                           |
| `licence`                                                                                                | yes             | `name`, an https `url`, and `operatorOptIn: true` when the terms need the operator's own agreement or consent.                                                                                                                                                                                                                                                                                                                                                           |
| `attribution`                                                                                            | yes             | `text` and an optional https `url`; shown in the Data attribution popover while the entry is in use.                                                                                                                                                                                                                                                                                                                                                                     |
| `regionsServed`                                                                                          | no              | ISO codes, when the upstream only answers from some countries.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `reviewed`                                                                                               | no              | `YYYY-MM-DD` of the last licence and endpoint review.                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Retired regional imagery

Country-only and subnational aerial imagery entries, including the former Open
Imagery Register additions, are no longer offered. Their ledger allocations
remain reserved. Generic bounded imagery, nodata handling and coverage outlines
remain supported and covered by synthetic test entries.

## Choosing a fetch mode

Use `browser-direct` when the upstream answers a browser on another origin
(`Access-Control-Allow-Origin`) and needs no key. Tile servers must send CORS
headers for WebGL to use them; without them, use `proxied`.

Use `proxied` otherwise. The proxy is generic: there is no per-entry server
code. It reaches only the manifest's host, refuses redirects, caps bodies,
caches per `cacheSeconds` and never returns upstream error text. The browser
names an entry id, never a URL, so the proxy cannot be pointed anywhere else.

## Serving the library from another server

The proxy is also a fetch handler, `createLibraryHandler` from
`gods-eye-view/sources/library` (`src/library/proxy.js`): a `Request` in, a
`Response` out, for a server other than the dev server (a Worker, say). Its
options decide what the server offers:

- `listed(entry)` false hides an entry: `/catalog` marks it `listed: false`,
  Browse leaves it out entirely, and no route serves it.
- `proxied(entry)` true routes a `browser-direct` entry through the handler:
  `/catalog` marks it `fetch: "proxied"` and the browser asks the server for
  its tiles and data. A view-bounded entry then asks `/data/<id>?bbox=…` for
  the camera's box snapped out to a power-of-two grid (`libraryViewBox`), so
  nearby views share one answer; any other box is refused.
- `keep: false` keeps nothing in the process's memory, for a server with a
  shared cache in front. Answers carry `Cache-Control: public,
max-age=<cacheSeconds>` (`private` for a keyed entry).
- `partitionCache` is the map of decoded GeoParquet partitions (at most four
  are kept); pass one map per process to cap them there.
- `fetchIndex(entry)` reads a partitioned entry's index, for example the
  handler's own `/index/<id>` through a shared cache. A `/data` request never
  builds an index itself: without a complete or partial one it answers 503
  `index_unavailable`.
- `subrequestLimit` caps the upstream requests one request may make (a host's
  per-request limit); a request that would need more answers 503
  `subrequest_limit` instead.
- `nativeTiles` injects server-native implementations by format. The
  `black-marble` adapter supplies `tile({z,x,y})` → `{bytes, degraded}` and
  `getStatus()` → sanitized preparation/source metadata. Its manifest URL is
  documentation, never a tile request. Without an adapter the catalog reports
  `server-unavailable`. `/status/<id>` reports readiness and source dates;
  degraded hybrid tiles carry a warning header and `Cache-Control: no-store`.
  The local Node composition shares acquisition/preparation with POWER UP.
  The upstream-only `library:probe` command explicitly reports this source as
  requiring its running native server, rather than fetching the metadata page.

Every resource has one spelling: tile paths are `/tile/<id>/<z>/<x>/<y>` with
integers without leading zeros, `x` and `y` below `2^z` and `z` within the
entry's zoom range; a path with an empty segment or a trailing slash is
refused; a view box is accepted only in `libraryViewBox`'s exact spelling. A
shared cache keyed on the path (and a `/data` request's `bbox`) therefore
holds each answer once.

Same-site gates and rate limits stay with the server that mounts it. An
application can also fetch the library's tiles and proxied datasets itself,
to keep them in its own cache: `createApplicationTools({ library: { fetchTile,
fetchData } })`. `fetchTile` is the imagery spec's tile fetch, told which
entry asks; `fetchData` answers a proxied dataset URL.

`library: { requireCatalog: true }` makes the server's `/catalog` an
allowlist: the library offers only what it names, and while it does not
answer (an error status, a timeout, a page that is not the catalog) it offers
nothing at all, rather than every entry the browser could fetch itself. It is
asked again after 30 seconds, then at doubling intervals up to ten minutes,
and the viewer's saved entries come back once it answers.

## Operator switches

| Variable              | Effect                                                              |
| --------------------- | ------------------------------------------------------------------- |
| `GEV_LIBRARY_ENABLE`  | Comma-separated ids of `operatorOptIn` datasets and tiles to serve. |
| `GEV_LIBRARY_DISABLE` | Comma-separated ids to remove from this instance.                   |

## When an entry belongs in core instead

A library entry can be proposed for DATA LAYERS when it has global or
near-global coverage, is keyless or uses a key the registry already has, has
stayed `verified` with no stale period for about six months, and a core
maintainer will own it. Promotion and demotion are maintainer decisions.

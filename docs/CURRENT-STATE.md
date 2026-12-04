# Locus Current State

This is the current runtime/source-of-truth snapshot for the project.
Which module owns each part of the UI is in [UI ownership](UI-OWNERSHIP.md).

The app is branded **Locus** in the browser, loading screen, installed-app
metadata, welcome flow and assistant labels. Existing `gev`/`gods-eye-view`
storage keys, tool IDs, event names and integration identifiers are retained
for compatibility; upstream credits and project links are unchanged.

## Intel HUD readouts

The application uses a visible Minimal HUD. The app-name banner, active-style
corner label, coordinate corner block and classification/mission block are not
rendered. Current-view information remains in Context and internal telemetry.
No saved view or user control changes HUD visibility or layout.

## Desktop screen-edge spacing

Left and right icon rails use the language selector's 0.9rem screen-edge gap
(14.4 px at the default root font size) for both their top and side margins.
Open panels sit beside the rails with 48 px of rail clearance; panel edge
mode retains its horizontal icon row above the panel.
Layout collision avoidance can move them down. The top-right icon bar and
bottom search/command bar also use the 0.9rem gap; the search bar rises to
clear attribution that reaches its lane or
the World Timeline when shown. Phone sheets and expanded full-height
Context keep their dedicated layouts.

## Keyboard map navigation

Hold the arrow keys to pan the map in the corresponding screen direction.
Movement runs at twice the original keyboard speed, follows the camera heading
and scales with camera height and tilt. Straight-down speed is unchanged;
tilted views compensate for the longer ground range and foreshortened forward
motion, with up to 2x sideways and 4x forward ground travel. Compensation stops
increasing below a 30-degree downward pitch to keep near-horizon panning bounded.
Diagonal input is normalized before tilt compensation so it does not add
screen-space speed. Releasing the keys stops
movement. Keyboard navigation releases an active follow before panning.
Unmodified arrows always pan, including while inputs, buttons, panels or modal
widgets have focus; they do not also move a text caret or change a widget.
Focus changes do not interrupt a held arrow. Hold **Command on macOS** or
**Ctrl on Windows/Linux** with the arrows to turn the camera instead:
Up tilts toward the horizon, Down tilts toward straight down, and Left/Right
rotate left/right. Both swing the camera around the map point at the center
of the canvas, picked once per held-key gesture (depth, then terrain, then
ellipsoid). The point remains centered and its distance stays fixed; camera
position and altitude change during tilt. Orbit rates remain 37.5 degrees/second
for tilt and 56.25 degrees/second for rotation. Input controls, pitch limits and
a clearance above the pivot's ground plane bound the motion; it cannot tilt
through straight down or past the pivot's horizon. Diagonal input is normalized.
The horizontal tilt axis stays aligned with screen-right, falling back to its
ground-plane projection at straight down, so rounding cannot reverse tilt.
When the center is over sky with no map hit, the turn is ignored with a console
warning rather than reverting to an in-place turn.
Releasing the modifier stops the turn, including when macOS omits an arrow's
key release. Other modified arrows and composition are left alone.
Scene playback, recording and suspended camera input still
block panning. Blur and hiding the page stop held keys.

## Street basemaps

**Visual → Map source** offers Google 3D, Esri Satellite and MapTiler Streets.
Google 3D and the keyless Esri default are unchanged.
Add `MAPTILER_API_KEY` under **POWER UP → MapTiler**; a missing key disables
MapTiler with Provider Settings guidance. TomTom is used only for traffic,
not basemaps or labels.

MapTiler Streets loads the Streets v4 vector style and tiles, with MapTiler's
text, POI symbols and road shields removed in the app. A lazy MapLibre renderer
paints the remaining cartography into 256px globe tiles through zoom 20, so it
still follows terrain and tilted views. One offscreen WebGL map paints aligned
4x4 groups in a single 1024px render, then crops each 256px tile without changing
its zoom/style scale (world levels 0/1 stay 256/512px). Up to sixteen globe requests
can share pending groups. An eight-region LRU retains at most 32 MiB of rendered RGBA
pixels, in addition to the existing vector-tile cache, so revisits skip WebGL
rendering. Both caches and the map are released with the map source; this adds
no persistent/offline cache. Group rendering can fetch neighbouring data that
a lone requested tile would not need.
MapTiler opts out of Cesium's speculative ancestor preloading while its layer
is shown: a city-level switch no longer renders every hidden zoom level and
evicts the visible view from the cache. Visible terrain/imagery detail is
unchanged; other sources regain the host's previous preloading policy.
Before loading detail, the same renderer paints a label-free 512px whole-world
overview at MapLibre zoom 0. A separate globe underlay keeps that coarse map
visible while detailed tiles arrive, without rendering all intermediate zooms.
The overview retains about 1 MiB of additional RGBA pixels outside the region
LRU, so detail-cache churn cannot discard the preview. Both layers switch and
are removed together; movement look-ahead still targets the detailed layer.
Style metadata and MapLibre loading run concurrently on first use; renderer
and worker initialization still have a first-use cost.
Its worker is bundled locally with an explicit asset URL for both dev and builds.
Our independent OpenFreeMap labels are enabled on this basemap; the saved
Off/Labels/Roads and labels preference is retained, but duplicate OpenFreeMap
road geometry is not drawn over MapTiler's own roads.

Vector data, style and asset requests count toward MapTiler API usage, not
MapTiler SDK sessions; one rendered globe tile is not one upstream request. The free plan
has monthly limits and personal/non-commercial eligibility requirements;
check [current pricing](https://www.maptiler.com/cloud/pricing/). Its key is
client-exposed by design: restrict allowed origins in MapTiler Cloud. The
MapTiler logo and separate OpenStreetMap attribution remain inline while active.
MapTiler caching follows its own HTTP response headers.

Repeated MapTiler tile failures switch to Esri with an explicit
provider-key/access/quota warning. The Map preset selects MapTiler and stays
disabled without its key. Search/voice and view/share links offer only retained
sources. Old TomTom basemap selections use the existing unavailable-source
fallback; compact share code 6 remains reserved and is never reassigned.

## Tilted basemap detail

The application requests finer globe detail as the camera tilts away from
straight down, including while panning and zooming. The globe's screen-space
error is smoothly reduced to half its normal value by 30 degrees below the
horizon, allowing approximately one additional imagery zoom level in the
visible forward area. Straight-down views restore the normal value. This
composes with terrain-quality settings, is inactive for hidden globes and
2D views, and does not change Google Photorealistic 3D Tiles.

The sharper tilted view uses more tile requests, terrain geometry and GPU
memory; existing caches and on-demand idle rendering remain unchanged.
It does not force uniform detail to the horizon or exceed the provider's
available imagery resolution. Esri Satellite is photography draped over
terrain, not a photorealistic 3D building source.

Esri imagery and each network terrain provider admit at most eight tile requests
at once, returning excess tiles to Cesium for a later frame rather than queuing
obsolete views. Lowest-priority imagery look-ahead can occupy at most four slots.
Terrain height queries share their provider's budget. Global Cesium scheduler
settings and final imagery/terrain detail remain unchanged.

Cancelled imagery requests do not count toward automatic basemap fallback.
Esri tiles with no content (HTTP 204), missing coverage (HTTP 404), or the
provider's no-imagery picture use coarser parent imagery instead. Close
terrain views therefore retain coarser imagery when finer coverage is absent.
Repeated Esri access/service failures report an explicit error and keep the
current map rather than requesting a retired OSM basemap.

## Satellite and Google 3D labels, and zoom-dependent traffic

The standalone app offers **Visual → Roads and place names**: Off,
OpenFreeMap Labels, or OpenFreeMap Roads and labels (the initial choice).
This uses keyless OpenFreeMap vector data over satellite imagery and Google
Photorealistic 3D Tiles without switching basemaps. Roads follow the visible
globe or base tileset through the same draped vector-line draw set on both maps,
with fixed CSS-pixel widths (1.25 for major roads, 0.65 for smaller roads),
muted transparent colors and no baked-in text. Tile-buffer geometry is clipped
to tile cores to avoid duplicate strokes. Road visibility uses OpenMapTiles
classes rather than physical road width: motorway/trunk highways appear first,
primary roads at zoom 10, secondary roads at 11, tertiary roads at 12, and
minor/local streets at 14. Classified road names and shields follow the same
thresholds (names start no earlier than zoom 10, shields no earlier than 7).
The bundled road-tile sample has no physical-width or lane-count fields.
There is no application zoom-14 cap:
requests follow the provider's advertised native maximum (up to zoom 22).
Closer views reuse native vector geometry without magnifying a road bitmap.
Labels are painted in screen space above traffic, with light Arial text
and a subtle dark outline. Three place-name tiers are **16 px bold** for major
cities/regions, **14 px bold** for towns, suburbs and neighbourhoods, and
**12 px bold** for smaller places. Settlement classes and ranks distinguish
major cities from districts. OpenMapTiles ranks prioritize
important settlements and POIs; native-script names accompany English names
where available. Boroughs and named indigenous territories are included.
Road names and shields share at most one fifth of the viewport label budget,
with each road-name text shown only once per view and wider 160×80 CSS-pixel
spacing. Settlement and local-area names use tighter 64×36 minimum spacing,
expanded to fit their actual text, including both language lines.
Labels keep these CSS-pixel sizes while zooming. Collision-free spacing and
a viewport-area budget allow about 170 labels at 1510×764, capped at 300 on
larger screens. Area names retain priority over roads and POIs.
The choice is saved in `gev:map-labels:v1`, restoring the previous
`gev:tomtom-labels:v1` choice when no new preference exists. MapTiler hides only
the road lines.
Basemap switches retain the existing road tile draw sets, label data and cached ground
anchors. An unchanged viewport neither reacquires tiles nor resubmits road
geometry, and satellite/3D switches leave in-flight overlay requests running.
Returning from a street map reuses the hidden overlay, acquiring new data only
if the viewport changed. Label projections still follow the active surface,
restoring their original anchors on satellite imagery and cached ground anchors
on close 3D views, without rebuilding the label data. Road warnings retain the
underlying fetch/render reason and clear after successful acquisition and vector
submission, including from cached data. Label and road requests intersect the sampled visible ground footprint
and start near the screen center; horizon and dateline views retain conservative
rectangle coverage. Each road tile has its own persistent draped draw set, shared
by Esri and Google 3D. Pan/zoom immediately reuses cached tiles without rebuilding
geometry. During a zoom-level change, overlapping roads and labels from the
previous level stay visible and follow the camera until replacement tile data is
complete. The levels switch together rather than clearing names or drawing
duplicate road detail. A transient missing ground footprint also retains the last
valid coverage. Only missing tiles wait for the 250 ms acquisition delay, which
resets on movement even within unchanged tile keys. Same-level pan tiles still
appear progressively without waiting for the viewport's slowest request.
Movement within the same tile selection does not restart useful downloads.
Requests are owned per native tile, so an
overlapping pan keeps downloads/decodes for tiles still needed and cancels only
tiles that leave the requested footprint. Retained requests can publish into the
new viewport immediately, without waiting for the delay for newly exposed tiles.
The source's shared four-download concurrency limit still applies. Failures are
reported per tile, and a retry requests only missing tiles rather than restarting
successful neighbours. Label updates from arriving tiles are coalesced.
The LRU targets 96 tiles and 64 MiB of estimated data/geometry cost
(including an allowance for expanded GPU segments). Tiles needed by the current
viewport and the single retained zoom-transition coverage are pinned: these reuse targets never reject visible roads or interrupt
coverage. Active coverage can exceed the targets; off-screen entries are evicted
on insertion and viewport changes until the targets are met or only active tiles
remain. Viewport acquisition is still limited to 48 tiles, with per-tile geometry
limits enforced by the decoder. Revisits reuse built
geometry while resident; evicted geometry is rebuilt from the data cache when
available. OpenFreeMap
feature decoding runs in a shared module worker when available, without requiring
`OffscreenCanvas`. Unsupported browsers log an explicit main-thread decoding
fallback; worker failures remain errors rather than silently downgrading.
Queued work is cancellable; changing the overlay preference or destroying its
owner releases all its tile draw sets. The last label source releases the worker. Other OpenFreeMap consumers
retain shared downloads and lazy, bounded projections.

Development performance entries prefixed `map-labels:` separate `tile-fetch`
(download and response read), `projection` (worker wait, selection and cloning),
`worker-decode` (round-trip duration, with `detail.workerMs`
for worker execution), `road-submit` (CPU construction/submission per road tile,
with road and segment counts), and `tile-submit` (acquisition through road
submission, not GPU readiness). Measurements are retained in bounded batches of at most
256 entries per phase, so a long development session cannot grow the timing
timeline indefinitely. Inspect them with
`performance.getEntriesByType('measure').filter(e => e.name.startsWith('map-labels:'))`.
For satellite downloads, the browser Network panel and resource timings remain
the source of download latency; these worker measurements do not measure
satellite delivery or GPU execution. In close Google
3D views, anchors use the application's shared
ground-floor cache (validated mesh heights or bare-earth DEM), warming at most
two missing coordinates per paint without requesting extra finest-detail tiles.
Missing heights are retried; anchors follow later cache updates. Text remains
a readable screen overlay rather than disappearing
inside buildings. No API key is required; provider failures are displayed below
the choice, with no silent fallback to TomTom.

The existing OpenFreeMap loader resolves versioned tile URLs through
`https://tiles.openfreemap.org/planet`. Place, POI, water, airport and street-name
layers are decoded separately from the roads. Label acquisition uses CSS-pixel
map zoom, at most 48 tiles per viewport and four concurrent requests. Native
tiles stop at zoom 14 and are reused when zooming closer, while labels retain
their screen-space size. The label consumer has a 96-tile / 32 MiB cache and
shares the bounded parsed-tile cache with existing OpenFreeMap consumers.
HTTP caching follows the provider's headers. OpenMapTiles and OpenStreetMap
credits remain inline even in labels-only mode and are released when hidden.
OpenFreeMap's public instance has no published request/view cap, but no SLA;
it supplies static map features, not live traffic.

**Data Layers → Street Traffic → Lines** draws TomTom raster flow tiles at
map zoom levels 0–22, with highway/local-road detail chosen by the provider
and renderer as the view zooms. Raster requests explicitly use `thickness=2`
(20% of TomTom's default 10), retaining thin strokes rather than wide bands.
Each map zoom requests its own tile geometry; no fixed-zoom image is reused
across levels. The raster disk-cache key includes the thickness, so previous
thick tiles cannot return through fresh-cache or stale-cache responses.
Satellite photographs do not expose measured road widths; this is a thin
traffic overlay, not an exact road-width measurement.
There is no camera-height cutoff for these
satellite traffic lines. Only animated dots and the legacy 3D vector-road
path retain the 8 km close-up limit. Lines is always visible on raster-capable
scenes, disabled until live-flow access is confirmed; the status check now
runs even when the camera is above 8 km. Existing Lines/Dots preferences
and share links remain unchanged.

TomTom `/flow` and `/traffic` tile routes keep the key server-side and share
the daily request budget and same-origin gate; `/status` reports access and budget.
The map-display routes `/map`, `/basic`, `/hybrid` and `/labels` are removed
and return 404 without spending quota.
Traffic tiles cache on the server for 120 seconds and refresh every two minutes.
Traffic, stale tiles, errors and provider status remain `no-store` in the browser,
so caching does not conceal stale-data notices or prevent recovery. Cached traffic
served after an outage or budget exhaustion is reported as stale, not live.

## Render pacing and the render governor

Retained moving layers request frames through explicit render ownership.
The render governor (`src/renderGovernor.js`) sets the loop's rate: the
holders' while anything holds it (the frame port tells it when the loop's
first hold is taken and its last released, its own holds included), the display's while nothing does, both capped by the
fixed 60 FPS limit. There is no Frame rate control, and saved frame rate
preferences are ignored. The viewer
starts at that cap until the governor is installed. Through the idle
render governor, the camera port holds continuous render from `moveStart` to `moveEnd`, and samples its
pose every 250 ms in between, so a camera drifting by rounding errors (no
`moveEnd`) is released after half a second at rest and held again if it moves. The world clock holds continuous render while
it plays away from the live edge (not while it steps or waits for data), so
playback draws at the display's rate too.

Every per-frame animator holds and releases through the governor; discrete
mutators call `governorRequestRender`. Any NEW per-frame visual animation MUST
register a hold; any new discrete scene mutation MUST request a frame —
`scripts/qa-perf.mjs` checks both. Hidden tabs stop the render loop.

Traffic holds continuous rendering only while enabled with shown animated dots, a pulsing jam heat-line, or road lines whose geometry is still building (replaced lines stay drawn until their successors are ready, so a rebuild never blinks; one set builds at a time, and of the rebuilds asked for meanwhile only the newest runs, when that build finishes; turning lines off removes them at once); hidden dots (`dots` off) and settled flow lines hold nothing. Empty and high-altitude views release the hold. A failed load leaves no hold only when no animated content is retained: if an earlier load succeeded, ingestion keeps its animated points and the hold stays. Population admission reacquires the hold and resets animation time. Clear, disable, and destroy also release it. Retained fading dots keep animation alive until they are removed. When the last point leaves mid height correction, the correction is settled at once, before the hold is released, so it cannot keep the layer reporting loading.

## Zoom limits and free look

Touch-first devices use three times the default Cesium zoom sensitivity, so
pinching traverses globe and street scales with fewer gestures. Cesium retains
its distance-aware zoom, collision handling and minimum/maximum distance limits.
Desktop trackpad pinch and two-finger scrolling use 4.5 times their original
response: pixel-mode Ctrl+wheel deltas are amplified 36× (originally 8×),
ordinary pixel-mode wheel deltas 4.5×, with a 540-pixel per-event ceiling.
This is 50% faster than the previous 24×/3× tuning, including capped events.
Line/page-mode mouse wheels, modifier scrolling and native touch pinches are
unchanged. Smooth pixel-mode mouse wheels receive the same boost as trackpads,
since browsers expose both through the same wheel events. This is a faster
trackpad feel, not an exact calibration against Google Maps.

Application user zoom stops with the globe spanning 80% of the viewport's
height, with the ceiling following the vertical field of view on resize.
This height-based framing can crop the sides on narrow portrait screens. Explicit camera
flight, share-link and story destinations can go farther; from there, user zoom
can't climb any higher and zooms in gradually from the current height, with no
jump to the cap. Cesium can still use the limit when it computes an automatic
bounding-sphere framing distance.
Above 300 km, outward movement from the controller's configured zoom bindings
(wheel, pinch distance and unmodified right-drag by default) pitches the camera
down towards 8° below the Earth's limb. Large steps reach the limb immediately;
near the active zoom-out ceiling, framing progressively steepens to nadir so
the full globe is centered rather than sitting below the viewport center.
The remaining margin eases into place, including after zooming stops or reaches
the ceiling. Continuous outward inertia is guarded without a time cutoff.
Two-finger tilts, modifier-specific tilts and other camera gestures cancel the
correction. A two-finger gesture counts as a pinch zoom only while the finger
spacing changes more than the fingers move up or down, so spacing drift during
a tilt is ignored. Explicit navigation handoffs, including toolbar tilt,
cancel it before animation begins. Zooming in, disabled zoom/input, non-3D modes, tracked
transforms and flights also cancel it; external pose changes cancel stationary
settling. Oblique views below 300 km are left alone.

`QA_BASE_URL=http://localhost:4173 node scripts/qa-zoom-out-guard.mjs` exercises
the real browser controller at desktop and phone widths with keyless fixtures.

Below 150 km Cesium sizes a wheel or pinch zoom step from the depth it picks at
the canvas centre. Icons drawn over depth (transit vehicles and most markers:
`disableDepthTest: Infinity`) sit on the near plane and write a depth of
exactly 0 there (`src/render/cesium/iconSetPrimitive.js`), which that pick
reads as nothing drawn, so it keeps the ground under the icon. Any depth past
the near plane would be taken for a surface a near plane's distance from the
camera, and the zoom would stop while an icon is under the centre.
`QA_BASE_URL=http://localhost:5173 node scripts/qa-zoom-under-icon.mjs` checks
this against a dev server (`npm run dev`).

Cesium's free look (Shift+drag, which turns the camera in place) works only
below 1,000 km. Above that height a few drags could turn the whole planet out of
frame and leave only stars, so Shift+drag does nothing there. Cesium also turns
the camera in place for a drag that starts on the stars below its trackball
height (7,500 km by default); that height is lowered to 1,000 km, so such a drag
orbits the globe above it, as it does higher up, and a tilt (drag or touch)
while the screen centre is on the stars there tilts about the planet's edge or
does nothing, wherever it starts. Rotation drags that start on the planet, and
zoom, keep Cesium's behaviour. How much of the frame shows the planet's surface is
measured by casting a 32×18 grid of view rays at the ellipsoid; while the scope
mask is on (the default) only the rays inside its keyhole count, since the mask
hides or dims the rest. Voice tilt and in-place turns of a free camera above
1,000 km stop when about a tenth of the frame still shows the surface (or about
as much as it showed when it started), never less than about 1% of the visible
frame, and a view that already shows less only keeps or gains what it has. A
turn that cannot go half a degree further without crossing that limit is refused
with a reason instead of reported as done, and a turn it accepts turns at least
that half degree. A voice tilt to an angle (or a bare tilt, to -45°) that the
limit stops short of is aimed at the angle where it stops, and its result names
that angle (`pitchDeg`) with a `note`. A turn that keeps or gains surface is not refused, even after
the window has been resized, except that near the limit, where the planet's edge
crosses the sample grid, sampling wobble can occasionally refuse one (most often
above about 15,000 km and on phone or ultrawide frames); nothing then turns away
from the planet. A turn that starts where the last voice turn left the camera
keeps that turn's limit, or a higher one if the planet now fills more, so
repeating the request does not take any more; once anything else has moved or
turned the camera, a turn is measured from what is on screen. When a camera move
ends above 1,000 km with no ray on the surface, the camera turns straight down
at the same position and heading. The end of a move is taken from Cesium's
move-end event and from a check of its own that samples the pose every 250 ms
after a move starts and acts once it has held for half a second, because at some
of these poses the camera drifts by a rounding error every frame and Cesium
never sees it stop. That check keeps watching until move-end arrives, recovering
once after each move that comes to rest, and gives up five minutes after the
camera last moved. Limb glow, and a surface sliver up to about one grid cell
thick (some 50 px on a 900 px tall frame), can count as out of view. The
zoom-out guard above keeps wheel and pinch zoom-outs in view; this catches the
other ways a move can end looking away, such as a saved or shared view that did.
Views with more surface than that, such as oblique high-altitude Director shots,
are left as they are, and so are tracked or locked cameras, a camera flight in
progress, a Director scene while it plays (holds included), a pointer held
down on the globe (a drag held still; with several fingers down, until the
last is released); a check a flight, scene or
held pointer defers runs once it ends. A release outside the window that the
page never sees counts as given once the window loses focus, the page is
hidden, the canvas loses the pointer's capture, or the pointer moves with no
button down. A Director
shot loaded or replayed outside a run is not a playing scene. A view that loses
its surface without a camera move (a resize, or turning the scope on) is left as
it is until the next move. A voice turn requested while the camera is tracked is
judged by the pose voice's release of the follow camera will leave, before that
release, so a refused turn keeps the tracking.

## 3D-only globe

The app draws only the 3D globe: the renderer it draws through has no 2D or
Columbus view. Voice tilt, in-place turns and the move-end recovery above are
written for that globe alone and carry no check for the other scene modes,
in which (Cesium's 2D and Columbus views) they would do nothing.

## Analyst region names

Analyst region queries resolve unique Natural Earth names offline without
geocoding, so Gold Coast and Ivory Coast name the West African natural regions.
Duplicate names require a geocoded containment anchor; when several entries for
the same name contain that anchor, the lookup stays unresolved rather than
selecting the largest entry. Natural outlines try exact names before aliases and
broader suffix variants. Follow-ups retain boundary provenance, and cancelled
lookups preserve the previous analyst cohort and boundary source. Navigation
search keeps a successful geocode, with no search or view-based region recovery.

## Polling while the page is hidden

Manager-owned periodic network updates pause while the document is hidden. Returning to a visible tab runs one overdue update per enabled layer without overlapping an active refresh and restarts that layer's polling schedule from the return, so the next poll follows one interval later whether or not the catch-up update succeeds; explicit refresh requests stay available. Transit also defers camera-driven feed admission while hidden and rechecks coverage on return. Visibility listeners are released with their polling intervals.

## Untrusted text normalization

External source labels, voice context text and compact card values share
`normalizeDisplayText` (`src/data/normalizeDisplayText.js`): control characters
become spaces, whitespace collapses and display text is bounded without splitting
surrogate pairs. Raw IDs remain untouched for lookups and reference follow-ups;
display normalization must not change provider identity.

## Annotation anchor heights

`src/annotations/screenAnnotationRenderer.js` does not sample the surface
height under an anchor whose whole accepted height range (-430 to 9000 m) is
behind the camera or below the globe horizon; such an anchor is hidden. A lone
point whose range lies outside one plane of the view frustum is not sampled
either. Both ends of an arrow are sampled even outside the view, so its visible
part runs to their real height. Until sampled, a point is projected at 0 m. At
most 32 samples run per `projectAll()` pass, oldest-refused first, and each
anchor retries a miss at most once a second.

## Shared distance checks

Shared distance checks use `src/geoDistance.js` with `{ lat, lon }` points and
the IUGG mean spherical Earth radius, 6371.0088 km. `greatCircleKm` is
canonical; `greatCircleMeters` is its exact metre conversion. Missing,
non-finite, and out-of-range points (latitude outside ±90, longitude outside
±180) return `Infinity`, so threshold and nearest-item consumers exclude invalid
positions. `src/data/approxDistance.js`, the equirectangular
viewer-proximity approximation, is deliberately separate, as are intentional
local angular, projection, ellipsoidal prefilter, and small-viewport
approximations. Four modules keep their own great-circle code:
`src/data/adminBoundaries.js` and `src/tools/area.js` pass unwrapped longitudes
across the antimeridian, so they cannot use the strict ±180 check as-is, and
`src/sources/adsbRecords.js` and `server/providers/common/geo.js` keep their own
implementations.

## Shipwrecks — EMODnet and Wikidata

The Events group includes **Shipwrecks** (`shipwrecks`, share-link token `01`),
off by default. `/api/shipwrecks` downloads EMODnet Human Activities'
`emodnet:heritageshipwrecks` WFS layer (about 7,000 wrecks in European waters
compiled from SHOM, Ireland's National Monuments Service, Historic England and
the Oxford Roman Economy Project; CC BY 4.0) and a Wikidata SPARQL query for
shipwreck items with a coordinate and at least one Wikipedia article (about
1,450 worldwide; CC0). A source that answered well is asked again after 24 hours;
one that failed is asked again after 15 minutes. Each source keeps its own last
good records: a source that fails, answers with nothing usable, or answers with
less than half of its last good set keeps serving its earlier records as stale
for up to seven days, and never removes the other source's wrecks. When the
page cannot refresh, the wrecks it shows are marked stale, and it removes them
once even the newest source is past seven days, counted from the ages the
proxy reported (so the page and server clocks are never compared; a wreck
both sources list is one record, so nothing is removed per source). EMODnet rows the portal took from
wrecksite.eu are skipped (that site is not openly licensed). A Wikidata wreck
with the same name within 3 km of an EMODnet wreck is merged into one record
that keeps the article link and takes EMODnet's year, sinking text, depth and
position accuracy. Only ship columns are read: EMODnet's long histories
(`ship_char`, `obj_desc`) are not. Sinking, cargo and description text that
refers to a person by a title or role (Mr, captain, master, owner, crew,
"reported by", …) is dropped whole by a keyword filter; a bare name with no
such word can still pass. Deaths appear only as a Wikidata count.

The globe draws a round marker with a hull and mast per wreck, all in one
billboard collection, ground-clamped with the depth test off and the horizon
cull GhostMaps uses, sized by deaths (a bigger toll draws on top) and coloured
by era (a legend under the row): before 1900 (ancient wrecks dated only by
period count here), 1900–1945, after 1945, and date unknown. A period filter
under the row picks a start year and an end year side by side (two pickers
over the years that have a wreck; a reversed pair is stored swapped); undated
wrecks show only when every year is selected. The filter is session-only (not
in the share link). Clicking a marker opens a `stateless` card: deaths and
survivors first, then the sinking date or year (or the archaeological dating)
and waters, vessel type, what happened, least depth and its quality, how well
the position is known, period notes or the Wikidata description, cargo or
finds, protected status and source.
Clicking the card opens the Wikipedia article (else the Wikidata item), the
wreck's own web page when EMODnet lists one, else EMODnet's portal. Voice does
not toggle this layer yet (prompt budget, as for the airspace layer).

## Wildlife Sightings — iNaturalist and Acartia

**Wildlife Sightings** (`wildlife-sightings`, share-link token `9`) is off by
default in the Wildlife group between Events and Weather. CONFIRMED and six
taxa presets round-trip in share links. Voice is off for this layer for now;
it is outside analyst queries and DETECT. Community observations are not a
census; private records are excluded.

`/api/inaturalist/observations` requests verifiable wildlife in view within
48 h (whales 7 d). Recency uses observation time: the `d1` date filter and a
strict rolling cutoff. Date-only rows qualify only when their day starts
within the window. Close views use a cached random sample of at most 200 rows;
global samples use newest observations first. Observation caches last five
minutes (global ten minutes), with stale fallback for at most one hour.

Observations and grid tiles share a paced priority queue: a four-call burst,
then one request per second, at most four in flight, ≤60/minute and a persisted
8,000/day budget. Superseded consumers leave before dispatch. The recovered
queue tail isolates failures; ordinary grid failures do not fail observations.
Provider 429 cooldown is shared; 5xx cooldown is resource-specific. Failed tiles
retain good cells for at most one hour. Stale replies carry `X-Data-Stale` and
known `Retry-After`. Failures keep filters and drawn rows, reporting DEGRADED
with retry timing; logs exclude request URLs and upstream exception text.
A partial failure still draws what arrived: a failed iNaturalist request, or
one failed half of an antimeridian view, keeps a good Acartia reply and the
other half, retains that area's last iNaturalist rows and reports DEGRADED.
The update fails outright only when every requested source failed. Each failed
source keeps its HTTP status and `Retry-After` (the HTTP status counts when no
`X-Upstream-Status` is sent), and the next request waits out the longest 429 or
5xx cooldown among them. One update requests both sources, so the cooldown
holds the whole layer; a fully successful refresh clears it.

`/api/acartia/sightings` adds Salish Sea marine mammals within 45.5–50.5° N,
126–121° W, cached ten minutes and stale for at most 24 h. A valid empty
snapshot, including one whose rows all fall outside coverage or the species
checks, is a fresh success that clears earlier rows; only a malformed or failed
upstream reply serves stale and starts a retry cooldown. WHALES accepts only
recognized cetaceans; other identified marine mammals appear under ALL or
MAMMALS. Sensitive iNaturalist locations remain 0.2° privacy cells; Acartia
positions are rounded to 0.01° on the server. Acartia comments are never retained.
Observer identity is retained only for photo attribution.

`/api/inaturalist/grid` supplies a dedicated, nonpickable billboard density glow,
with a view-relative density ramp from cool teal to warm amber. Overlapping
Gaussian splats span four logical cell widths. Empty snapshots paint nothing. Full footprints
stay inside the globe limb with a 5% radius margin; opacity fades from full at
3,000 km to zero at 8,000 km camera altitude. Culling and cached coordinates
add no per-frame work and leave sighting counts intact.

Only real sampled observation rows produce taxon badges at their public
positions. The badges use 28 px screen buckets, a 22 px overlap check and a
5,000-observation cap. Tinted circles have a white Material Symbols glyph and
1.5 px dark outline, remaining 12–22 px at all distances, including selection.
Glyphs: birds `raven`, mammals `pets`, reptiles `egg_alt`, amphibians
`water_drop`, fishes `set_meal`, insects `bug_report`, arachnids `pest_control`,
plants `eco`, fungi `umbrella`, other animals `category`, unknown `question_mark`.
A plain circle displays while the icon font loads. Row counts read
“{n} sightings in view”, using visible grid totals when available.

Views request at most six tiles, coarsening zoom for complete coverage. Server
and client keep bounded 400-tile caches for 15 minutes. Cached, stale and
adjacent-zoom tiles publish before network waits; each arriving tile replaces
its covered area, including healthy empty tiles. Grid tiles publish even while
the independent observation request is pending or failed. Enable waits for one
camera settle; camera acquisition uses moveEnd with a 600 ms debounce. The
documented UTFGrid endpoint's unspecified cell records have a schema guard;
see `KNOWN-ISSUES.md`.

Ambient cards use a fixed 96 px image width and a short creator name credit,
with a bounded frame cache. New cards fill free screen regions; visible cards
survive a random sample refresh until they leave the view or observation
window. The 110/125 km show/hide thresholds provide hysteresis; cards scale
and fade gradually through 120 km. Only painted photos suppress their own
badge and label. Labels yield to painted cards, then compete by ambient score;
repeated translated names within 80 screen pixels yield to higher-priority
content. At most 150 labels enter the host. Titles prefer a word boundary for
ellipses; accessible names remain complete. Selected thumbnails or names use
the shared selected chrome and paint lane, with no canvas source link.

Clicking a badge, label or photo flies to its supplied position and opens a
compact anchored photo card. Selection stays pinned across camera, filter and
sample changes until explicit deselection or layer disable. Its medium image
uses `object-fit: contain`, with names, compact observed age and creator/licence.
The card is the single source link to iNaturalist. Obscured sightings also stay
text-only; Acartia stays text-only with provider credit and whale guidance,
and its source link is always `https://acartia.io/`, never a contributed URL.
Placement avoids actual HUD, toolbar and rail rectangles, panning only when
necessary while preserving zoom. Escape, close or an outside click closes the
card and clears selection. Camera/layout changes reposition the card without
an idle frame listener; shell teardown also removes its host and subscription.

Attribution appears in the layer row and Data attribution popover:
“iNaturalist contributors · licences per record”, plus Acartia when drawn.
Disable/destroy releases the glow collection, texture atlas, timers, queues and
style listeners. Synthetic fixtures cover privacy, acquisition, rendering,
selection and card placement. Deterministic operation checks run in `npm test`;
wall-clock budgets run in `npm run test:perf`. All 11 locales are supported.

## Prohibited & Restricted Airspace — FAA special-use airspace

The Infrastructure group includes **Prohibited & Restricted Airspace** (`drone-airspace`,
share-link token `8`), off by default. `/api/drone-airspace` pages the public
FAA Special Use Airspace FeatureServer for `TYPE_CODE` P (prohibited) and R
(restricted), simplifies geometry, caches for an hour, and serves the last
good snapshot as stale when a refresh fails. The globe draws ground-clamped
outlines with a translucent fill: red for prohibited, orange for restricted.
Selecting a zone shows name, an altitude range built from the
`LOWER_*`/`UPPER_*` value, unit and reference fields (for example `SFC to
5,000 ft MSL` or `20,000 ft MSL to Unlimited`), times of use and controlling
agency,
plus a notice that the layer is informational only and not a substitute for
official UAS flight-planning tools. Pick ownership is unregistered so sibling
layer cards still work over a zone. Voice is off for this layer for now
(`VOICE_OFF_LAYERS`: the Realtime prompt has no room), so neither voice nor the
analyst can toggle or query it. The layer covers FAA prohibited and restricted
special-use airspace only, not the UAS Facility Map / LAANC grids, National
Security UAS Flight Restrictions or TFRs; the label and legend say so.
See the live-layers table below.

Vessel sources can report healthy empty coverage using a current, complete
snapshot with zero raw rows, a healthy transport and a positive last-message
time. This clears obsolete contacts and settles startup without manufacturing
position timestamps. Stale, incomplete and malformed empty results keep their
ordinary recovery behavior.

Every `/api` response on the dev and preview servers carries
`Content-Security-Policy: default-src 'none'; sandbox` and
`X-Content-Type-Options: nosniff`. `apiResponseHeadersPlugin` sets them ahead of
the Host check and matches `/api` the way the router mounts it (any letter case, a
`/` or `.` boundary, absolute-form targets), so errors, partial responses, Host
refusals and unknown routes are covered too; a route's own policy is sent as an
additional policy, never in place of it. The app document keeps its own policy.

Catalog source contracts and their consuming layers are declared in
`src/app/sourceComposition.js`. Omitted or null acquisition sources preserve layer
registration and serialization, report unavailable, and are refused by the
visibility lifecycle before initialization. Availability is held in an explicit
catalog lookup supplied to the lifecycle, without modifying layer instances;
unavailable reasons use the layer display name. Invalid supplied methods fail
construction. `createStandaloneApplication` and `createStandaloneCatalog` accept
`sources` overrides; unspecified entries retain
standalone defaults, and null entries explicitly remove a source. Street Level
accepts an explicit provider list. An empty Street Level provider
list uses the same unavailable lifecycle and disabled layer toggle. Directions (`getRoute`) and
Recent Imagery (`searchHls`, `getThumbnail`, `getTileTemplate`) use the same source
configuration boundary. Standalone selects their default adapters; layers retain
route normalization, imagery selection and rendering. Recent Imagery adapters
consume the HLS/VIIRS product schema and provide their own tile attribution.
The source factories are exported at `layers/directions/source` and
`layers/recent-imagery/source`. Configuration is applied at construction time;
there is no live source replacement.

Application catalog composition also accepts an optional `placement`, a
host-supplied placement provider (`src/data/placementProvider.js`): an object
whose `layer(kind)` returns, for `transit` or `rail`, either null or
`{ place(id, wallMs), observe?(id, fix), forget?(id) }`. Accepted fixes feed the
provider; its position, optional height, course and speed drive placement.
A null/throwing provider or an omitted kind retains the layer's own motion.
Transit and rail vehicles advance each frame in view while their placed
position changes. A held-still placement lets rendering idle and is checked
again each second. Transit draws at the placed point; rail uses the placed
point instead of its bound line.

Application catalog composition accepts an optional `streetLevelProviders` list.
An explicit list replaces the default Mapillary provider; an empty list removes
all imagery providers. Without that option, Mapillary is registered only when
`sources.mapillary` is supplied. An absent source leaves Street Level registered
with a truthful no-provider state, preserving layer controls and share tokens.
Malformed selected sources and provider definitions fail validation.
An explicit provider list bypasses the unused Mapillary source, including its
validation. Layer share identities and the legacy Mapillary `m` option remain
stable. Custom provider switches use the `r` option (`example-1*panoramax-0`),
with URL-safe separators and a shared layer-neutral boolean-switch codec, sorted by provider ID rather
than registration order, and round-trip through links and stored state. A receiver
applies only switches for its registered providers; absent custom switches leave
current defaults unchanged. Explicit provider toggles persist only their requested
switch IDs through the state coordinator; unrelated live values remain transient.
The custom switch field is bounded to 256 characters;
provider registration rejects compositions that cannot fit rather than truncating
identities. A malformed or duplicate entry invalidates the complete custom-switch
field. Whole-link size limits apply as well.

## Data Library

DATA LAYERS keeps its curated core layers; everything else lives in the Data
Library, opened from **Browse data library** at the foot of the panel. An entry
is a manifest in `src/library/entries/` that points at a live upstream its
provider hosts — a query API, a provider-hosted static file or a tile endpoint.
Nothing an entry describes is bundled, so a self-hosted instance serves every
entry without hosting data. Manifests are validated strictly when
`src/library/catalog.js` loads (unknown fields are errors), so an invalid entry
fails the unit suite. Authoring guide: [DATA-LIBRARY.md](DATA-LIBRARY.md).

Three kinds ship. A `dataset` (GeoJSON, GeoJSON Lines, CSV with lat/lon
columns, a JSON record list read from `source.records` with named or guessed
lat/lon fields, or a paged ArcGIS FeatureServer query) renders through the same
GeoJSON layer as Datacenters and Dams, with the manifest's label, up to two
card fields and an optional `rank` field that orders a capped set and feeds the
layer's level-of-detail priority (0–600, below the named/unnamed gap). A capped
dataset reads PARTIAL. A dataset with `source.view` is view-bounded,
for layers too large to load whole (FEMA USA Structures: ~135 million
footprints): below `view.maxAltitudeM` it queries ArcGIS for what intersects a
window around the point the camera looks at (half the camera height each way,
330 m – 5.5 km, clipped to the visible rectangle), one page per view after the
camera settles, replacing the previous set only when the new one is ready and
aborting a superseded request; above it the row reads "zoom in to load this
layer" and nothing is fetched. Footprints are ground-clamped polygons (draped on
Google 3D tiles too), without outlines. Zoom to layer lands straight above the
manifest's `view.sample` area at 60 % of the altitude limit. View-bounded
entries are ArcGIS or GeoParquet, and browser-direct, in this build.

`geoparquet` datasets are read in the browser with `hyparquet` (with `fzstd`
for ZSTD), imported lazily on first use; only the columns an entry uses are
decoded, and WKB geometry arrives as GeoJSON. A partitioned set
(`source.partitions`: an S3 ListObjectsV2 `listUrl` and a `keyBase`, both on the
source host) must be view-bounded. Its index — each file's GeoParquet footer
bbox, read with one range request per file — comes from `/api/library/index/<id>`
(built once per `cacheSeconds` and shared), or is built in the browser and kept
in `gev:library:index:<id>` on a static build. Footer bboxes can be stretched
by stray geocodes, so candidates are ranked by how much of each file's bbox
the view covers, read in parallel batches of four (up to eight per view)
until a batch has features in view, and each file read once teaches two
extents (`gev:library:extent:v2:<id>`): the box of every point rules a file
out, and the box holding 98 % of its points only ranks it, so later views skip
files that do not cover them and homes at a partition's edge are found on
later visits. The retired trimmed-only `gev:library:extent:<id>` key is
dropped. The last four decoded files
stay in memory. `display.colorBy` colours each feature by a field's value (a
dotted path such as `categories.0.title` is flattened into the feature's
`__gevColorKey`): view-bounded layers draw 6 px dots or filled polygons, other
datasets keep the GeoJSON layer's stems, cards and level of detail with a
per-feature colour (`featureColor` in `localGeojsonCore.js`). Values sharing a
`colorBy.labels` label form one legend group (coal, gas and oil are "Fossil");
values the manifest does not colour draw in `display.color` and count as
Other. The row legend lists each group with its count (in view, or in the
loaded set), one item per line as Fire Perimeters' does. Status-like fields
(GDACS and PortWatch alert levels, NWS severity, bridge condition) use the
fixed status palette (good #0ca30c, warning #fab219, serious #ec835a,
critical #d03b3b); categorical ones (fuel, EONET category, building
occupancy) use at most four hues that pass all-pairs colour-vision checks on
the dark globe, plus a neutral Other. Tile layers carry a static
`display.legend` copied from the provider's own scale (GBIF classic.poly,
JRC occurrence, Macrostrat's ICS period colours). Aerial photo layers (IGN, GSI
photos, swisstopo SWISSIMAGE) set `display.outline`: their covered countries'
borders draw as a thin white ground-clamped line, so the imagery's edge is
plain, with a "Coverage outline" legend item. Borders come from Natural
Earth's 1:50m admin-0 countries (public domain, fetched live once per page and
credited); `countries` draws every part (Japan's islands, Liechtenstein beside
Switzerland), `coverage` only the parts inside `coverage.bbox` (metropolitan
France). A failed border fetch costs only the
outline. The same layers set `display.aerial`: they drape above every other
imagery layer and raise themselves again whenever another drape is added, so a
basemap or weather overlay switched on later goes underneath. Each is
`source.bounded` (tiles requested inside `coverage.bbox` only) and names its
provider's no-imagery fill in `display.noDataColor`, drawn transparent through
Cesium's colour-to-alpha (max channel distance 0.02): measured fills are
swisstopo white, IGN's flat ocean blue (#0a3b59) and GSI's ocean grey
(#343434). Without both, a white fill covers the whole globe. A 4xx tile
answer counts as "no imagery here", never as a tile error. IGN's overseas
departments are outside its single bbox and are not shown. The aerial set holds 60
entries: 57 imported from the Open Imagery Register (national programmes in
Belgium (Wallonia), Germany, Estonia, Spain, Poland, Portugal, Australia's
NSW, and 49 US services: NAIP plus state, county and city programmes) plus
IGN, GSI and SWISSIMAGE, each with an `imagery`
block (type, published resolution, true ortho, years flown, refresh) that
Browse shows as a spec list. Tiles take `xyz` (with `{reverseY}` for TMS) or
`bbox` templates (`{bbox-epsg-3857}`: WMS GetMap and ArcGIS export, filled
by Cesium in the browser and by the proxy from z/x/y). Sub-national entries
draw a `bbox` rectangle outline without fetching the country borders. 35
entries whose licence the register gives only as "see publisher terms" are
operator opt-in. Norway comes from Kartverket's open
services (CC BY 4.0, "© Kartverket"; its zoom 12–20 Geovekst data may be shown
in live services but not copied): the topographic, greyscale, raster-topo and
nautical-chart caches (`xyz`), and WMS hillshade, DTM colour relief, sea depths
(from zoom 11, Kartverket's 16-class depth legend), county and municipality
boundaries, and the cadastre (from zoom 14). Norge i bilder needs
authentication and is not included. `mapterhorn-terrain` is the first
`source.encoding: terrarium` entry: Mapterhorn's global 512 px terrain-RGB
tiles are decoded per tile in the browser (`src/library/relief.js`) into
shaded relief with a six-class elevation legend in metres. A `tiles` entry (`{z}/{x}/{y}` template) drapes on the
active imagery host — the globe, or the Google 3D tileset — and follows map
stack switches; with no host it shows the existing "choose a globe map"
guidance, and its row reads DRAPED rather than a count. Only `dataset` and `tiles` entries are supported. Host packs and provider entries are not accepted.

Entries register their layer only when a viewer adds them, after the core
catalog is sealed: `LayerLifecycle.registerLibraryLayer` accepts only ids in
the `lib-<entry id>` namespace and only after `finalizeRegistrations`, and
`unregisterLibraryLayer` destroys them. Library layers never enter
`LAYER_STATE_REGISTRY` or the core token ledger. The panel groups them under a
**Library** heading after every core group and rebuilds its rows on a
`registrations` activity. Add switches the layer on; Remove destroys it.
A library layer's row carries two icon chips, on or off (the panel shows
row controls for an off layer only for Data Library rows, whose chips are
marked `whileOff`): **Zoom to layer**
(`zoom_in_map`) flies to the extent of the loaded features, or a tiles entry's
declared coverage, taking the shorter way round the antimeridian and showing the
whole globe for world-scale sets; **Remove from Data Layers** (`delete`)
removes the entry. Zoom on a layer that is off switches it on first (a
dataset only knows its extent once loaded). Zoom runs as an immediate
navigation (`layer`); reduced motion flies instantly. Icon chips (`chipGroup.js` `icon`/`action`) use
their label as accessible name and tooltip and carry no `aria-pressed`.

This browser's selection persists in `gev:library:v1` (`{ added, on }`), written
only for explicit (user, voice, tool) changes, like core layer state, so a
Context session's temporary changes are not remembered. Share links carry the
switched-on entries as `lib=<t>.<t>` with the permanent two-character tokens in
`src/library/ledger.json` (append-only; packs take none). A link's entries join
the viewer's library and, as for core layers, the link alone decides what is
on. Unknown tokens are skipped. The live hash follows the
initial-restore suppression. The compact `/share/<code>` link carries the
switched-on entries in field 29 (docs/SHARE-LINK-FORMAT.md), so Copy Link keeps
them, and a share opened later in the same tab (pasted address, Back/Forward)
restores them too. A share with no library entry on switches the recipient's
stored ones off and leaves them listed.

Browser-direct entries are fetched without cookies or a referrer, redirects
refused, bodies capped while streaming. Proxied entries go through
`/api/library` (`server/providers/library.js`): `/catalog` reports each entry's
availability and reason (`operator-opt-in`, `operator-disabled`, `key-missing`)
without secrets; `/data/<id>` and `/tile/<id>/<z>/<x>/<y>` reach only the
manifest's fixed upstream (the browser names an id, never a URL), refuse
redirects and off-manifest hosts, cap dataset bodies at the manifest's
`maxBytes` (≤ 32 MiB) and tiles at 2 MiB of `image/png|jpeg|webp`, cache per the
manifest's `cacheSeconds` (60 s – 24 h; at most 512 tiles), serve the last good
dataset as stale on failure, rate-limit per client, and never return upstream
text. A keyed entry must be proxied; its key comes from the server environment
through the key registry and its routes use the strict cross-site gate, while
keyless routes use the keyless gate so they work behind a reverse proxy.
Operators opt entries in with `GEV_LIBRARY_ENABLE` and remove them with
`GEV_LIBRARY_DISABLE`. A static build with no server still serves every
browser-direct, non-opt-in entry; proxied ones say they need the app's server.
The proxy is a fetch handler (`createLibraryHandler`, exported as
`gods-eye-view/sources/library`) that the dev server mounts behind its gates.
Another server can mount it with `listed` (hide entries: the catalog marks them
`listed: false` and Browse leaves them out) and `proxied` (route browser-direct
entries through it: the catalog marks them `fetch: "proxied"`). A routed
view-bounded entry asks for its box snapped to a power-of-two grid
(`libraryViewBox`, `?bbox=` on `/data/<id>`); GeoParquet entries are read on the
server then. Tile, data and complete index answers carry `public,
max-age=<cacheSeconds>` (`private` when keyed). `createApplicationTools`
takes `library.fetchTile` and `library.fetchData` so an application can fetch
library tiles and proxied datasets through its own cache.

The Browse dialog is a `dialog[data-panel-surface]`: modal, labelled, search
focused on open, Escape and backdrop dismiss and return focus to Browse, and it
closes while recording hides the panels. Its surface is
frosted glass (a lighter `--glass-bg` than the rails, a 22 px backdrop blur
clipped to the theme's frame, a barely dimmed backdrop), so the globe shows
through without the HUD text behind it competing. An added entry that is on
offers ZOOM, which closes the dialog and flies to it. Above the intro, four
stat tiles summarise the library: Datasets (every entry, broken down by kind),
Themes (how many distinct themes the entries cover), Added (and how many are on
the map), and Map features (features loaded by dataset layers that are on;
tiles have no count).
They refresh with the dialog and once a second while it is open, so counts
land as datasets finish loading. The line beside **REMOVE ALL** answers the
filter ("Showing 2 of 8"). **REMOVE ALL** removes every added entry; its first
press arms a confirm for four seconds. It lists
addable entries first, then entries this instance would need to switch on, then
packs, with kind, status, opt-in or key badges, provider, coverage and a licence
link, and filters by text, theme and "only what this instance serves".
Archived entries are hidden unless added. An entry's attribution and licence are
registered in the Data attribution popover while it is in use.

The Browse dialog is a Vue view (src/ui/views/panels/DataLibraryDialog.vue
and DataLibraryCard.vue, teleported to the body from LayerPanelsView) over the
`gev-data-library` Pinia store; src/ui/libraryBrowser.js is its framework-free
owner (open state, filters, the rows they show, Remove all) and the text
helpers the view renders, so every label follows the locale. Only the modal
open/close and focus moves are imperative.

Seeds: NASA EONET open events (GeoJSON, browser-direct), EIA US power plants
≥ 100 MW (ArcGIS, browser-direct, ranked by capacity), Smithsonian GVP Holocene
volcanoes (WFS GeoJSON, proxied — the upstream sends no CORS headers), NASA
Black Marble 2016 night lights (tiles), and the NYC,
operator-restricted sources. From the Ask dataset registry (its live,
mappable sources that are not core layers): the WRI Global Power Plant Database
(provider-hosted CSV, the 10,000 largest of ~35,000 by capacity, so it reads
PARTIAL), NWS active alerts that carry their own polygon (zone-wide alerts have
no geometry and are dropped), NOAA CO-OPS tide stations (JSON records), and IMF
PortWatch chokepoints and port disruptions (ArcGIS, operator opt-in until the
reuse terms are confirmed, as Ask holds them in hosted mode). FEMA/ORNL USA
Structures (CC BY 4.0) is the first view-bounded entry; its service refuses a
query page smaller than its own 2,000 records, so the probe asks for a full
page. Addresscloud's EPC ratings for England and Wales (Source Cooperative,
read from `s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop`, 344
local-authority GeoParquet files, OGL v3.0) are the first partitioned
GeoParquet entry, coloured by band A–G with the official EPC colours. From an
open/freemium registry review (commercial sources excluded): GDACS disaster
alerts; the National Bridge Inventory (view-bounded, coloured Good/Fair/Poor);
EPA Superfund sites and Toxics Release Inventory facilities (view-bounded); and
tile overlays for Macrostrat geology, GBIF biodiversity density, USGS
topographic and hydrography maps, IGN (France) aerial photos, BKG
TopPlusOpen, GSI Japan map and photos and JRC surface water occurrence.
`npm run library:check` validates manifests,
the ledger (append-only with `--base-ref`, run in CI on pull requests) and the
generated DATA_SOURCES.md section; `npm run library:probe` hits every upstream
once; `npm run qa:data-library` is the browser gate (fixture-backed).

A tile
entry whose coverage needs more than 256 tiles at its minimum zoom (Norway's
cadastre from z14, sea depths from z11) is hidden below that scale through
Cesium's `minimumTerrainLevel`, so zoomed out it requests nothing. A
partition index whose footers keep failing after two retries is
`complete: false`: neither the server nor the browser keeps it as whole, a
complete earlier index is served instead, and it is rebuilt after five
minutes. A view that leaves partitions touching it unread is PARTIAL. Listing
pages and footer reads are size-capped and ranges are validated.

## Utilities panel

UTILITIES is its own left-side panel, between Data Layers and Scenes, with
its own rail item (`handyman`). It is a `RailPanel` (`#utilities-panel`) in
`src/ui/views/LayerPanelsView.vue` and holds the Directions layer row, which
`LayerPanel` renders into `#utilities-toggles` instead of the Data Layers
list, then Draw (`DrawControls.vue`) and Import (`GeoImport.vue`), which keep
the ids they had in DISPLAY. Without `#utilities-toggles` (a host that
omits the panel) Directions stays in Data Layers under its Utilities heading.
Radio stays in Data Layers under
"Audio". Like the other side panels it follows the one-open-panel rule,
remembers its state, and is not part of share links. It hides while recording. Voice `show_data_layers_menu` for Directions opens Utilities, the
panel that holds its row, and `set_panel_open` reaches it as
`utilities-panel` or by "utilities", "draw", "drawing" or "import". On a phone
it sits collapsed in the Layers sheet under Data Layers.

## The Visual panel

Visual (`#pp-toggles`, `DisplayPanel.vue`) contains retained map-source
selection, detection tuning and Reset to default. Map sources remain selectable;
an unavailable source exposes its reason without exposing credentials.

The map is normal and unfiltered, the Minimal HUD is visible and the scope is
transparent with no mask. Atmosphere and stars are on; Sun, Moon and Milky Way
are off. Bloom is off, sharpen is on at 0.8, and rendering has a hard 60 FPS
ceiling. These are fixed policy, not user settings, and cannot be changed by
saved links, scenes or reset. Day & Night lighting remains toggleable and
remembered in Data Layers.

Detection starts at DENSE 75, ELASTIC allocation, fade 7% and outside opacity
1%. Detection settings and map selection remain shareable.

## Side rails and the screen edge

The standalone page mounts Context alone on the right, restoring its
Inspector, selected-item details and layer Properties. Its right-rail
shortcut opens the panel, and phones offer the Context sheet again.
Weather, News and Recent Imagery readout panels remain absent; their map
data layers remain available through Data Layers. The `context` view host
uses `data-gev-context-only` to omit these auxiliary panels. Host applications
that omit that attribute retain the complete view.
Visual and Street Level remain in the left tools.

Visual (`#pp-toggles`, the display settings, rail item `palette`) is the last
panel of the left column, after Data Layers, Utilities, Street Level and Authoring, and
opens from the left rail like them (`PanelLayoutController`, falling back to
the right column in a host without a left stack). Context leads the right
column; hosts with auxiliary readouts place those panels after it.
Contextual selections and the phone Context tab still open its details.
Street Level opens from the left
rail alongside the other tools. An open
Context panel takes the column's full height; the other right panels
keep the content-sized layout and its hysteresis band. With nothing open, a
rail's icons and their names show as two glass pieces side by side; once a
panel opens, the icons stay in place and a highlight slides to the open one.

Each collapsible panel header has an edge switch (`UiPanelEdge.vue`,
`src/ui/panelEdge.js`): it moves that side's panels over their rail to the
screen edge, with the rail as a row of icons above the open panel, and back.
The choice is per side, kept in `localStorage` (`gev.panelEdge`), and applies
on the desktop shell only: phones keep their own layouts and do
not show the switch.

Scrolling the wheel at a screen edge (`src/ui/railEdgeScroll.js`, from the
edge to just past the rail, at most 84 px) steps that side's rail to its next
or previous panel instead of zooming the globe, wrapping round at either end.
One gesture is one step, trackpad coasting included, with at least half a
second between steps; a step that comes too soon is held until then and is
dropped if the pointer leaves the strip. Panels, controls, dialogs and the
world timeline in the strip keep their own wheel. The strip is off on phones
and touch screens, while the rails are hidden (recording), and it
follows the rails' sides in a right-to-left language. On a phone, Visual is in
the More sheet.

## Context panel

Context leads with one card for a picked retained item. The entity context
bridge (`src/ui/entityContextBridge.js`, `src/data/pickedContext.js`) publishes
the selected record to `src/ui/stores/entityCard.js`; `EntityCard.vue` renders
source-backed facts, location and supported actions. Transit records retain
their motion and fleet information.

With nothing selected, the Inspector shows the place under the center of the
screen, or coordinates when there is no nearby bundled city. A new point
shows UTC and “local time loading…” while its own time zone is pending. A
confirmed zone shows local time and UTC. Globe view and failed zone reads
show UTC. Local weather uses the same reading. It shows conditions,
temperature, feels-like, wind, cloud, visibility and precipitation, with an
Open-Meteo credit and the age of older readings. A stalled read times out
after 15 seconds. A failed reading is retried after one minute.

The Inspector and selected cards share a radius of 25 to 1,000 km (default 250
km). The browser saves the choice and uses it to filter loaded items. A saved
2,500 km choice reads as 1,000 km. Nearby groups results by enabled layer and
sorts each group by distance. An empty group disappears while its count
remains. Unavailable counts show the feed state. Field readings appear under
“At the centre of the view” and include observation age for Air Quality and
GNSS. Air Quality also lists nearby stations. Overlay tiles show their map and
feed state. News reports stay in the News panel. For GeoJSON lines such as dam
crests, distance uses the nearest mapped part of the line. Cable distance uses
samples along each line, so a cable can fall just outside the radius near a
boundary even when its line passes inside.

At globe height, a layer's block shows what it has loaded at the feed's scope,
with feed state and a breakdown where available. Each block can show the
three visible items nearest the view center.
Context search returns up to 12 matches per layer and keeps the loaded total.
The Omnibar's in-view results use the viewport. The Bhote Koshi reconstruction
panel owns its evidence controls while open. The independent locator lists
places from its active presentation.

With all layers off, the open Inspector shows [last-known worldwide
counts](#nothing-on-count-tiles), then local weather and daylight or globe
UTC, followed by camera height. It offers up to three Suggested layers, or a
Data Layers action. On a phone either action opens Layers. Opening Suggested
Layers focuses the Suggested chip in the Data Layers finder. With layers on,
suggestions appear below Nearby and the action reads “Open Data Layers”.
Expanded Context uses the full-height side column.

Weather and count work pauses when the Inspector is covered or hidden,
including when the page is hidden. Returning to the same point retains
its successful reading. A due retry waits until the Inspector can read
again.

The Radio strip remains in Context. Turning Radio on opens the panel.

Context does its reading while its panel is open. Selected cards use the
regional brief for weather; earthquakes, tropical storms and
fire perimeters come from the same feeds as their layers, cached for five
minutes; satellite fire hits only while the FIRMS layer is on.

### Nothing-on count tiles

With no layer on, Context's "Worldwide, last known" tiles read eligible retained
provider caches without making upstream requests. FIRMS counts detections in
the trailing 24 hours from acquisition-minute totals in memory or on disk;
a key is required. Successful refreshes write the disk summary.

`GET /api/layer-counts` is keyless, same-site and `no-store`, accepting GET
and HEAD with 60 requests per peer per minute and 1,200 overall. Metered
TomTom/Google layers are excluded. The browser caps responses at 16 KiB and
waits up to 10 seconds.

Entry to the nothing-on view can refresh after a 30-minute cooldown. Closing
the Inspector cancels a pending request and restores its previous cooldown;
a timeout keeps it. Undated counts do not replace a prior dated count.
Omitted layers show no worldwide count. Count ages use the server clock;
the saved FIRMS summary survives restarts.

## Wikidata cities pack

`src/data/local_data/wikidata_cities/cities.json` bundles 31,827 settlements of
15,000 people or more from Wikidata (CC0, 1.6 MB): name, position, population,
country and Wikidata id. `src/data/wikidataCities.js` reads it on the first
lookup and answers `nearestCity` (the largest city within 12 km, else the
nearest within 60 km), `citiesAround`, `findPlace` ("Paris, France", or the
nearest namesake within 150 km of the view, else the largest; asked to, it
counts the smaller places of the detail tiles near the view too) and
`countryName`. Names match without case or accents ("lodz" finds Łódź). The
app never calls Wikidata; `scripts/build-wikidata-cities.mjs` rebuilds the
pack and fails if well-known cities are missing or a known grouping such as
the New York metropolitan area gets in. The Context panel reads names from
it. Sources and licence: `DATA_SOURCES.md`.

## Data Layers finder and section index

The Data Layers header has a search button and a filter button
(`src/ui/views/panels/LayerFinder.vue`). Search opens a field under the
header that matches each layer's name on screen and its English name; Escape
closes it and leaves the panel open. The filter is a small popover with two
groups, Status (All layers, On, Off: whether the layer is enabled) and
Category (the list's groups, kept by their key, so a language change keeps
the choice). The arrows, Home and End move through it and Escape closes it.
Rows and groups that are left out hide; chips under the header show the
active filters and clear them, and "No layers match" says when nothing is
left. The application passes its Finder store's filter to the layer list.
A standalone layer panel keeps its own filter through remounts. Neither
the search nor the filter is saved or put in share links. A
voice request that points at a hidden layer clears its list's Finder before
scrolling the row into view.

A column of ticks down the list's inline end
(`src/ui/views/panels/LayerSectionIndex.vue`) has one tick per group still
shown; hovering or focusing a tick names its group beside it, on whichever
side has room, and clicking scrolls the list there. The tick for the group in
view is lit. Phones do not show it.

## God's Eye View in conversations

Tool answers that can be shown in God's Eye View include a view: camera, layers,
map and marks, written in the
share-link format (`gods-eye-view/view`). `show_in_gods_eye_view` shows a view as live
God's Eye View inside clients that display MCP Apps, and as a link everywhere.
The panel runs the app's panel build (`npm run build:panel`, served at
`/panel/`) and loads it, with its data, through the MCP server, so it works
in Claude Desktop and in the Codex and ChatGPT desktop apps with a local
server and no HTTPS. `?embed=1` shows the app as the globe alone and takes
new views from the page that frames it; framing is off unless
`GEV_EMBED_FRAME_ANCESTORS` allows the framing page. MCP leads with the tools that find
what to show. See [tools and the MCP server](TOOLS.md).

Stdio processes from one install share the panel key in
`.gev-cache/mcp-panel-key`, resolved from the checkout rather than the client's
working directory. First creation is atomic; malformed-file repairs select one
winner and concurrent processes re-read it. A busy repair waits at most two
seconds before falling back. If the cache cannot be read/written or repair remains
busy, stderr reports the fallback to a per-process key; cross-process panels can
still fail in that mode. An abandoned `.repair-lock` is left intact: after
confirming no repair process is running, remove it to allow repair on restart.
HTTP MCP servers retain per-server keys. This key is a panel routing guard, not
authentication. Large-response continuations remain process-local and require
consistent tool-call routing. Cross-process sharing is not confirmed on
Windows/Claude Desktop Cowork (#927).

## Tools and local MCP server

Tool argument string lengths follow JSON Schema Unicode code-point counts, so supplementary characters count once rather than as two UTF-16 units.

Query timestamps outside the representable Date range are reported as null, preserving the rest of the result row.

`gods-eye-view/tools` defines queries that answer questions from the app's data,
and `gods-eye-view/tools/mcp` exposes a composed catalog over the Model Context
Protocol. `npm run mcp` serves Core's tools over stdio to a local MCP client,
reading from a running app's `/api` routes (default `http://localhost:4173`).
The development and preview servers also serve the tools over HTTP at `/mcp`,
accepting only direct local requests: a loopback host on the port reached,
an `Origin` (when sent) from that same host, no proxy forwarding headers, and
launcher sharing off.
Queries cover retained environmental, weather/imagery, transit, traffic,
radio, terrain, infrastructure, military installations, map features and Nepal
evidence sources, plus combined situation briefs and app views. They reuse
portable source factories, accept explicit areas and bound returned lists.
Cancellation prevents stale results. Voice exposes supported queries beside
its app actions through the same lazily loaded catalog.
See [tools and the MCP server](TOOLS.md) for the current tool list.

`find_submarine_cables` lists and counts each cable once: TeleGeography splits
a few cables (2Africa, Echo) into several features under one id, and such a
cable matches when any of its parts crosses the area.

Catalog calls check their cancellation signal immediately before executing a
tool. Already-cancelled queries do not start; cancellation after execution starts
is left to the tool and its caller.

Fire-perimeter queries test the polygon interiors and holes of each fire's
pieces on continuous unwrapped longitudes, matching the short-edge convention
used for boundary intersections: a fire is in the area when one of its pieces
is. An outline crossing ±180° contains nearby boxes and radius areas without
also containing their counterparts near Greenwich. A fire is returned at its
card anchor, which the source gives; for WFIGS it is a circular longitude mean
over the largest outer ring (excluding its repeated closing vertex), with the
relative-area comparison following short longitude edges so a small
dateline-crossing part cannot outweigh a larger ordinary part. Context's
hazard list measures distance to the same anchor. Tests:
`src/tools/area.test.mjs`, `src/tools/queries/environment.test.mjs` and
`src/layers/perimeters/records.test.mjs`.

## Bottom-corner placement

The desktop command dock uses the shared 0.9rem bottom gap. The World Timeline
uses that baseline with the Omnibar dock, or 2vh otherwise; both rise
when attribution reaches their horizontal lane. The map attribution row sits on the Power
Up baseline (bottom right when the page runs right to left, where the corner
row moves to the bottom left). A credit line too long for the space before the
corner row wraps upward instead of running under it. The visible Minimal HUD has no alternate readout layout.
The Omnibar dock, World Timeline, credits and remaining panel chrome retain
their own responsive positioning and required attribution clearance.

## Weather, wind and cyclones

Wind appears in the Weather group before Audio. The surface-weather prototype
uses keyless NOAA GFS or ECMWF IFS forecasts on an approximately 1° display grid.
It defaults to 10 m wind trails over the basemap. Speed shading is an explicit choice; older v2 links keep their original speed-shading meaning.
Left weather rows contain only the toggle and one status line with a source
tooltip. Configuration lives
in each WEATHER card's Settings section: model, No color field, Speed, Pressure,
Temperature, wind units, Pause/Resume and **Inspect center** for wind; coverage,
image treatment and opacity controls for observed products. Cyclone cards carry
the advisory, position time, wind, pressure and geometry status, a Storms
section whose entries select and fly to the advisory, and the official
advisory link. Settings and Storms default closed; disclosure choices last for
the page session.

Inspect center adds an open Reading section to the wind card with captured
coordinates, interpolated wind speed and meteorological direction, selected
scalar, model, valid time and freshness. Clear reading removes the sample and
map marker. Model/field changes or refresh also clear them. Unit chips reformat
the captured sample without resampling or moving its marker. There is no separate
floating reading surface. The card shows forecast issue and valid times.
Animation moves through a fixed forecast and leaves the forecast time unchanged.

Temperature is air temperature at 2 m in °C; pressure is mean sea-level pressure
in hPa. Temperature uses fixed −40..50°C colors; the colors do not change the 1°
forecast or the numeric inspection values. Optional companion fields come from
the same model run/forecast as the wind. A missing or invalid companion leaves
usable wind visible and identifies the selected field as unavailable. The color
texture drapes the globe basemap; on
photorealistic 3D Tiles the same 360×181 raster is a raised shell 5 km above the
ellipsoid. With GPU rendering, the color field fades out below ~1,200 km camera
height and is hidden at or below 200 km. Globe imagery keeps the smooth
per-frame fade. On 3D Tiles, the shell alpha is quantized to 0.1 steps and
updated only on camera move end, installation or rehome.
GPU wind curves follow the sampled forecast field. Their 12 km display lift is a
rendering aid; the source remains 10 m wind,
not a forecast at the displayed height or a street-level observation.

The renderer owns field installation, scalar imagery and the animation lifecycle.
It bakes at most 7,200 curves (1,200 below 700 px; a geometry budget, not forecast resolution) with at most 33 geographic points each on the CPU
when installing a wind field, then advances a GPU phase along those curves
without CPU projection of every point on every frame. Regional 30° batches are
culled against the horizon and view frustum each frame, including when the globe
is hidden; curves fade below 60 km and disappear at 15 km. Animation stops when
no batch is visible and resumes on camera events. A canvas renderer is
available as a fallback. Pause and reduced-motion mode show a static flow view
without an idle animation loop; hidden tabs suspend animation, and
disable/destruction releases owned rendering
resources and subscriptions. The globe relief helper is enabled with Wind and
released when Wind is disabled. It uses terrain vertex normals
for view-directed shading, falling back to global globe-curvature shading when
normals are unavailable; the fallback does not show local hillshade. Neither mode
adds elevation data or represents sunlight. Relief is the globe port's
`hillshade` surface shading: the renderer never replaces a globe material
someone else holds (it waits until that one is gone), gives the globe back
when Wind is disabled, and leaves later owners intact.
Source acquisition retains deadlines, body budgets, disconnect cancellation,
per-model/field singleflight caching and one-minute failure backoff. Application
catalog construction owns each instance.

Separate Weather observation layers provide radar and satellite history; none
claims measured cloud volume.
Weather imagery releases its camera move listener on disable and registers it once on re-enable. Disabling also clears active imagery work.
A staged weather frame with loaded tiles and no pending requests rechecks
readiness on a single 150 ms wake timer instead of requesting every render.
The readiness conditions and two settled frames govern promotion;
completion, cancellation, replacement and teardown clear the wake timer.
Weather imagery drapes onto the globe basemap. On photorealistic 3D Tiles each
observed product is instead a raised, translucent shell: one rectangle over the
product bounds at a fixed height (global infrared 5.5 km, regional infrared
5.8 km, radar 6.2 km, lightning 6.6 km) showing one full-extent image per frame.
Shells avoid Cesium's per-primitive texture budget and the per-tile coverage
rebuild on each change that draping onto 3D Tiles would need, and show at any
camera height. Shells draw first in the opaque pass, in height order,
alpha-blended without depth writes: lightning draws over the other products,
other map content draws over the shells, and shells are not pickable. A
map-source change tears down one renderer and restages the shown observation on
the other. A map without an imagery host pauses history while metadata refresh
continues, then resumes when a host returns.
Globe tiled products use 256 px tiles to maximum level 6, or to the level a
feed that supplies its own tiles names for the product (`frameMaximumLevel`,
0–12; any other answer keeps 6). The tile proxy accepts
size=256 (default), 512 or 1024 and keys cached bytes by size, retaining the
24-hour immutable response and eight upstream slots. The image proxy serves every
product as one whole-extent PNG at its advertised bounds, up to 4096×2048 for
radar, regional infrared and lightning and 2048×1024 for global infrared
(`size=W×H`, default the maximum), capped at 16 MiB and cached by product, time
and size. The WMS capabilities advertise no size maximum. Devices whose texture
limit is below the product size request halved images.
On 3D Tiles, each shell except global infrared also draws a detail window: the
shell's own surface samples a second, 4096×2048 image of the area around the
view inside that window, so the two images share one mesh and never blend. On
camera move end and host switch the window is centred on the camera's ground
footprint, max(2 × its longitude span, 6°) wide and half as tall, on a 0.5° grid
inside the product bounds. It is used only while narrower than half the
product's longitude extent and while the view overlaps the product; it moves
only when the view centre leaves its inner half or the span changes by more
than 50 %. A window applies once its image has drawn; until then the
full-extent image covers it. A new frame swaps the full-extent image first and
keeps the previous detail image until the new one decodes, over at most one
newer frame; a moved window hides until its image arrives. Global
infrared contrast depends on the requested extent, so it keeps one image. The
image proxy accepts `bbox=west,south,east,north` for every product: inside the
product bounds, 2:1 within 1 %, rounded to 0.25°, up to 4096×2048 (the
default), cached by product, time, size and bbox. Diagnostics report
`shell.detail` (`bbox`, `size`, `ready`, `enabled`).
Satellite clouds offers NOAA (default, hourly global mosaic, 60°S–60°N) and
EUMETSAT (global geostationary composite including India, polar gaps,
three-hour observations spanning 72 hours) source buttons at Vivid opacity (70%).
The selected source persists locally and in share links. Switching cancels old
requests and clears old imagery without moving world time.
EUMETSAT uses the fixed `mumi:worldcloudmap_ir108` WMS layer and `raster` style
at `https://view.eumetsat.int/geoserver/wms`, with EUMETSAT/partner credit.
Its advertised `PT3H` archive interval is expanded only for the trailing
72 hours relative to the latest observation (at most 25 frames), not for the
entire archive. Arbitrary timestamps and other interval formats are rejected.
North America and Soft are retired;
older saved selections and share links restore as Global and Vivid.
It always applies Clouds only, including for older saved Full or partial-filter
settings. Its inline source information shows only the source heading/cadence,
without timestamp, observation age or coverage lines; errors and availability
warnings remain visible. There are no region, opacity, image-mode, filter-slider
or View coverage controls.
When the Weather readout panel is
omitted, each weather layer's available controls,
observation times and errors appear inline in Data Layers instead of being
hidden with the missing panel.

Clouds only applies a soft brightness ramp to decoded pixels once, using
Cesium's sRGB-to-linear conversion (`channel ** 2.2`) and smoothstep from 0.00
to 0.40, with its midpoint at 0.20. RGB is unchanged; source alpha is scaled
by the brightness ramp before Vivid layer opacity is applied. This is a display
filter, not a cloud mask. The renderer retains Full and intermediate transfers
for lower-level callers, but the Satellite clouds layer always uses 100% filter
strength. Legacy `f`/`a` and numeric share-link values remain readable and restore
as Clouds only.
Other observed weather layers retain Soft and Vivid opacity presets.
Global infrared fetches one capped 4 MiB, 2048×1024 mosaic per frame and decodes
and processes it before staging. Globe hosts crop that canvas into 256 px tiles
to maximum level 3 on a geographic 2×1 root grid bounded to the manifest extent,
avoiding request-dependent contrast seams. On globe hosts, a feed that supplies
tiles and names a level for global infrared instead has it drawn from its tiles
to that level,
each tile given the same display transfer as regional infrared tiles, and no
mosaic is read.
On globe hosts, regional infrared retains network tiles and processes each
decoded tile once; shells process each whole frame once.
Exact-time tile and image responses are immutable for 24 hours; manifests and
errors remain uncached. Each globe renderer retains up to 6 processed global
mosaics in a least-recently-used cache keyed by product, observation time and infrared
mode (up to 48 MiB of canvas pixels). Each shell keeps decoded full-extent and
detail images in one least-recently-used cache bounded at 128 MiB, keyed by
time, mode and window: the shown frame and the warmed next frame, each
full-extent and detail; nothing older survives them. Disable clears the caches.
Cache hits skip
fetch/decode and report `mosaic.cached: true` with zero decode time.
After Satellite clouds first displays an image, two background workers preload
the other advertised observations without waiting for Play. Each layer retains
up to 25 compressed global PNGs (100 MiB maximum), keyed by their complete
same-origin image URL (product, exact time and size). This survives decoded-canvas
eviction: replays may decode again but need no image API calls for retained PNGs.
Foreground loads share any pending preload. The cache and preload requests are
cleared on disable or source change; suspension cancels background loading and
resume fills remaining frames. Failed preloads are reported, with missing frames
still acquired on demand. Diagnostics expose `historyCache` frame, byte and pending
counts. Satellite loading status is shown only before its first successful image;
frame diagnostics and the timeline's buffering spinner still describe later loads.
During playback, a successful frame warms the next advertised observation,
without wrapping at the end. Global imagery warms a decoded frame and shells warm the
next frame and its detail window; globe tiled
products fetch at most eight level-0/1 tiles intersecting the view and product
bounds. Prefetch is best effort, has a deadline, and cancels on frame
replacement, pause, suspension or clear. Diagnostics expose the renderer
(`host`), mosaic count and active prefetch state.
On globe hosts a replacement becomes visible before the previous layer retires
on the next rendered frame; a shell keeps its previous texture until the new
image is uploaded. Failed acquisition or staging retains the previous
observation. Imagery ordering skips already ordered layers. Diagnostics expose
the infrared mode and mosaic fetch/decode state.
Throttled weather requests (429/503) get at most three retries per tile within
a frame, independent of other tiles; successful requests reset only their own
counter, and closing a frame clears its retry state.
No code or assets from Mapped.earth's public bundles are reused; no
application licence grants reuse.

The right-rail WEATHER panel shows active-product readouts, coverage badges
and legends; its heading shows the newest selected frame and its age while
live (each product's newest, suspended products included), or the timeline
time in history, and each product card shows its
displayed frame's UTC time and age, marked synced or nearest in history.
With Rain radar, Satellite clouds or Lightning density on, the world timeline
appears and moves observation history (drag back, Play, Live); wind alone does
not show it. Frame selection, eligibility gaps and Play are described under
Local Weather review candidate below.
The panel hides when empty, auto-expands once per page
session and then preserves the user's collapsed state. Status lines reserve their space and refreshes are coalesced
per frame. Generic keyed rail cards preserve DOM nodes and avoid identical
writes; the weather panel owns descriptor mapping.
Inspection emphasizes the chosen scalar and marks the exact sampled location;
the passive marker follows that snapshot, respects globe occlusion and disappears
on dismissal, field/model changes, disable or teardown. Clean view and
recording mode hide weather presentation with the other controls. Scalar changes
reuse native wind geometry when the model, issue/valid time, grid and U/V values
are identical; new or revised wind rebuilds. Source and renderer clocks
are independent of the shared Cesium clock.

Weather also offers default-off lightning density and cyclone advisories.
Lightning uses NOAA/NWS nowCOAST's public derived 15-minute density product from
Vaisala NLDN/GLD360, with ten-minute metadata refresh and exact source times.
Coverage is the Americas/Pacific (110°E across the dateline to 0°, 25°S–80°N),
not worldwide detections; units are strikes/km²/min ×10³. It is neither raw GLM
flashes nor a live strike counter. Lightning uses fixed Vivid opacity, with no
Soft/Vivid or coverage-navigation buttons. Its color scale appears above the
bottom-right language controls only while the layer's displayed status is ON
(not OFF, UNAVAILABLE, loading or transitioning), rather than
inside the layer section; source-provided scale labels and units are retained.
On phones, where corner controls move to the top, the scale sits below them.
Weather imagery orders scalar context below
satellite, radar and lightning consistently across enable and history order.

A weather source can describe its own products (credit, units, coverage,
legend) through an optional `display` object in each product manifest:
`source` (≤60 characters, the row's source name), `credit` (≤200, the imagery
credit in Data attribution, shown as plain text and updated when a refreshed
manifest changes it), `units` (≤40), `coverage` (≤48, the coverage badge and
info line), `info` (≤600, the info tooltip), `legend` (2–16 `{ label, color }`
stops; label a plain decimal number or text, at most 16 characters either way,
a number reading back exactly as the legend shows it: within ±2^53−1, with
no leading zeros and no digits lost to rounding; color `#rrggbb`) and `extent`
(`{ west, south, east, north }` degrees, non-empty; west greater than east
crosses the antimeridian; used for coverage navigation and the
outside-coverage status). `units` and `legend` describe one scale and
apply only together: if either is absent or invalid, both keep the built-in
values, and the radar info heading names the units in use. Text must be
single-line, without control characters (U+0000–U+001F, U+007F–U+009F), line
or paragraph separators, or invisible and format characters: soft hyphen
(U+00AD), combining grapheme joiner (U+034F), Arabic letter mark (U+061C),
Mongolian vowel separator (U+180E), zero-width and direction marks
(U+200B–U+200F), bidi embedding and override (U+202A–U+202E), word joiner,
invisible operators and bidi isolates (U+2060–U+2069), variation selectors
(U+FE00–U+FE0F), byte-order mark (U+FEFF) and tag characters
(U+E0000–U+E007F). Each other field is validated on its own; an absent or
invalid field keeps the built-in value, so the bundled nowCOAST manifests,
which carry no `display`, show the built-in values. Accepted source
and units text is source data and is shown untranslated. The static Data
attribution entries are the application's `credits` list.

Cyclones combine fixed NHC/CPHC status and summary GIS endpoints through a bounded
same-origin provider. The status endpoint lacks browser CORS; each installation
fetches keyless public sources at runtime, with no centralized ingestion service.
The five-minute snapshot covers Atlantic and eastern/central North Pacific only.
Classification labels follow NHC status codes: `PC` is a potential tropical
cyclone, `PTC` a post-tropical cyclone, and `STS`/`STD` a subtropical
storm/depression. Unknown codes remain visible unchanged.
Current positions, advisory issue time and position time stay distinct. NHC may
release an advisory before its nominal time (routinely up to about 30 minutes,
rarely about an hour), so advisory issue and position times up to and including
90 minutes ahead of the server clock are accepted; 90 minutes is this app's
tolerance, not an NHC limit. Later, non-canonical, or more than 12-hour-old
times reject the status snapshot. Tracks,
forecast lead-hour points and cones render only when all source parts match the
status advisory; a newer status shows its position with geometry pending rather
than relabeling older geometry. The cone represents forecast center uncertainty,
not storm size or the full hazard area. Successful empty and unavailable states
are distinct. One owned native Cesium data source preserves polygon holes and
geographic seams and releases on disable; forecast animation is not implied.
NHC movement speed is converted from miles per hour to rounded knots by the
proxy; advisory wind intensity is already in knots and is passed through.
Cyclone markers, labels, tracks and cones are hidden beyond the horizon on every map source.
Explicitly selecting a storm publishes one shared `weather-cyclones` record:
advisory provenance, source position, the English classification name and,
while the proxy serves its cache, the cache fetch time. The automatic row
selection does not claim shared context; refreshes do not re-announce it.
Clear or disable reports `deliberate`; a storm leaving the feed reports
`evicted`, with no fallback.
Consult the linked official advisory for safety decisions.

### Wind forecast models

Wind supports selectable GFS/IFS models with persisted model choice. Each fetch
chooses the available cycle and forecast step nearest the current time; rows
show both issue and valid UTC timestamps. Grid identities include model, cycle,
forecast step and any requested scalar field. The six model/field cache slots
each retain the last two issued grids for manifest/grid rollover, coalesce
concurrent requests, retain last-good data on failures and retry no faster than
once per minute. Model changes clear the old field immediately, cancel old
acquisition and ignore superseded results. Last-good data is marked stale; the
wind row shows it, and `get_wind` returns `stale` and adds "(forecast may be
stale)" to its summary. GRIB decoding, validation and resampling run on one
worker thread per wind proxy, which stops with the dev or preview server that
mounts it. Each model keeps the sampled U/V of its last forecast file, so an
overlay change or a refresh within the same file (IFS steps are 3 h apart)
fetches only the inventory and the color field. An optional field's 12 s
deadline bounds its download only. Its decode is bounded by the worker's 30 s
job deadline, and the wait for it ends 2 s before the 40 s refresh deadline, so
ready wind is still served without the field.

### Local Weather review candidate

Weather combines the GFS/ECMWF surface forecast with three observation layers:
NOAA Rain radar (CONUS), Satellite clouds (regional GOES or slower global infrared),
and lightning density. One transient observed
clock moves all enabled observation rows with the world clock; the world
timeline is the only time control. Each product's advertised times span time on
that timeline but are not marks on it: the timeline marks only events (earthquakes
of magnitude 6 and up while that layer is on), so its arrow keys
step to those, or along the track where there are none. A mark may carry a
label (an earthquake's magnitude and place). Marks merge on their
whole label; one longer than 60 characters (graphemes, so an emoji is never
split) then shows cut, ending in `…`, and a label is never wider than the
track. A zoom or
a pan clears a hovered label. The pointer within
6 px of a tick shows its label over the track, and a tap there goes to the
mark's time exactly; a tap elsewhere goes to the time under it and a drag
scrubs. With the handle on a mark, its label follows the time in the handle's
`aria-valuetext` and shows over the track while the handle has focus. The
coverage contract is in [APPLICATION.md](./APPLICATION.md). Each product selects its
nearest frame at or before the world time, never a future frame or an
interpolation.
The maximum gap is 30 minutes for radar, regional infrared and lightning, and
3 hours for hourly global infrared, but never less than one and a half of the
feed's median frame spacing over its latest frames, so a regional feed whose
frames come an hour apart holds each for 90 minutes; the latest frame reads late
after the same floor (20 minutes for radar and regional infrared, 45 for
lightning, 4 hours for global infrared). A missing eligible frame hides that product
and reports the gap; rows show actual displayed UTC time with synced/nearest labels.
Manifest rollover preserves the requested history time, even when frames expire.

Live follows each product's own newest frame, so its timestamps can differ.
With Satellite clouds enabled, the track ends at the newest covered observation
instead of extending through source latency to wall time. Live pins the seeker
to that endpoint; playing or scrubbing to it returns to Live automatically.
There is no separate Live button. The NOAA proxy exposes at most 13 advertised
frames within 24 hours; actual source retention may be shorter. The alternative
EUMETSAT source provides 25 advertised observations over 72 hours at three-hour
spacing, holding each image between observations without interpolation.
The timeline's Play starts or resumes the world clock at two hours per
real second (rate 7200), or six hours per second (rate 21600) while EUMETSAT
Satellite clouds is enabled. Switching sources during continuous playback updates
the rate immediately; disabling Satellite clouds restores the normal rate.
There is no speed dropdown. Playback stops at each
product's next frame until that frame loads (for at most eight seconds), so
every frame shows. Hidden documents, reduced motion and unavailable imagery
hosts suspend products. Seeking to a historical time preserves whether playback
is running or paused; seeking to the endpoint still returns to Live. Re-enabling or
restoring a host joins the retained history target. The wind row explicitly says
“Forecast · does not follow history” while the observed clock is in history mode,
unless a host follows the world clock for `wind` (`weatherClock.follows('wind')`):
its source then follows the timeline and the row says nothing of it. In history
mode, frame ages and the “Source observations delayed” status are measured from
the timeline time rather than the wall clock, and the timeline readout shows the
time alone; live, they count from now.
The Weather panel's frame time shows the newest frame and its age while live
(each product's newest, suspended products included), and the timeline time
alone at a past time.
The catalog exposes `weatherClock` and destroys it with its lifetime signal. It
has no time controls of its own: `weatherClock.world` is the world clock it
follows, where time moves. The World Timeline's Play button restarts from the
beginning at the track's end, including Live when the track ends at now;
otherwise it plays from the current cursor. A weather layer also exposes `play`, `latest`
and `step` parameters; `step` goes to the previous or next weather frame. The layer's `play` starts from the beginning of the
covered time when invoked at Live or at the end. It runs at the world clock's
rate and does nothing when every product the layer shows is suspended or when
there is no covered time. The clock retains its rate while paused and live.
A host may still set the world-clock rate through its API; the next timeline
Play resets it to two hours per second, or six for enabled EUMETSAT clouds.
A weather layer built without a
shared clock builds one of its own on the page's world clock when first
enabled (`createWeatherClock({ shared: false })`) and keeps it for its
lifetime; destroying it leaves the world's time where it is, and enabling it
after that does nothing, and only the last
shared weather clock destroyed sends the world live. Neither has a frame replay
of its own.

Source, opacity and coverage navigation live in the WEATHER panel's cards, not
in the rows; the panel shows the frame time and has no time controls. The
viewer clock is untouched. Observation layers are off by default;
share/persist includes appearance and product; a share link made away from Live
also carries the world time and opens there, paused. Rendering retains the
previous frame when an incoming frame fails; no eligible historical frame
instead hides imagery.

No local rain arrival prediction is claimed. NOAA source limits are documented
in DATA_SOURCES.

## Analyst records

Voice and HUD snapshots use the shared feedState classifier. Analyst follow-ups retain their original data provenance; current-view results append provenance alongside the legacy fields. HUD context and deterministic telemetry include non-nominal feed state.

Analyst records come on demand from each layer's `getAnalystRecords`: earthquakes, FIRMS (VIIRS and MODIS, with a `sensor` field), fire perimeters, cyclones, transit, mapped installations, datacenters and dams. `analyst_query` counts the whole loaded set (up to 250,000 records per layer; past that `coverage.records` reports `returned`, `total` and `truncated: true` and the result carries `complete: false`). Ranking keeps a top-k and scans in 20,000-row slices that yield to the page and stop when superseded. It refuses unknown fields, operators, units without a supported conversion, wrong-typed values, invalid centres, unknown scope kinds and sort fields with `code` and `allowed`, refuses a follow-up with no previous answer (`NO_RESULT_CONTEXT`) or naming other layers than that answer (`FOLLOW_UP_MISMATCH`), and tells `LAYER_OFF`, `NOT_READY` and `FEED_UNAVAILABLE` apart from a real zero; when only some layers can answer the result is `partial` with `unanswered` ids. A superseded query never replaces follow-up memory, while sibling analyst calls from one assistant response do not cancel one another. Items carry `lat`/`lon`; the feed window (earthquakes and FIRMS: last 24 h, or for FIRMS the 24 hours to a snapshot's `at`), the precise scope and any caveat sit in `display`, which is on-screen detail rather than something the model recites. "In view" is a radius around the view centre, not the visible footprint.

An explicit new scope replaces the previous scope. Provider
instructions require an analyst query for requested lists and use the requested
radius rather than substituting a fixed window. Analyst speech carries
stale/degraded feed status and does not speak an authoritative unavailable count.
The NOTES disclosure deduplicates coverage/source caveats and retains
their full text in at most six rows, grouping analyst overflow in the final row;
ordinary tool cards keep their own limits.

Analyst follow-up memory belongs to its voice runner and ends with the voice
session: stopping voice invalidates writes still in flight and forgets the last
answer, the pointer and the numbered list; removing voice disposes the runner.

Analyst result memory is committed only while the call is still current.
Cancelled or superseded queries cannot return success or replace follow-up
memory. Follow-ups retain the original displayed scope and loaded-data note
unless the follow-up supplies a new scope. Partial/unanswered coverage remains attached
when a remembered result is narrowed.

## Terrain tile retries

Keyless terrain tiles retry when Re:Earth throttles them. The browser fetches
`terrain.reearth.land/cesium-mesh/ellipsoid/{z}/{x}/{y}.terrain` directly; no
proxy in this repository sees those requests (`/api/terrain/heights` is the
separate point-height endpoint), and the upstream edge answers zoom-out bursts
with HTTP 429 under load. `src/render/cesium/mapTerrain.js` hands Cesium a `Resource`
whose retry policy (`src/maps/terrainRetry.js`) every derived tile fetch
inherits: 429, 502, 503 and 504 replies retry up to three times, 750 ms
doubling to a 15 s cap, with every retry waiting behind one shared cooldown
plus up to 1.5 s of jitter, and `Retry-After` extending the cooldown when the
upstream exposes it. One console warning is logged per cooldown window. Other
failures keep Cesium's handling and the flat `EllipsoidTerrainProvider`
fallback; while that flat terrain is on a shown globe the map controller
retries Re:Earth in the background (30 s, doubling to a 10-minute cap, each
attempt abandoned after 60 s) and installs the real terrain without waiting
for a map switch or an imagery retry. Behind a 3D tileset it neither retries
nor installs; the next globe activation does.
`scripts/qa-terrain-429.mjs` reproduces the burst against a keyless
dev server, counts real throttles with their headers as evidence, synthesises
throttles with `--inject N` when the upstream is not throttling, and fails if
a throttled tile never loads.

## Director documents and imports

Director imports open a non-mutating preview before Apply. EDIT DETAILS
authors validated anchor, camera, pack and interaction drafts; SHARE SCENE exports
a selected scene or a bounded bundle of explicitly chosen pack files. Bundled
bytes remain in memory until replacement/teardown and require reimport after a
page reload. Stop releases rendering while retaining replay bytes. Cancellation
and stale drafts cannot replace newer project state. See [authoring and sharing](DIRECTOR-SHARING.md).

Director version-6 documents add bounded, scene-local feature actions. Settled
LOAD/seek exposes keyboard-accessible text/source cards, anchor focus, explicit
shot transitions and admitted layer state changes. Pointer claims take priority;
Stop/replacement/teardown cancel pending actions and release handlers and UI.
Same-shot seeks rebuild selected packs and restore declared layer baselines.
See [scene actions](DIRECTOR-INTERACTIONS.md).

Director version-5 documents add scene-local data-pack manifests and per-shot
selection. Registered sources acquire bounded, cancellable assets separately from
GeoJSON, PNG and manually played media presentation. Storage paths, attribution
and geographic placement remain distinct; Stop/replacement releases resources.
Import acquires nothing. See [data packs](DIRECTOR-DATA-PACKS.md).

The asset directory source rejects with the caller's abort reason if
cancellation arrives during any read, including the final one, or while the
reader is being released.

Director version-4 documents add named geographic anchors and optional explicit
camera moves with easing, duration and holds. Playback and seek share one
coordinate sampler; navigation/manual input revokes authored motion and pending
holds. Anchor heights and explicit endpoints require the WGS84 ellipsoid
reference. Legacy projects keep their ordinary flights, content and edits.
Seeking between ordinary camera poses uses the shortest longitude arc across the
dateline while preserving both authored endpoint longitudes, and turns heading
and roll the short way for any authored angles.
A seek to a shot's start, as a shot action makes, selects that shot rather than
the end of the previous one.
Same-shot seeking restores declared layer visibility after a manual toggle,
including one still in flight, by reconciling only the changed layers through
the cancellable layer admission path. Refused restoration reports a failed
seek and keeps the last settled position. Undeclared operator layers remain
untouched, and the shot is not rebuilt.
See [camera directions](DIRECTOR-CAMERA.md).

An opt-in offline [Blender camera bridge](BLENDER-CAMERAS.md) exports a saved
Director scene as a camera-only USD stage (`.usda`) with Director seek
interpolation and runtime shot timing; format, units and limits are in that guide.

Director's ordered shot runner is exported independently of rendering, UI,
storage and scene content. The scene controller supplies an adapter for
visual/layer state, camera travel, media holds and release.
Pure authored-time/seek calculations and a playback clock own timing,
hold deadlines and subscriptions. Stop immediately clears timers and settles
holds; stale tick callbacks cannot publish into a replacement. Registered pack
rules own presentation overrides and Nepal map fallback without changing saved
shots or content. Scene-document validation and legacy migration have separate
owners. Invalid imports preserve the current project; unreadable saved projects
are protected from fallback writes. Version 7 rejects removed Stories metadata and retired visual fields explicitly.
Supported earlier project files, including version 6 drafts, retain zero pitch,
low camera heights and detection edits. See [the document contract](SCENE-DOCUMENT.md);
see [Director](DIRECTOR.md) for camera, pack, action and sharing support.

Animated scene cards sample their optional scale, opacity and leader callbacks once per projected frame. A failed callback suppresses that frame and can recover on the next one; ordinary layers keep the shared projection path without animation evaluation.

## Nepal Flood Incident scene

Nepal Flood Incident is available in Authoring, with a 25-shot sequence, geographic labels, an event panel, scene scrubbing and shot playback. Comparison shots use Esri beneath Vantor imagery. Other Nepal shots use Google 3D when its tileset is available and fall back to Esri otherwise; without an ion token, the map stack uses Re:Earth terrain. Saved shots retain their authored camera and map preferences across keyed and keyless runtimes. The bundled pack contains historical 2021 and post-event 2026 imagery, not an isolated before/after measurement; the animated flood path is schematic, not a hazard model. Witness media opens or embeds original sources without bundled clips. See `public/events/bhote-koshi-2026/README.md` for provenance and non-commercial data terms.

Nepal Flood Incident is accessed through Authoring. Its flood and locator components remain registered for scene playback but are hidden from the Data Layers menu. Closing the event stops the active scene, including pending loads and media. The default catalog does not install a separate reconstruction scene.

Nepal media preloads survive repeated camera-flight updates, but Stop, event disable and replacement remove abandoned frames and revoke pending Facebook sessions. Fallback evidence-card clicks respect the shared drawing-tool pointer lease.

In the Pinokio browser shell, Nepal provider embeds and hidden preloads are
disabled before creating frames or loading provider SDKs, because the shell can
redirect iframe navigation to an external browser. Source-linked cards
stay available, and Open Original is an explicit action. Optional approved
local clips use the fallback; the public pack bundles no witness
clips. Chrome and Safari retain embeds even when visiting a Pinokio-launched
server. This compatibility fallback does not repair Pinokio's navigation handler.

Nepal flood lines classify the active terrain or photoreal surface, and the surge marker follows that surface. Route coordinates stay geographic; dynamic lines do not rely on unsupported depth-failure materials. Later media-only shots keep their completed source-path history throughout arrival and card reveal.

Scene Stop, replacement, seek, and teardown revoke the Upper Valley locator's delayed camera approach and orbit while preserving its visible callout. A revoked timer or camera callback cannot start another flight or interfere with a newer shot.

Nepal scene ownership follows the parameters prepared by the public layer manager before activation, without depending on enable-time origin metadata. Enabling a scene beat preserves its selected map and camera; passive restoration does not schedule standalone playback.

The Nepal overview route and lake-shot trail share the river-centerline starting point nearest Debris-Dammed Lake. No earlier upstream section is included; evidence pins remain separate from the schematic river geometry.

The event panel omits the WITNESS shortcut. Shot media, source attribution, Open Original links and corridor navigation remain available.

The Mailung Bazzar, Dandaguan YouTube embed follows the provider's playback clock through 0:07, then the scene advances after its 0.65-second media exit. The controller reconciles provider state and source time when the API attaches and while waiting for playback, including missed PLAYING notifications and an already-ended clip. Startup is bounded to five seconds, and stalled playback has a bounded timeout; unavailable or blocked media cannot strand the scene. When the host deliberately suppresses provider playback and there is no approved local clip, the source card instead uses the authored 7.65-second dwell before the next shot. The authored estimate overrides saved holds at runtime without rewriting them. Autoplay requires transient Director ownership from Play Scene or Play Shot; LOAD, restoration and seek remain passive. Stop, replacement and teardown revoke that ownership and pending playback callbacks.

Persistent media-led Nepal shots preserve their completed upstream flood path during camera travel. The next reach still reveals after arrival; direct loads reconstruct the prefix and backward replay trims downstream history.

## Source and layer exports

Transit snapshot and selected-history reads use an explicit source interface. The standalone source uses the server's transit routes; rendering, playback and selection have their own owners. A portable request service owns registered-feed admission, bounded decoding, cache/revalidation, backoff and history; development and preview use the same thin adapter. Compatibility exports and source attribution remain.

Reference feed construction is exported through `sources/reference`; the cable source also has a dedicated `layers/submarine-cables/source` entry. Standalone catalog compatibility remains available.

Source factories have dedicated `layers/<family>/source` exports. Earthquake record normalization do not pull rendering into source consumers. Catalog construction and voice feed reads use their focused owners; compatibility entries remain available. Settings filesystem hardening lives under `server/standalone/`. Import-direction checks complement export ownership checks.

Portable source exports provide Radio Browser station normalization and regional records independently of HTTP middleware. Radio normalization accepts an explicit URL policy; the standalone directory keeps its HTTPS rules. Tile coordinate validation accepts explicit zoom bounds, with traffic's defaults when none are given.

The `sources/firms-csv` package export exposes FIRMS CSV parsing and
UTC acquisition-window helpers without Node middleware or rendering dependencies.

## Layer lifecycle transactions

Layer lifecycle transactions are owned by `data/lifecycle`, which has no panel,
render-governor or detection imports. Application composition mounts a separate
layer presentation owner that reacts to status, accepted visibility/parameter
changes and non-throwing updates. Rejected partial updates still invalidate the
rendered detection set.

## Polled refresh pausing

Polled layer refreshes and the HUD's camera readout pause while the page is
hidden. An app embedded inline in a panel keeps both running, because the
panel's host can report the page as hidden while it is on screen. This is the
same rule the render loop follows (`keepPanelRendering` in
`render/cesium/panelRendering.js`, which the Cesium plugin hands the
application and the application scene hands the embed views).

## Traffic

Traffic owns its rendered-surface observer only while enabled, removes it on disable/destroy, and rebuilds no cached heights on frames where the surface identity is unchanged. Its dots and heat-lines are two renderer draw sets, it animates on the frame port's preRender, and it follows the camera through the camera port at its own 5% threshold rather than the shared `percentageChanged` ledger. The surface identity is the globe port's `surfaceVersion()` and tile readiness its `isSettled('surface')`, so the layer does not reach Cesium. Heat-lines are always asked for draped: where the Cesium renderer cannot drape (no depth textures) its draw port draws them (and every other draped line) over the surface, in their colour where the surface hides them and hidden past the horizon, recolouring a line in place when only its colour changes, rather than the layer dropping them.

Traffic exposes a factory through `./layers/traffic`. It separates road
requests, ingestion, animation, flow matching, styling, viewport lifecycle and
development timing. Each source owns its decoded flow cache; cancelled bodies
cannot refill it.

Traffic supports optional live TomTom flow through the server-side,
budget-governed `/api/tomtom` proxy; keyless installs run the white-dot
simulation.

The Street Traffic sync chip shows one percentage: the settled confirmation
flash carries the layer's coverage figure and no progress number.
`reduceTrafficSyncFeedback` returns an empty `progressText` once the sync lands
and `#traffic-sync-progress:empty` collapses the slot; the renderer writes the
empty value rather than guarding on truthiness, since otherwise the busy `...`
strands beside the settled label.

## Earthquakes

Earthquake rendering is exposed through `./layers/earthquakes`. The layer owns
its renderer draw set and request lifecycle and does not reach Cesium; the
application supplies the overlay host and snapshot source. A caller handing
it a Cesium viewer, with no renderer bound, loads the
`./render/cesium/unbound` export once first. `depthColor` returns a renderer
colour `[r, g, b, a]` and `depthAccent` its CSS. The standalone adapter uses the USGS daily feed,
M2.5+ filtering, static discs, magnitude labels and analyst records. Disabling or
destroying the layer cancels pending work and ignores late results. While on,
the layer registers its quakes of magnitude 6 and up
(`EARTHQUAKE_MARK_MAGNITUDE`) with the world clock as timeline marks, spanning
only their own times, and none while off; the map still draws every M2.5+
quake. Each mark is labelled with the magnitude as the map shows it and the
feed's place, cut to 40 characters (`earthquakeMarkLabel` in
`src/layers/earthquakes/model.js`: `M6.4 · 113 km SSE of Lata, Solomon
Islands`, or `M6.4` with no place).

Earthquake refreshes validate the complete feed and construct replacement
entities before clearing the previous snapshot. Malformed rows and duplicate
rendered IDs retain the last good entities, overlays, count and timestamp and
report a malformed response; unknown magnitude is excluded from M2.5+
rendering. Non-object or array-valued properties reject the response instead of
being treated as an unknown magnitude.

Clicking a quake's disc selects it; clicking its magnitude label (what a far
view can hit) also flies the camera there through the world-focus request
(`earthquake` framing in `src/worldFocus.js`). The selected quake shows a card
(`describeEarthquake`): magnitude and USGS class (`M5.5 · Moderate`), a
six-step class meter with the depth band, place (cut to 48 characters; the
card's accessible name carries all of it), UTC time and source; with a USGS
event id the card opens that event's page, and without one a click or its
keyboard action flies to the quake. The selection is also the
shared context selection, so "what's selected" answers with it. Its disc is
painted with a gradient fading to the outer circle and wavy contour lines
(shaped by the quake's id, never crossing) under the labels, drawn at the
ground height the disc is draped on (read again, at most twice a second, while
they paint, as the ground loads under a label's fly-to). A label's
fly-to frames the whole disc, scaling its range from the disc's radius above
the M6 framing. The package takes clicks, picking, context, focus, the ground
height, the opener, the painter and the translator by injection
(`src/app/layers/earthquakes.js`); without input and picking it draws and takes
no clicks, and its labels stay non-interactive.
A press that travels past the tracking click limit is a drag, not a pick: the
quake handler ignores it, and opening the source or clearing the selection
also needs a short press (`src/data/trackingClickGesture.js`).
Quake discs are deliberately not registered in the pick-ownership registry,
like drone airspace and fire perimeters: sibling layers read a disc as empty
space, so their near-miss taps and deselection work over a quake as over empty
space, and a disc yields to another layer's registered pick (a transit vehicle) under it.

## Clicks on cards and labels

The card or label painted on top takes the click. The world-overlay host hands
its hit test to the pick registry (`setClickCardHitTest`), and every click
handler reads the topmost interactive card or label at the click through
`clickCard(click)`, once per click, so all of them agree in any listener order
(`src/data/pickRegistry.js`). A layer whose own card or label is on top acts
on it, whatever is drawn under it: a fire, an installation, a transit marker, a
trail, a route. A layer under another layer's card or label
(`isUnderOtherCard`) does nothing: it neither acts on its item there nor
treats the click as empty space, so a selection stays selected. Context (`src/ui/entityContextBridge.js`) names
nothing under a card. A layer can claim a target it paints outside the overlay's
entries (`registerClickClaim`) where no card or label is on top.
With no card or claim on top, the ordinary scene pick rules apply.
World-overlay hit rectangles are what is painted on screen until the next
paint: an overlay change (a click subscriber publishing its selection card)
does not clear them mid-click, and a paint that draws nothing clears them
(`src/overlays/worldOverlay.js`). A click on the map under another layer's
card opens no Street Level ground image. The Bhote Koshi trigger-record
callout (`src/data/bhoteKoshiLocator.js`) opens its source on a click, as its
keyboard action does, and ignores a drag; its evidence cards act only when
they are the card on top.

## Rendered-mesh floor readings

On the photoreal stack the shared floor (`cachedGroundFloor`) answers from
rendered-mesh readings per coarse cell (0.001°, about 110 × 80 m), sampled by
`src/services/meshFloorSampler.js` and gated against the DEM by
`reportValidatedMeshFloorCell` in `src/services/groundFloor.js`. The probe goes
where the caller's point is (a vehicle or contact), not to the cell's centre;
the sampler reads a cell at up to eight spots about 12–17 m or more apart, and
each reading that passes the gate is kept at its point (a cell keeps at most sixteen). A read answers from the cell's
reading nearest the asked point, so a viaduct and the street beside it in one
cell keep their own heights; two readings within about 5 m of each other keep
the lower. A spot refused only because the cell's DEM prior was cold is tried
again later. A call takes at most 40 probes, the first at once and the rest
one a frame (all at once without `requestAnimationFrame`), and a caller's next
call (known by its `sets`) takes the place of what its last one left. A caller
hears of its probes through `onMissed` (a point that kept no reading: no tiles
loaded there, or refused by the gate) and `onRefused` (a reading the gate
refused against a known DEM prior, never one refused while the prior was cold),
each called as its probe is taken, on the call or a later frame. Transit offers the sampler the latest point of each vehicle's path
in a cell (its newest fix in its own cell). A single probe at the
cell's centre would lift everything in the cell when that centre is on a roof
and sink it when the centre is in a river. Residual: the probe is vertical, so
a vehicle directly under a deck or a roof overhang reads the structure above
it, and a vehicle between readings takes the nearest one, so its floor steps
where the nearest reading changes.

The sampler reaches the renderer only through its ports: the camera's
`pose()` for the probe height gate, the globe's `isGlobeVisible()` (the
sampler runs only with the globe hidden) and `isSettled('surface')` for
tile readiness, and the query port's heights, seeing through the caller's
draw sets by id.

## State and action outcomes

Share preferences, place lookups and Scene playback expose immutable snapshots
and disposable subscriptions. Share settings drive URL updates; lookup outcomes
drive Location labels and busy/error feedback. Superseded or disposed lookups
cannot publish accepted destinations. Each completion carries its own request
identity so an older completion cannot clear the current search indicator.

Scene controls consume playback state and editing outcomes from the director.
Progress updates carry a small playback snapshot and preserve shot-row identity;
editing outcomes include a copy of the affected scene or shot. Subscriptions
start with current state, isolate listener failures and stop on disposal.
`gods-eye-view/scenes` exports the same director used by the standalone app.

## Authoring panel

Shot selection updates the highlight without replacing the row, preserving
native double-click rename. A click anywhere on a shot row (its number, title or
summary line), or Enter or Space on its title, goes to the shot: it is selected
and loaded (`SceneDirector.loadShot`: its look, layers and camera), so the row
has no separate LOAD button. Each row's up and down arrows swap the shot with
its neighbour (`SceneDirector.moveShot`, saved with the project and published as
`shot-moved`); they are disabled at the ends and while the scene plays, and,
like DEL, never load the shot. Shot rows keep their title and summary rather
than capturing an image.
Double-click a shot name to edit it inline: Enter or moving focus saves a
nonempty name, Escape cancels, and saved names persist with the scene project.

The panel is titled Authoring and is laid out in four labelled steps: SCENE
(picker on its own row listing every scene in the project, NEW SCENE, DELETE),
SHOTS (+ CAPTURE SHOT, UPDATE SHOT, the numbered shot list and a go-to/rename
hint), PREVIEW (PLAY, STOP, NEXT) and SAVE & SHARE (EXPORT, IMPORT, RUN LOG,
then the EDIT DETAILS / SHARE SCENE row). On load the
project's first scene and its first shot are selected, and deleting the
selected scene selects the first scene again.
With no scene at all (an imported empty project), CAPTURE SHOT asks for a name
as NEW SCENE does, creates the scene and captures into it; the director's
`captureShot()` names it "Scene N" itself. An IMPORT keeps the scene being
edited when the file still has it, else selects the file's first scene that is
not a built-in one, else its first scene. Playback moves the selection to the
shot it plays.
Every button in the step rows has a tooltip, and the status line is a polite
live region. Outside playback a button that would do nothing is disabled:
DELETE without a scene, UPDATE SHOT without a selected shot, PLAY and NEXT without a scene or when no scene in the project has a shot
(both continue into the following scenes), EDIT DETAILS without a selected shot
and SHARE SCENE without a scene. EXPORT stays available, since it writes the
whole project. During playback the authoring and file actions stay disabled
and STOP is enabled; RUN LOG follows the last run, and EDIT DETAILS /
SHARE SCENE keep their own checks. PLAY uses the `scene|PLAY` catalog entry,
apart from the radio's PLAY.

Director clock listeners, interaction observers and scene release failures
leave the director consistent, and a phase error is kept when cleanup also
fails.

## Radio controls

The stations, their clusters and the selected marker draw through the
renderer's draw port, and the layer does not reach Cesium. Stations drawn
too close together on screen stand behind one cluster dot, grouped as the
default renderer's entity clustering groups them (`geo/screenCluster.js`,
42 px, three or more), reclustered as the camera moves and when the filter
changes. A caller handing the layer a Cesium viewer, with no
renderer bound, loads the `./render/cesium/unbound` export once first.

Radio starts collapsed while off and lives only in its
section inside Context; the detailed panel's normal accordion control
owns its disclosure and its Enable/Disable action owns power.

## Location controls

Search arrivals (Omnibar and voice) end above the rendered surface.
Search resolves the application's ground-floor elevation (bounded wait, same
ellipsoidal datum) before framing and warms the cell; without it, a precise
place with no detailed outline frames its 250 m landmark shot from a sea-level
target and can land underground. After landing, `src/cameraGroundGuard.js`
samples the rendered surface under the target and the camera once tiles stream
in and lifts the eye to 120 m clearance, holding heading and pitch. Navigation ownership changes (Director, tracking, keyboard/UI controls), any other caller moving the camera or starting a flight before a retry, layer/app teardown, and pointer/wheel gestures cancel the check and remove its listeners; the guard compares the pose it started on rather than wrapping camera methods. `scripts/qa-context-arrivals.mjs` types Camp Mabry
and a Denver coordinate and requires at least 60 m clearance.

## Layer panel

A refresh (a layer's status or row controls, such as every step of a scene
whose time advances) skips a row list whose panel is not displayed (collapsed
or hidden) and repaints it once, with its current rows, when it is displayed
again; the Weather and News rail readouts do the same for their bodies, while
the panels still appear, count and open. Whatever shows a panel
repaints what it owes at once, through `src/ui/rail/panelContent.js`, before
anything measures the panel or reads its rows: the panel chrome opening a panel
(a click, voice or any other caller), a phone sheet (every panel of its rail,
expanded ones included), and leaving scene playback
(every panel that is not collapsed). Each repaints only the owed lists inside
the panel it shows. Each panel layout pass first repaints the owed lists that
have a layout box and presents nothing when none is owed; content still not
displayed stays owed. Each list is owed on its own. Content repainted this way
counts as displayed until the ResizeObserver's next report, so a refresh in
between paints it instead of owing it again. A ResizeObserver
catches every other way a panel is
displayed, before the browser draws it. A list whose presented rows equal the
ones it shows is not rendered again.

One interface joins a layer to the panel. A layer describes its row and
readout as data, `getRowControls()` (a read with no side effects, carrying the
readout summary, the news feed and list items) beside `getStats()`. At `init`
the manager hands it `panel.invalidate()` (`init(viewer, { signal, panel })`,
in `src/data/lifecycle.js`): no arguments, no result, it marks the layer
dirty and asks for one frame, and never paints. A layer whose row or readout
depends on the scene time declares `panelFollowsTime: true` (wind and the
weather products) and does not follow the timeline itself: the panel follows
it once and reads those layers again when it moves. One scheduler in
`LayerPanel` (`invalidate`, `paintPending`) paints, once per frame, the row
lists, the Weather and News readouts and the Recent Imagery readout, only the
displayed ones and only what changed; invalidations while a surface or the
page is hidden leave exactly one catch-up paint for when it is shown. The
readouts are plain views with no subscriptions of their own; the Recent
Imagery readout takes what changed from `takePanelChanges()`. The manager
refuses a layer that defines `setRowControlsListener`,
`scripts/check-import-directions.mjs` stops `src/layers/**` and
`src/library/**` from importing the panel UI, its stores or Vue (existing
imports are on an allow list that only shrinks), and
`src/data/layerPanelContract.test.mjs` holds the interface for every
registered layer.

The clear control presents busy state while its existing action owns the transaction.
The Wildlife group follows Events and precedes Weather; Wildlife Sightings
provides its confirmed toggle, taxa presets and fixed-order, nonempty legend.

## Sky background

`src/render/cesium/starrySky.js` fills Cesium's `Scene#skyBox` slot with
9,096 Yale Bright Star Catalogue stars. They rotate from ICRF/J2000 into
the Earth-fixed frame at the scene clock, with a TEME fallback while
Cesium's IAU 2006 tables load. Bundled assets and their provenance are
documented in `src/data/local_data/sky/README.md`.

The map is normal and unfiltered, with a visible Minimal HUD and transparent
scope/no mask. Atmosphere and stars stay on; Sun, Moon and Milky Way stay off.
Bloom is off, sharpen is on at 0.8, and rendering has a hard 60 FPS ceiling.
Day & Night surface lighting remains toggleable.

A separate black 1×1 cube map preserves model environment lighting independently
of the visible sky. The adapter was validated against Cesium 1.138.0 and
must be revalidated on upgrades. Isolated black/white environment-map checks
remain useful for retained transit, rail and ferry models.

## Model atmosphere on Apple Metal

Cesium's per-vertex model atmosphere is kept out of the pipeline on devices
whose driver cannot link it. `AtmosphereStageVS` binds shader `out` parameters
directly to varyings, which ANGLE's Metal backend rejects at link time, tearing
down the render loop on iPadOS and iOS. `ModelSceneGraph.configurePipeline`
attaches that stage only when `fog.enabled && fog.renderable`, so the viewer
clears `scene.fog.renderable` and leaves `fog.enabled` — and the fog density
that drives 3D Tiles screen-space-error scaling — intact. Sky atmosphere and the
ground-atmosphere fragment path route through locals and are unaffected.
Affected devices lose distance fog on 3D tiles and on globe basemaps (Esri,
keyless), since the globe fog shader uses the same `renderable` flag.
The probe releases its throwaway WebGL2 context immediately.

Detection is a WebGL2 link probe of the same out-parameter/varying pattern, so a
future driver fix restores the effect with no code change; iOS/iPadOS platform
detection is the backstop for when no probe context can be created. Applied
during viewer construction, before any tile builds a draw command.

## Render failure notice

When the globe stops drawing, the scene chrome says so instead of leaving a
black globe behind working controls. `installRenderFailureNotice()`
(`src/render/cesium/renderFailure.js`) listens for Cesium's `renderError` and the canvas'
`webglcontextlost`, logs the error, and publishes a notice that
`RenderFailure.vue` shows as an alert dialog with focus on its first action.
The app's viewer uses `showRenderLoopErrors: false`, so Cesium's dead-end
"Rendering has stopped" panel does not appear; `applicationViewerOptions()`
keeps it by default for other callers.

- **Retry** restarts the render loop. The notice stays until a frame starts
  and ends without an error: Cesium raises `postRender` after a failed frame
  too.
- **Reload**, after a lost context, reloads the page; the address keeps the
  view.
- **Reset view** opens `appRootUrl()`, without the hash or `/share/<code>`
  path; the query, such as `?lang=`, is kept.

Pitfalls:

- An error thrown outside Scene's error handling (a frame listener, `onTick`,
  a resize) stops the loop without a `renderError`. The notice wraps the
  widget's `render()` and `resize()` and raises it as one, once even with
  `rethrowRenderErrors`.
- A throwing listener leaves its Cesium event mid-raise, with listener changes
  only queued. The wrapper finishes those raises first (`finishRaise()` over
  `frameEvents()`), so a layer turned off or on meanwhile behaves.
- A render error marks the loop stopped while its next frame is still queued.
  The wrapper keeps the loop marked running, so a Retry or a shown tab
  (`src/app/tools.js`) before that frame starts no second loop.
- After a lost context, later render errors are only logged, so the notice
  keeps saying why. The listener neither prevents nor restores the loss.
- When the globe draws again, focus goes back where it was, or to the globe's
  canvas, which the map's keys read as the map; the canvas is focusable only
  until focus leaves or the globe is pressed. Focus the user moved stays put.
- The notice sits above floating panels and other floating surfaces, and
  its buttons are 44 px tall on touch screens.

An inline conversation panel never reloads or navigates its host's page: it
offers Retry after a render error only, and no notice after a lost context,
where the panel runtime's own notice applies (`src/app/globePanelRuntime.js`).
Its timer (`keepPanelRendering()`) draws only while the render loop is on and
logs nothing itself, so each render error is logged once, by the notice. An
error a timer frame throws is caught there: it has already been raised as a
render error.

## Map Source control

The active chip follows the source actually displayed, including fallback.

## Ordinary status badges

Weather coverage and retained source labels use
the `gev-status-badge` CSS surface, drawn by the rail card from
already-translated labels; pill, box and plain appearances describe
shape/density only. Empty coverage remains hidden.

Feature owners retain the status rules, machine-state attributes, translations
and announcement policy. Retained pixels do not imply a healthy feed.
Coverage labels describe geographic scope, not health claims. Live-region
policy belongs to the feature owner; coverage labels do not announce updates.
Interactive layer toggles, progress
indicators and world overlays keep their specialized ownership. Browser acceptance:
`QA_BASE_URL=http://127.0.0.1:4189 node scripts/qa-status-badges.mjs`.

## Ordinary action buttons

Scene panel actions, shot move-up/move-down/DEL actions, the EDIT DETAILS /
SHARE SCENE bar use the shared `gev-action-button` surface in
`ui/styles/action-button.css`, with default/danger variants and
default/compact sizes, drawn by the scene panels view (`LayerPanelsView.vue`,
`SceneShotList.vue`). Feature
controllers retain callbacks, enable/disable rules, confirmation prompts,
persistence and teardown. The smaller shot actions keep their own sizing
and hover treatment. Feature CSS owns panel layout and translated wrapping.

Scene authoring dialogs retain their specialized controls. The `scene-btn` hooks still work for Street Level and the toggles
that use them.
Browser acceptance: `QA_BASE_URL=http://127.0.0.1:4179 node scripts/qa-action-buttons.mjs`;
`qa-scene-controls.mjs` also covers real Scene authoring/playback with native Space capture.

## Segmented selectors

Segmented selectors are the kit's `UiSegmented` (`ui/kit/UiSegmented.vue`) on
the shared `gev-segmented` / `gev-segment` surface. Label
allocation, drawing shape, Street View fit/panorama filters and imagery mode keep
their feature-owned values, actions and persistence: the view renders the
owner's value and sends a choice back through its store. Rendering a restored
value does not emit a change or move focus. Each group names its keyboard
policy: Street View uses `radio` (arrows/Home/End with one tab stop), imagery
mode `arrows` from its controlled selection, and Display `none`, its native
button behavior.
Segments keep their word minimum width: compact inline groups such as FIT/FILL
and ALL/360°/FLAT must not break short labels mid-word. Collapsed Weather follows
the same exclusive-rail hiding rule as the other readouts.
The imagery mode row reserves 26px for the 24px buttons and group borders so
the complete button and inset keyboard-focus outline remain visible.
Browser acceptance: `QA_BASE_URL=http://127.0.0.1:4173 node scripts/qa-segmented-controls.mjs`.

## Adaptive panel rail layout

`ui/layout` supplies the left/right rail layout passes, natural-height
measurement and pure corridor/allocation helpers. The UI facade passes live DOM
nodes, obstacle nodes, HUD presentation, preferred panels and callbacks. It
retains observers, frame scheduling, saved/share preferences.

The left rail keeps its measured collapsed heights and obstacle-safe corridor;
the right rail follows its top baseline and preserves Display's scroll owner.
Automatic collapse is presentation only, prioritizes the latest explicit
panel, and honors keyboard focus on the right. Mobile layout releases
desktop allocation styles. Stable Display allocation avoids unnecessary style
writes.
The right rail skips panels hidden by other CSS (computed `display: none`), but
keeps the collapsed panels its own exclusive presentation hides, so automatic
collapse can still be undone.

Automatic collapse presents a later expanded panel as a collapsed,
accessible launcher when it would receive less than half its intrinsic height;
in a constrained lane, later competing panels collapse to their
launchers even when they would narrowly exceed that threshold. Display itself
remains the single scroll surface when retained controls expand: those
rows do not form a nested scroll surface. Adaptive remeasurement preserves the
user's scroll position across responsive layout changes.

The bottom Visual MAP SOURCE row keeps the `3D` status and source
tiles inside its padded tray; the row wraps from one row to two at 620 px, and
live viewport changes keep the complete tray inside the screen.

## Panel rails

On desktop each mounted side stack has a floating icon rail (`src/ui/panelNavigation.js`,
rendered by the Vue `PanelRailView` and the kit's `UiRail`) in the screen-edge
gutter beside it. The rail lists every panel the side currently offers, in stack
order: Data Layers, Utilities, Street Level, Authoring and Visual on the left;
Weather, News and Recent Imagery (while shown) on the right. Context retains
its panel for contextual details without a right-rail item. Selecting an item
opens its panel through `setPanelCollapsed(id, false, {explicit: true})`;
selecting the open panel's item closes it. The item of the open panel is
pressed (`aria-pressed`), and its tooltip is suppressed while the panel is open.
While no panel on its side is open, the rail shows each item as a labelled pill
(icon and title, `UiRail`'s `collapsible`); opening a panel folds the labels away
to the icon rail. The rail is placed by its screen-side edge, so the pills grow
toward the middle of the screen, over the closed side's empty corridor.

One panel is open per desktop side, with the fixed Minimal HUD. Opening a side panel
by any route (rail, header, keyboard, voice) collapses its peers; restored or
shared state that opens several is normalized by the layout pass, which keeps
the most recently opened panel, then the one holding keyboard focus, then the
first, and marks the others `accordion-collapsed` (presentation only, so share
links still report the saved preference). Collapsed panels are hidden
(`layout-exclusive`) because the rail lists them. The rail lives inside its
stack, so it hides with it while recording. The panel store (`src/ui/stores/panels.js`) mirrors
each side's panels from the DOM; `PanelChrome` is the disclosure owner.

Expanded left-panel headers use a container-owned background treatment
without changing their collapsed launchers; a soft 28% cyan divider
identifies expanded titles on both side rails.

## Phone layout

At 720px and narrower, `src/ui/mobileShell.js` keeps the globe full screen and
shows a bottom tab bar: Layers (Data Layers, with Authoring collapsed below),
Cameras (Street Level), Context (Global Context, plus Weather and
Recent Imagery when shown) and More (Visual, with Detection and Map Source). A tab opens one bottom sheet; the same tab, the backdrop
or Escape closes it, and focus moves into the sheet and back to its tab. A
downward swipe of at least 64px on non-control sheet content also closes it,
when every scroll container under the finger starts at the top. Ordinary
vertical scrolling, horizontal gestures, controls and multitouch stay native;
a cancelled gesture or a sheet/viewport change cannot dismiss another sheet. Panels
are not moved in the DOM: `styles/mobile-shell.css` presents the rails as the
sheet.

Search is the desktop dock, `[mic] [Omnibar] [chat]`, at the bottom directly
above the World Timeline and the tab bar (`styles/omnibar-dock.css` for both,
`styles/mobile-shell.css` for phone sizing). It behaves as on desktop: results
open upward and voice mode shows the waveform in the field. Every tap target
is at least 44×44 px and the field's text is 16px, so focusing it does not
zoom the page. While the on-screen keyboard is up, the shell writes its
height to `--mobile-keyboard-inset` (from `visualViewport`) and the dock rises
above it. An open sheet hides the dock.

The phone logo is 58px wide (about 39px high), aligned with the top controls.
The shared contact picker preserves exact picks. For a coarse primary pointer
that misses onto the map surface, it searches at most eight hits in a 14px square
and accepts the first registered layer hit, stopping at non-map objects. Retained layer markers share this rule; fine pointers stay exact.

Opening the Context tab only presents the Context panel, as on desktop: it
shows the selected retained record or the current view context. It changes no
layer or detection setting.

Sheets borrow panels. Opening one expands its panels without persisting them or
claiming a user choice, and share links keep reporting each borrowed panel's
state from before the sheet; closing puts back what opening changed, while a
panel the user changed inside the sheet stays as they left it. Escape closes the
sheet before a panel's own Escape handling.
Recording closes the sheet and hides the tab bar; scene
playback keeps both so its STOP control in the Authoring panel stays reachable. The
side rails neither hide collapsed siblings nor apply the desktop one-panel
accordion at these widths, and the panel rails are hidden, since the sheet
chooses what shows. The Cesium and Google attribution stays visible above the
dock, and above an open sheet. The page draws under the notch and
system bars (`viewport-fit=cover`) and the shell's chrome uses safe-area insets.
Wider viewports keep the desktop layout, and crossing to them closes any open sheet.

## Surface keyboard lifecycle

Surface Tab cycling excludes controls with a negative tabindex, native disabled
state or inert ancestry; ordinary visible enabled controls retain their order.

`ui/surfaces` owns the capture-phase keyboard listener, Tab cycling and return
focus shared by the first-run launcher and Provider Settings. Each caller
activates it while open and deactivates it on dismissal; destruction releases
keyboard ownership without moving focus. Reopening captures the current opener.
Tab from a control outside the surface moves into it unless the caller passes
`claimOutsideFocus: false`, as the first-run launcher does; focus on the page
body still moves in.
The launcher retains its hit-test/exclusive-surface arbitration and dismissal
preferences. Provider Settings keeps its own visibility and save policy.
Initial focus, transitions and DOM content stay with each screen. This
component does not add modal semantics or make the map inert.

## Panel disclosure lifecycle

Panel collapse buttons, nested Escape handling and dock hover/focus timing
use `ui/panels`. The component receives existing DOM elements and callbacks for
state changes and content focus. Panel layout, saved state, share restoration,
Location draft cleanup and Map Source selection stay with their callers.
Listener and timer cleanup is synchronous when controls are replaced
or disposed, so stale hover or focus work cannot change a later view.

## Place request bounds

With a Google key configured, nearby and text search reject missing, blank,
non-numeric and out-of-range coordinates before the per-IP limiter and upstream
request. Text search also requires a nonblank query. Keyless requests get
the `configured: false` response.

The cost-bearing proxies are throttled per client IP without configuration:
`/api/realtime/token` and `/api/openai/hud-summary` share 30 requests per
minute per IP, `/api/google/nearby-places` and `/api/google/text-search` share
120 — the same caps the Pinokio build sets. `GEV_RATELIMIT_OPENAI_PER_MIN` and `GEV_RATELIMIT_GOOGLE_PER_MIN` override
those; exactly `0` disables the limiter, while a value that cannot be read as a
number falls back to the default rather than to unlimited. Over-limit requests
receive a sanitized `429` with `Retry-After: 5` and never reach the provider.
An IPv6 /64 counts as one client.
Typed chat (`/api/openai/chat`, `/api/gemini/chat`) counts in its own window,
set by `GEV_RATELIMIT_OPENAI_CHAT_PER_MIN` and `GEV_RATELIMIT_GEMINI_CHAT_PER_MIN`.
Left unset, each takes its provider's resolved cap — `GEV_RATELIMIT_OPENAI_PER_MIN`
or `GEV_RATELIMIT_GEMINI_PER_MIN`, both 30 by default — so lowering a provider
throttle lowers chat too; an explicit chat value, including `0`, wins. Its
over-limit reply carries `Retry-After: 60`.
The client key is the socket peer address only — a forwarded-for header is not
trusted, so a proxied deployment shares one bucket per upstream hop.

## Upstream body bounds

FIRMS CSV and TomTom flow tiles read their bodies through the
shared streaming readers in `src/sources/httpBody.js`, so a declared or observed body
over the cap is refused with `RESPONSE_TOO_LARGE` and cancelled rather than
buffered. TomTom flow tiles use `readResponseBytesCapped` alongside
GTFS-Realtime. Each read takes the route's abort signal, so a body still
streaming when the deadline fires is cancelled. Caps are bounds, not budgets, sized well
above measured payloads: FIRMS 64 MiB per satellite source and TomTom tiles
8 MiB. A route deadline (FIRMS 60 s, TomTom 15 s) also bounds its body read,
because aborting a fetch signal also aborts its body; the capped reader takes
the same signal. A rejected or timed-out body is an upstream miss and follows
each route's error and cached-data paths. FIRMS map-key status has its own
handling.

## Remaining local service modules

Overpass query validation, geometry simplification, disk caching and upstream
transport have separate modules; military-installation search reuses that
transport. Regional briefing combines separate place, news and weather sources,
while weather effects uses only the weather source.
GDELT compact dates that do not name a real calendar instant normalize to an
unknown publication time, and the 24-hour regional-news window then drops the
article.

Local voice has separate HUD-summary, debug-log and Realtime-token handlers,
with tool definitions and instructions in dedicated files. The factory accepts
an optional `annotationGuidance` paragraph; it changes neither the default
instructions nor the retained tool definitions. `sourceRoot` resolves debug logs against the
application directory. Standalone key setup accepts the same directory option
for its environment store and keeps boot provenance, loopback/origin guards,
atomic credential writes and development-only registration.

Node-only package entries expose Overpass, military installations, regional
services, local voice and standalone key setup. Importing them starts no network
acquisition. Browser layer lifecycle, rendering and voice execution stay in their
own browser modules.

## Web app install icons

`public/manifest.webmanifest` declares the installable app: standalone display,
`#0a0a0f` background and theme, and 192/512 icons plus a 512 maskable variant.
`index.html` links the manifest, a 180px `apple-touch-icon` and a 32px PNG
favicon; the SVG favicon serves the browser tab. Safari ignores an
SVG apple-touch-icon and substitutes a page screenshot, so the raster is what
makes an installed icon appear at all.

Manifest `start_url`, `scope` and icon paths are relative to the manifest, and
Vite rewrites the `index.html` links under `base`, so a build served from a path
prefix installs and launches inside that prefix.

`node scripts/generate-icons.mjs` renders every raster from `public/logo.svg` and
writes `public/icons/`. Output is committed, so building needs no image
toolchain; re-run the script after changing the logo. Ordinary icons inset the
mark to 78% of the canvas and the maskable variant to 54%, keeping it inside the
circle Android may crop to. `src/tooling/webAppIcons.test.mjs` checks the links,
the manifest fields and that each committed PNG is square at its declared size.
It also builds the install links under `base: '/example/'` and asserts every
emitted link and manifest URL stays inside that base.

## Local build preview

After `npm run build`, `npm run preview` serves the built app with the same data
provider routes as development, including terrain, traffic,
FIRMS, weather, imagery, radio, transit and Overpass. Unmatched `/api` requests return a JSON 404
in both modes instead of the application HTML. Browser routes retain SPA fallback.
Credential editing (`/api/setup/*` and Provider Settings) is development-only;
preview returns JSON 404 for those endpoints. Server credentials come from the
local environment; browser keys are captured at build time. Rebuild after changing
a browser key. Preview is for local build verification, not a production server.

## Radio provider modules

Radio Browser station normalization, restricted outbound transport and directory
caching are separate modules. The pinned transport gives a mirror's 204, 205 or
304 reply an empty body and fails any reply outside 200–599 without throwing
outside its promise, so an unusual mirror status cannot crash the server.
The Node-only package entry exposes the radio provider factory; dev and preview
register the same hooks.

## Terrain, traffic and fire provider modules

Local composition imports separate Node modules for Re:Earth heights,
TomTom flow tiles, NASA FIRMS detections. Each has a Node-only package entry
under `gods-eye-view/server/providers/`. Portable terrain mechanics, traffic tile
math are available under `gods-eye-view/sources/`.
The TomTom `/api/tomtom/*` routes run the shared same-site admission gate before
status, cache or upstream work, refusing cross-site browser requests while
allowing same-origin app requests and non-browser local callers. The browser
layers and their rendering stay in browser modules.
Past the daily tile budget, or while TomTom fails, the proxy answers with its
last copy of a tile (`x-tomtom-cache: STALE-BUDGET` / `STALE-ERROR`) however old
it is, and every tile carries `x-tomtom-fetched-at`, the proxy fetch time
(or the persisted cache file time after restart). The flow source keeps that mark with each decoded tile, so
`get_traffic_flow` returns `stale` and `oldest_tile_at` and says when traffic
may be out of date instead of presenting cached tiles as live. Pending freshness
metadata is released when body reads fail, are cancelled, or exceed their size
limit, as well as when a tile decodes or the source resets.

## Terrain height cache bound

The `/api/terrain/heights` route refuses cross-site browser requests before
rate limiting, cache access or upstream work: a `Sec-Fetch-Site` other than
`same-origin`/`none` (an `<img>` on another page), or a foreign or opaque
`Origin`, gets `403`. The per-client limiter keys on the socket address, which
for such a request is the visitor's own browser, so without the gate any page
could spend the visitor's 90/min quota and leave the app's own lookups on
`429`. Unlike the cost-bearing routes, the terrain gate does not refuse
reverse-proxy forwarding headers: terrain is keyless and needed for rendering,
and a `403` there would send every chunk to the geoid fallback for an instance
served behind the documented reverse proxy. Same-origin app requests,
non-browser local callers and proxied same-origin requests keep working.

The terrain proxy parser rejects finite longitudes outside [-180, 180] and
latitudes outside [-90, 90] for every client before upstream resolution. One
out-of-range point rejects the whole batch; inclusive WGS84 bounds remain valid.
Such a batch, like any malformed coordinate, gets `400` (finite is not the same
as on Earth).

Terrain height requests accept at most 64 points, matching the browser service's
batch size and one bounded upstream chunk. Larger requests return HTTP 413
before disk-cache loading or upstream work.

The client terrain-height resolver's in-memory cache is bounded at 20 000
entries (`DEFAULT_MAX_CACHE_ENTRIES`, overridable per instance through
`createTerrainHeights({ maxCacheEntries })`). Coordinate rounding makes repeated
visits to one place share a key but does not bound how many distinct places a
session visits; without eviction a long session would retain every coordinate
it resolved. Eviction is least-recently-used:
a consumer read, including a warm hit in a batch lookup, promotes its entry, so
the cell being watched is not dropped for having been resolved early. The bound sits far above a city-scale session, so
normal use never evicts and issues no additional proxy requests. A batch's
results are assembled from what that call resolved or found warm, so eviction
during a large batch cannot report one of its points as unresolved. Eviction
leaves Re:Earth and geoid-fallback entry semantics, the fallback cooldown and
the abort-time flush as they are.

- **Terrain-height bounds:** because every distinct 5-decimal point is its own
  cache key, its own line in `.gev-cache/terrain-heights.json`, and its own
  upstream call, the route bounds what a caller can grow: the range check and
  the 64-point cap above; the server's point cache holds at most 50,000
  entries, evicting oldest-first — terrain does not move, so an evicted point
  costs one refetch and never a wrong answer; a cache file above 24 MB is not
  read back into memory; and the
  route carries an always-on limiter of 90 requests/minute/client, 270 global.
  That cap is an order of magnitude above measured demand.
- **Terrain-height resilience:** `/api/terrain/heights` caches canonical
  5-decimal points individually, reconstructs reordered/overlapping batches
  in exact request order, and refreshes only missing or stale points. Upstream
  calls and browser requests are both chunked at 64 points, sized to fit
  their 30s deadlines across Re:Earth's observed 87-186 ms/point range; the
  browser sends larger workloads as sequential 64-point requests, and a chunk
  that still fails contributes nulls for its own positions instead of
  discarding the chunks that resolved. Network, 429, and 5xx failures receive
  bounded jittered retries with `Retry-After`. A `Retry-After` longer than the
  10 s retry budget ends the retries at once. After a 429 that outlasts its
  retries, the proxy pauses upstream calls for the `Retry-After` (60 seconds
  when none, at most 10 minutes). Each request that was waiting on the
  upstream when the 429 came back logs one warning; requests refused during
  the pause do not log. A request whose points are all cached, fresh or stale,
  is still served: stale real heights remain usable per point. A request with
  any uncached point gets 502 rather than a fabricated ground value; its
  `partial` lists the real heights it has (null for the rest) when it has any,
  and the page keeps those and uses its geoid fallback only for the points
  without one. A position the upstream answers with a null ellipsoid height is
  reported as an absent height rather than a refresh failure, and is left
  uncached so a later poll re-asks it. Client geoid fallbacks wait 60 seconds
  before retrying and self-heal to Re:Earth on the first later successful
  fetch. Smaller chunks reduce timeout risk; complete camera batches still
  wait for their sequential requests, and unresolved placement uses the prior
  until real heights arrive.

## Landmark annotation identity

When a landmark geocode contains only address components, annotations retain
its requested name for outline matching. A city or neighborhood address does
not replace the landmark's identity. Without a canonical feature name,
outline candidates must contain the geocoded anchor or closely match the
requested name; otherwise the annotation stays at its geocoded point.
Genuine feature-name components and administrative/monument matching still
apply.

## Build configuration and local provider boundaries

`vite.config.js` delegates to `server/standalone/vite.config.js`, which loads
this checkout's environment and constructs the local providers in order.
`server/providers/local.js` is the composition entry;
provider families own their middleware and process state in focused modules.

`gods-eye-view/build/vite` is a Node-only export for explicit browser build
settings: Cesium assets, caller-supplied plugins, browser key defines, server
binding and document/credential protections. It never reads an environment file
or constructs providers. The standalone caller owns those choices.

Browser startup lives in `src/standalone/`. That directory contains only
browser code; Node configuration stays under `server/`.

## Application startup and shutdown

The standalone entry composes scene setup, controls, layer registration and
tools through the reusable application lifecycle, including map defaults, layer
order, share restoration, voice setup and the running debug handle.
The welcome card waits for restoration and the loading-cover transition.

Application scene setup owns request services, terrain/floor caches and
annotation lookup state. Controls, layers and voice share those owners, and
cancellation clears caches and removes map-stack listeners. HUD summaries,
regional brief, local weather, location framing and annotation boundaries
receive their service instances explicitly. Terrain, boundaries, weather,
regional context and summaries use configurable services; renderer/action owners
remain page-scoped.

Application data setup receives an ordered layer catalog and serialization
metadata, and startup constructs fresh layer instances from explicit source
objects. Controls and voice queries use those same registered instances.
Restoration starts only after all registrations are sealed. Catalog construction
is cancelled with application teardown; scene engines support one application
per page.

Application composition uses shared scene/control/catalog/tool constructors and
the application's Vue views (see [VUE-MIGRATION.md](VUE-MIGRATION.md)). The
standalone entry supplies settings, the default service clients, the default
providers and the default catalog. Compatibility entrypoints, data entrypoints
included, keep defaults for direct callers; normal startup does not change
global service slots or configure global sources. Annotation proximity guards
are on by default and allow distant targets only for explicit navigation.

Startup failure cleans up acquired resources. Explicit application destruction
aborts construction, cancels pending playback/annotations and delayed welcome UI,
then releases controls, layers and the viewer. Destruction is terminal; the
standalone page must be reloaded to start again. The exported lifecycle and viewer
helpers do not import the standalone entry or discover configuration. See
[application construction](APPLICATION.md).

## Scoped formatting and package checks

`npm run format` and `npm run format:check` operate on the explicit adopted-file
list. `npm run check:boundaries` checks the dependency graph of all
current package exports in their declared browser or Node runtime; infrastructure owns its three implementation modules
and takes Cesium from the consumer. CI runs both checks on Linux and Windows.
CI reads only `scripts/package-boundaries.json`; `--local` adds a fork's git-ignored `scripts/package-boundaries.local.json` entries for existing groups.
See [component ownership and adoption](CODE-BOUNDARIES.md).

## Google browser and server keys

Local Places nearby/text search prefers
`GOOGLE_MAPS_SERVER_API_KEY`, falling back to `GOOGLE_MAPS_API_KEY` when the
server key is blank or absent. Only the browser key is injected into client
code. POWER UP presents one Google Maps entry for the browser key. The optional
server key is configured manually in the same ignored root `.env`, or Pinokio's
ignored `pinokio/ENVIRONMENT`; it is omitted from Provider Settings and its
missing-key count. `.env.example` and `pinokio/_ENVIRONMENT` document both entries.
The Street View headings tool uses the same server-first selection after
resolving environment overrides per variable; its explicit `--key` wins.

In standalone development and preview servers, a missing Google tile-token
provider returns an uncached `204 No Content` for `GET /api/google/tiles-token`
(and HEAD) instead of a browser-visible 404. The fallback is registered after
real token providers and before the unknown-API handler, so it answers only
when no token provider does and leaves unrelated API routes alone.

## Google 3D tile memory on phones

Every Google Photorealistic 3D route (browser key, server tokens, Cesium ion)
creates its tileset with the cache `photorealCacheBudget`
(`src/render/cesium/google3d.js`) picks for the device. Desktops keep the
cache Cesium's Google helper sets: `cacheBytes` 1536 MiB and
`maximumCacheOverflowBytes` 1024 MiB. Touch-only devices (a coarse pointer and
no fine one, as phones and most tablets report) and browsers reporting
`navigator.deviceMemory` of 4 GB or less get 384 MiB and 128 MiB. iOS Safari
closes a tab at around 0.5 to 1.5 GB of memory. On an iPhone-sized screen
(390 x 844 at device pixel ratio 3) the desktop cache grows about 150 MB per
city view at 500 m, up to its 1,536 MB, while a 256 MiB cache stays near
255 MB and still draws a street-level city view at full detail; phones get
384 MiB, half as much again, for headroom when moving between nearby views. A tablet with a trackpad or mouse attached, which reports
a fine pointer, keeps the desktop cache unless it reports 4 GB or less.

## Infrastructure marker visibility

Datacenter/dam registration uses fresh reusable factories with the application's
existing context, overlay and render functions. The scoped package exports do
not import standalone application globals; see
[the infrastructure interface](INFRASTRUCTURE-LAYERS.md) for lifecycle and asset
requirements.

Local GeoJSON layers coalesce concurrent enables into one load. Disabling while
loading keeps the result hidden; destruction aborts the fetch and rejects late
parse/add results. Destruction and failed setup remove owned context records,
so replacing a layer cannot retain stale entities or listeners.

Datacenters and dams retain their full datasets while limiting active marker
stems per layer: 80 at camera heights of 3,000 km or above, 200 from 200 km,
and 420 below 200 km. Selection favors existing label priority and nearby
features, retains stable choices across small camera movements, and refreshes
during continuous motion. Disable/re-enable resets selection cleanly.
Close-up stem sizing uses camera-to-feature distance without a 5 km minimum.
Unchanged overlay entries do not request another frame; moved positions,
changed membership and re-enabling still publish. Ground sampling waits for
visible globe tiles to settle, and skips markers whose ground the camera
cannot see (unseen ground reads through the Earth and would retry every 2 s).
Ground is tested at loaded globe terrain, or across -9,000 to 9,000 m when the
globe is hidden, so photoreal views skip only ground well out of view. Until it is
seen, a stem keeps its unsampled height, which can show for a stem whose base
is just off screen. Sampling uses valid loaded terrain as a floor while
retaining rooftop and below-sea-level elevations. A hidden globe does not
constrain photoreal geometry, and retry work remains bounded. Already sampled
nearby markers follow higher settled terrain on existing bounded walks, without
additional GPU samples or timers, when close-up tile detail refines the floor.
These limits bound active stem work; they do not reduce the materialized entity
count.

## Keyboard interaction and focus

- Keyboard focus rings are a global interface state and stay visible when a
  button is active or selected. Display, Context and
  scene actions, native fields, and sliders use the same
  visible-ring contract.
- A short Space press on a focused control keeps its native key-release action.
  If it remains held for 500 ms, focus is checked again, the control is blurred,
  and push-to-talk starts; releasing a claimed hold cannot activate the old
  control. The same hold works on the map and page background. Text-entry
  controls remain protected.
- Data Layers ON/OFF buttons show a visible keyboard focus ring without
  changing their enabled state or feed-status presentation.
- Display controls and detection sliders show keyboard focus in the map
  panel. Arrow keys retain native range adjustment.
- Radio power controls, Search Nearby
  Sites, and Clear Selected Layers remain focusable while lifecycle work is in
  progress. They announce busy/disabled semantics and ignore repeat activation
  until the operation settles, so async work cannot drop the keyboard ring.
- Escape collapses the nearest expanded panel containing focus before any
  containing panel acts. Closing from panel content returns focus to that panel's
  disclosure; closing from the disclosure itself clears focus so the collapsed
  button does not retain its ring. This includes standard panels, nested
  Detection and Radio controls.
- The required bottom-left Data attribution control is a named popup button in
  the Tab order. Enter opens immediately and Space opens on release, then the
  credit lightbox focuses Close;
  Close, Escape, or backdrop dismissal restores focus to Data attribution.

## Control names for assistive technology

Detection and location search have explicit accessible names.
Detection sliders use the same name as their visible parameter label.
The first-run suppression checkbox keeps its native wrapping label, so its
accessible name is "Don't show this again".

## Active Fires intensity filter and color ramp

Every FIRMS detection is colored by fire radiative power on a six-stop ember →
white-hot ramp: dark ember from 0 MW, red from 5, flame from 20, orange from
50, gold from 100 and pale white-hot from 300 MW (`FRP_RAMP` in
`src/data/firmsIntensity.js`). Each stop is lighter than the one below and
none is a cold hue, so the brightest marks are the strongest fires; ~90% of
detections are under 20 MW and stay dim red. Glow sprites and fire-card
accents read that ramp; confidence and brightness do not affect the color.

At far zoom (camera above ~4,500 km) the layer drapes a Snap Map–style
heatmap instead of individual markers: the shown detections are linearly binned
(each detection's weight shared between the four nearest pixel centres, so spots
sit at the true position and stay round) on a
global 4096 × 2048 grid (≈10 km per pixel), each weighted by its FRP in megawatts (so heat is
radiated power, and raising the FRP slider does not dim areas where strong fires
burn, and a cluster of detections reads brighter than one), Gaussian-blurred by one
pixel so each fire stays a distinct spot about the size of its marker,
normalized on a log scale against the 99.5th percentile and mapped through the
same hues, from a bright red edge through orange and gold to a pale
white-hot core. The edge starts more than half opaque, so regions far below
the hottest ones still read over forest and savanna imagery. Nothing is painted where
nothing burns (`src/data/firmsHeatRaster.js`). It is one full-globe imagery
tile on the active imagery host (`src/layers/firms/heatImagery.js`), rebuilt
on each data refresh or filter change (the first far-band paint at once,
later ones 150 ms after the last change). Heatmap and markers are both kept
built at every zoom and cross-fade by camera height between 3,600 and
5,400 km, every frame, so a fast zoom never shows a gap: the heatmap fades by
imagery `alpha` (a hidden Cesium imagery layer is unmapped from the globe
tiles and re-mapped late when shown), the markers by sprite alpha, and the
marker collection is hidden once the heatmap is whole. The 750–4,500 km
markers band draws up to 40,000 detections (the strongest in the padded
view), so the weak fires the heatmap shows stay on screen as markers when it
fades out; it reads each marker's already-built anchor instead of the ground
floor cache, which only the close band warms. "N FIRES" cards from a 2° / 1° aggregation still label the hottest
areas; their accent is the strongest fire's FRP color.
Re-enabling Active Fires keeps the retained heat imagery hidden when the current
filtered set is empty, including while a new snapshot is pending.

The Active Fires row carries a "Fire intensity (FRP)" slider on a log scale
whose track is painted with the ramp and ticked at the same six values (its
value reads "All" or "≥ N MW"), a "Confidence" switch with All / Nominal+ /
High, and an "N of M shown" counter. The default is 0 MW and
All, because many of the strongest detections are rated low confidence. The
filter runs once in `ingestion.applyFilter()` before rendering, so markers,
cards, the heatmap, the shared context store, the top-fires query and the
analyst records all see one filtered set; a selected fire that no longer passes
is deselected. The layer state keeps both options under the `w` (`local-firms`)
share token as `f` (whole megawatts, 0–10,000) and `c` (`a`, `n`, `h`),
including the short share codec; a link without them restores the defaults.

The `get_active_fires` tool accepts its own `min_frp_mw` and `confidence`
(`all`, `nominal`, `high`) arguments, independent of the panel's setting, and
names the applied criteria in its notes.

The fire layer exposes `./layers/firms`: an instance factory with separate
snapshot requests, records, rendering, cards, selection, viewport scheduling and
terrain-anchor batching. The standalone entry supplies the FIRMS source
and scene services. Disable and teardown cancel pending refreshes; malformed
snapshots preserve the last good display. Refresh restoration keeps selection
identity without announcing a new user selection.
The layer draws its fire glows through the renderer's draw port and does not
reach Cesium; a caller handing it a Cesium viewer, with no
renderer bound, loads the `./render/cesium/unbound` export once first.

## FIRMS source status

The FIRMS proxy requests VIIRS NOAA-20, VIIRS NOAA-21 and MODIS NRT (Terra and
Aqua). It skips VIIRS Suomi NPP, whose NASA delivery has ended.

`/api/firms` (`vite.config.js`) merges the world NRT CSVs of those sources,
requested with `days=2` and clamped to the trailing 24 hours, behind the
server-side `FIRMS_MAP_KEY`; without the key it answers 503 and the row shows a
KEY REQUIRED chip. It keeps a 30-minute memory and disk cache, single-flight,
and serves stale data when a refresh fails. The client polls every 10 minutes
(`REFRESH_INTERVAL_MS` in `src/layers/firms/policy.js`, passed as
`updateInterval` by `src/layers/firms/queries.js`; adapter
`src/data/firmsAdapt.js`, CSV parser `src/data/firmsCsv.js`).
`/api/firms/status` reports the cache age and the MAP_KEY transaction usage.

`/api/firms` answers the trailing 24 hours to now, and the Active Fires row
reads `NASA FIRMS · LIVE · updated …`. A source may instead answer the 24 hours
to a set time, naming its end as `at` (epoch ms): the row then reads
`NASA FIRMS · 24 h to MM-DD HH:MM UTC`, `getStats()` reports `at`, and
`get_active_fires` says "in the 24 hours to" that time and reports it as
`window_end`, and card and detail ages count back from that time instead of
now. The dev proxy never sets `at`.

The FIRMS CSV parser rejects impossible acquisition calendar dates before the proxy filters records to the trailing 24 hours, while retaining valid UTC acquisition times.
FIRMS ages round to whole hours before choosing a unit, so a 47.6-hour age reads "2d", not "48h"; with detections filtered to 24 hours, this shows mostly in the `STALE · cached {age}` stats line.
The `get_active_fires` tool reports acquisition times as UTC ISO timestamps,
including zero-padded hours and minutes; missing or invalid dates and times
remain `null`, including impossible calendar dates from a custom source.

`/api/firms` keeps the serialised body and reuses it for the same cache entry
and `stale` flag while the trailing-24-hour filter keeps the same detections.
With a live feed that is about a minute: the span ends when the oldest kept
acquisition minute turns 24 hours old, and a clock set back rebuilds the body.
Payload responses carry `Vary: Accept-Encoding` and are gzipped once per kept
body for clients that accept gzip; bodies under 1 KiB or ones gzip cannot
shrink stay identity.

The FIRMS proxy records source success after appending its rows. If aggregation
throws, that source reports failure without a contradictory success entry.
The per-record append supports large feeds; sources are fetched sequentially,
records are filtered to the trailing 24 hours, and partial success is cached.

FIRMS requests retry once over IPv4 when every resolved address fails to
connect. Node's network-family auto-selection gives each address a short
attempt timeout, so without the retry, on hosts where IPv6 is unreachable, a slow
IPv4 handshake is abandoned and the request reports only `fetch failed`. The retry
makes a single IPv4 connection within the same deadline and the same body
cap, and does not follow redirects. HTTP errors, an expired request deadline
and DNS failures are not retried; a per-address connect timeout, which Node 26
reports as `ConnectTimeoutError`, is. A retry answered with a null-body status
(204, 205, 304) or a status above 599 fails that source instead of crashing
the server, and a non-OK response releases its connection at once. FIRMS
warnings include the per-address connection errors and never the request URL,
which embeds the MAP_KEY.

## Installations and map-source guidance

- Installations expose the `./layers/installations` factory, which owns its
  records, selection, presentation, navigation and lifecycle. The standalone
  entry supplies scene operations and the installation instance for nearby
  queries. Installation requests use a bounded source adapter. Invalid snapshots
  retain the previous display, and cancelled requests cannot publish a later
  failure state.
- Keyless mapped installations use OpenFreeMap `landuse` military polygons,
  merge touching parcels and tile fragments into one "Military area" marker;
  tiles carry no site names. The marker uses an area-weighted centroid, moved
  inside a footprint when necessary. Source-feature aliases retain ids across
  pans (4096-entry cap); grouping admits at most 2048 fragments per view and
  reports saturation if that cap is reached. Tile-buffer geometry is clipped to each core and
  artificial clipping edges never become outlines. Fills, boundary polylines
  and markers clamp to the visible globe or photoreal mesh. Wide views start
  at z10, local views at z12, stepping down no further than z9 to fit the
  16-tile view cap: OpenMapTiles carries `landuse=military` only from z9, so a
  view too wide for 16 z9 tiles is a "Zoom in" state, never an empty area.
  Camera changes debounce for 180 ms, with a final moveEnd check; identical
  windows reuse the active load. Disabling clears its active search anchor; passive refreshes cannot reclaim it. Background repaints
  refresh context records without publishing a new selection.
  Installation tiles decode only the `landuse` layer. The site dots, the
  selected site's dot (a set of its own, so selecting one redraws no other),
  their ground outlines and the selected site's fill are renderer draw sets;
  reloads keep the drawn items of sites whose geometry is unchanged, so
  outlines and fills do not blink. The layer does not reach
  Cesium directly; a caller handing it a Cesium viewer, with no
  renderer bound, loads the `./render/cesium/unbound` export once first.
  A host-supplied `setContextAnchor` can load a window around an explicit
  geographic point instead of the camera view (100 km half-width at mid
  latitudes, shrinking to fit 16 z9 tiles). The fetch anchor moves only after
  20 km; camera `moveEnd` is ignored until the anchor is cleared. The
  row status names what was found, including "No mapped sites in view" and tile failures read "Map tiles
  temporarily unavailable". Google Places
  search/classification stays separate. Configured Overpass can
  supply named sites; a not-configured miss switches to tiles once.
  Retryable tile/configured-upstream failures use a 30–240 second
  backoff, extended when Retry-After requires it. The top status and installation row explain the
  outage and scheduled countdown; an active retry says "Retrying mapped
  sites" and successful recovery clears the previous error. Known upstream
  rate limits, timeouts, and query failures are distinguished without exposing
  raw server errors. Failures from other loading layers take precedence.
- Click a selected installation again or click elsewhere on the map to clear
  its selection. Clearing the installation does not clear another layer's
  newly selected record, and refreshes do not revive the cleared site.
- Installation ways and relations without an explicit center use the midpoint
  of finite, ordered bounds spanning at most 10 degrees per axis. Explicit
  coordinates and centers retain precedence; invalid bounds are dropped.
- Unavailable map-source tooltips and toasts share provider guidance: missing credentials
  point to Provider Settings, while a configured Google 3D route that fails
  points to restrictions, quota, or connectivity. These hints do not expose keys.

## First-run mission launcher

`src/firstRunExperience.js`, `#first-run-launcher`, styles in
`src/ui/styles/first-run.css`. After startup settles, a fresh session gets three
steps: mode introduction, a starting mission, then quick tips and links. Default
mode is available; Analyst is marked coming soon. **Environmental · Explore manually** are the starting choices, with Explore
selected by default. The footer status line stays empty until a mission reports progress or an
error. While the card is up, a click-through backdrop tints the globe behind it
(`.first-run-backdrop`, a 28% dark tint with no blur); it never takes input, so
the card stays non-modal. The last step links out to the GitHub repository and
its author's channels (YouTube, X, Instagram, LinkedIn, bilawal.ai) and
halfpixel.ai; each opens in a new tab with `rel="noopener noreferrer"`, and
the addresses live in `FIRST_RUN_LINKS` (`src/firstRunCopy.js`). Next and Back preserve that selection without starting
a mission. Only **Enter Default mode** runs it; Back is inert while it is loading.
Step changes focus the main action, announce the new heading separately from
mission progress, and refresh the scrolling affordance after the transition. Repeated Enter keys,
double-clicks and activation during a step transition cannot launch a mission; a quick second
click on Next still moves to the next step. Tab cycles inside the card, and moves into it from
the page only when focus has nowhere else to be: Tab from the search bar or another control
follows the page's order.
No layer and no optional API call happens until the final action is clicked.
The right-hand DISPLAY rail (`pp-toggles`) starts **collapsed** on a first run;
a stored collapse state wins.

**The ENVIRONMENTAL tile is quakes AND fires** — live USGS earthquakes plus
NASA FIRMS active fires (`layerIds: ['earthquakes', 'local-firms']`), with the
tile subcopy naming both. **The launcher optimizes for the fully configured
experience:** it does not trim what it offers down
to the lowest-configured install. The mission does not branch on whether a key
is present — everyone gets the same tile.

Keyless, the honest surface is the **layer row**, which reads
`UNAVAILABLE · NASA FIRMS · LIVE · KEY REQUIRED`. Its control also names the
key: hovering it, and its accessible name, read
`Needs FIRMS_MAP_KEY — add it in Provider Settings`. A layer declares which
key it needs as a key-registry id and reports `stats.keyRequired` while that
key is absent; the panel builds the text from the pair, and produces none for
a layer that needs no key, already holds one, or names a key the registry does
not recognise. The earthquakes half
still delivers in full. The shared loading reducer treats an explicitly
declared missing optional key as its own terminal state rather than a
failed multi-layer mission, so the global chip ends `KEY REQUIRED` (amber)
instead of `LOAD FAILED`, on the first load and on every refresh. A genuine
lifecycle or fetch failure still retains failure priority.

The Environmental section of `qa-firstrun` **branches on the observed key
state** and says which branch it took: KEYED asserts both datasets actually
arrive and that no LOAD FAILED banner appears while the mission runs; KEYLESS
asserts the layer-row honesty (`KEY REQUIRED`), the quakes half loading, and
that the deliberate missing-key state never becomes a global failure.

**There is deliberately no INFRASTRUCTURE tile.** One click enabling
`local-datacenters` + `local-dams` + `telegeography-submarine-cables` puts
~5,700 entities on a full-earth view and the frame rate goes with them. The
layers stay reachable by hand and by voice ("infrastructure mode" is mapped).
Do not add the tile before the bundled-infrastructure layers have a globe-LOD
declutter.

**Show policy — it is NOT one-shot.** Precedence, highest first: a share link
never sees it → `?welcome=0` suppresses → `?welcome=1` replays (past both
suppressions, for demos/support) → the durable
`localStorage['gev:first-run-mission:v1'] === 'suppressed'`, written **only**
by the "Don't show this again" checkbox → the per-session
`sessionStorage['gev:first-run-mission-session:v1'] === 'dismissed'`, written
by **every** close path (a mission or Explore from ENTER KEYHOLE, ESC, the
header Skip button). So
it returns each fresh browser session until the visitor ticks the box; clearing
storage un-ticks it, which is accepted. Both stores fail open — an unreadable
store still shows the launcher rather than silently swallowing first launch.

**The header Skip button is the keyboardless ESC.** Phones and tablets have
no ESC key, so the header action is a `data-first-run-dismiss` button that calls
the same `dismiss()` as ESC. It stays visible at every width (hidden on phones,
it would leave a mission as the only way out) and reads SKIP on a
`(hover: none) and (pointer: coarse)` screen, "SKIP · ESC" otherwise. Its
44px touch target is a `::before` outside the layout, so the header row keeps
its one-line height.

**What a mission may persist (do not "simplify" this).** Layer enablement is
durable in this app (`gev:layer-state:v2`, written by
`LayerStateCoordinator._commitExplicit` only for origin `user`/`voice`/`tool`).
A mission enables **its own** layers at `origin: 'user'` — durable, exactly as
clicking those rows is, because picking the mission _is_ that choice.
The Environmental mission opens no panel. Detection, map preferences and
fixed presentation are not changed by mission launch.
The full table is a comment block in the module and is pinned by
`src/firstRunExperience.test.mjs`.

**Voice is instruction-only.** Retained layer/camera choices are expressible with
shipped tools (`set_layer_visibility`'s enum carries
`local-datacenters`, `local-dams`, `telegeography-submarine-cables`,
`local-firms`, `earthquakes`; `zoom_to_globe` supplies the camera), so the
launcher adds no tool; the shared action catalog owns the schemas. One instruction paragraph in `vite.config.js` teaches the
phrase mapping; it is the launcher's whole voice support.

**ESC arbitration — three rules, do not collapse them into one.** (1) The
launcher **yields**: a MutationObserver watches `body` for the surfaces that
take the screen (`scene-playback-mode` and `recording-mode`, kept in step
with the CSS hide rule), and session-dismisses rather than contesting the key; if
one is already up at init it **waits** instead of appearing over it. (2) A
surface can take the screen with **no class to watch** — the Cesium attribution
lightbox is at `z-index: 200` against the card's `175`, which leaves
the launcher measurable (`getClientRects()` non-empty) but buried, and ESC
would dismiss a card nobody can see and burn the session flag. `isTopmost()`
therefore also **hit-tests the card's own centre** with `elementFromPoint`; any
overlay, classed or not, disarms the handler. Every inconclusive answer counts
as uncovered, so the guard can never be why ESC stops working. (3) A small
control that claims only the **key** (a disclosure, a popover) is not something
to yield to: whoever handles ESC first calls `preventDefault()` **and**
`stopImmediatePropagation()`, and the launcher skips `defaultPrevented` events.
`stopPropagation()` alone does **not** stop later listeners on the same
`document`: a disclosure that calls it alone makes one key close the
disclosure _and_ dismiss the launcher.

**Accepted:** a surface class that never clears means no launcher for that page
load, with no timeout. Neither exclusive class is restored at startup, so an
already-blocked init is an error path, while a long recording
session is ordinary — a "reveal anyway" timer would trade a benign no-show for
the card punching through a recording in progress. The no-show is benign: the
handler is inert, no session flag is written, the observer still reveals the
card if the class clears, and it returns next session either way.

**Blocked storage un-ticks the box.** "Don't show this again" is a claim about
the future, so a refused `setItem` reverts the checkbox and says so in the
status line instead of showing a saved preference that was never saved.

Checks: `node scripts/qa-firstrun.mjs --url <app>` (in-app checks in
independent sections) plus its `--teeth` negative control, which removes
the launcher and requires EVERY launcher-dependent section to go red — it
always exits non-zero, `1` meaning the control is healthy and `2` meaning it
is not. Plus the unit pins above.

## Releasing a turned-off layer's memory

Cesium 1.138 keeps the draw commands past each frame's count in the opaque and
other per-pass arrays (`View.frustumCommandsList`) and in the offscreen pick
view, so without a release a turned-off layer's entities stay reachable (Data
Centers keep 116 MiB). `src/sceneCommandRelease.js`, installed in
`src/app/tools.js`, requests one frame through `governorRequestRender` after
every layer disable and then has `src/render/cesium/sceneCommandRelease.js`
(handed over by the Cesium plugin through `src/app/scene.js`) trim those
arrays. It reads private Cesium
fields through `src/render/cesium/internals.js`;
`src/render/cesium/sceneCommandRelease.test.mjs` pins them and fails if
Cesium renames them or changes which passes it truncates.

Data Centers, Dams and Submarine Cables release their built Cesium data sources
and record references when disabled. Parsed datasets remain cached for the layer
lifetime, so re-enable rebuilds entities without downloading or parsing again;
this can take longer than simply revealing hidden entities. Destruction clears
the parsed cache as well. A disable during loading cannot leave a completed
build hidden in the scene.

## Screen picks

Anything that comes back from `scene.pickPosition()` must clear
`isPickedWorldPosition()` (`src/data/scenePick.js`) before it is converted
to a Cartographic. The guard is a magnitude BAND — 6,000,000 m to
1,000,000,000 m, plus finite components — not a null check, because a depth
read over empty sky can return a Cartesian that Cesium mishandles three
different ways: non-finite throws `DeveloperError: normalized result is not
a number`, exactly `(0,0,0)` returns undefined, and a near-center value such
as `(500,0,0)` converts SILENTLY into a point 6,378 km underground that
reverse-geocodes as 0°, 0°. The floor sits ~346 km below the smallest real
surface magnitude (WGS84 polar radius 6,356,752 m); the ceiling is ~24×
geostationary, so no real contact is rejected. **A degenerate pick is a
MISSED pick:** the cascade in `getViewTargetCartesian()` and
`pickWorldFromScreen()` falls through to `pickEllipsoid` and then the globe
ray, and callers receive the same `null` they already handle for a miss —
there is no separate sentinel. Two consumers have no owner for a throw and
guard themselves: the moveEnd view-target prewarm runs inside
`requestIdleCallback` and catches, reporting once per viewer at
`console.debug`, and `IntelHUD._updateSummary()` awaits its context INSIDE
a guard, because every caller invokes it as `void this._updateSummary(...)`
and a rejection there is ownerless. Gate:
`scripts/qa-view-target-prewarm.mjs`.

## Scene playback

Scene playback lives in `src/scenes/director.js`, with the pure decisions in
`src/scenes/scenePolicy.js`.

1. A shot reconciles ONLY the layers it declares. Undeclared layers are left
   alone, so a recipe authored against fewer layers does not tear down unrelated transit
   or fires (there is no restore pass). Operator captures snapshot the
   whole registry, so those reconcile in full.
2. Playback claims the camera through `runImmediateNavigation('scene', …)`,
   not a bare `camera.flyTo`, so it releases the follow camera and respects the
   navigation policy before anything mutates.
3. A refused
   `setEnabled` is surfaced in the status line and a `shot_layers_refused`
   telemetry event, not reported as success. **Mixed accepted /
   refused layers are reported honestly, not rolled back** — a shot whose
   enables partly failed leaves the layers that did move in place.
4. **Cancellation and currentness.** Checking a flag after an `await` cannot
   cancel a mutation already started. Layers: the run/LOAD owns an
   `AbortController` whose signal is passed to every `setEnabled`, and STOP,
   supersession, and run teardown abort it — the data manager rolls an aborted
   enable back through the module's own `disable()`, so no layer is left on
   carrying stale params. Visuals: `styleManager.applyVisualState(state, {
isCurrent })` checks currentness before application and after the awaited
   map selection, before detection settings commit. The director
   checks its cancellation token again before layer and camera work, and
   post-await checks remain a backstop. Map selection has its own switch
   generation; newer explicit map requests remain authoritative. The
   currentness predicate does not abort an already-started map switch or roll
   it back when a replacement shot omits `mapStack`; that remains a
   cancellation limitation.

   STOP, replacement and teardown clear authored motion and holds, revoke
   pending actions and release preview recording chrome. Recording keeps the
   fixed Minimal HUD unchanged; it does not restore a saved HUD layout.

## Required attribution keep-out rules

The Google/Cesium credit line must stay visible in every state. Below 900px
two surfaces could paint over it — the command dock's popover tray (any width
≤900px) and the right context rail, which goes edge-to-edge below 720px — and
both yield; the credit itself never moves, shrinks, or hides. **The clearance
is not a single constant:** the desktop `#command-dock` uses the shared
`0.9rem` baseline and rises for overlapping attribution and the timeline.
Phone layouts keep their dedicated anchors, while `#cesium-credits` keeps
its `2vh` base; these offsets must not be assumed to cancel.
`src/creditAttribution.test.mjs` is a **fail-closed** cascade
model: it flattens `style.css`, resolves each anchor by importance →
specificity → source order, evaluates a 14×11 viewport grid, and fails
loudly on any construct it cannot resolve (`!important`, `inset`/`margin`
shorthands, unvetted custom properties, unparsable or nested media queries,
or an unrecognized selector positioning one of these elements). Extend the
model rather than working around it — a silent skip here ships a ToS
violation.

## Layer loading feedback

Every registered layer exposes
one normalized manager loading contract. Enable and disable feedback remains
lifecycle-authoritative, while manager-owned periodic updates publish
refreshing, failure, and recovery without replacing a producer's more
specific error or availability state. The shared presentation is delayed to
avoid flashes, visible outside the rails, and retained in
ordinary panels. One continuous overlapping load interval retains the strongest
terminal outcome (`failed`, then `key required`, then `cancelled`, then
`complete`) until every participant settles, so a later success cannot
mask an earlier failure. A participating producer's terminal error or
unavailable status also outranks generic completion without requiring a
separate manager failure event; a source deadline therefore ends as a real failure rather than a false completion.

## Top-right actions and Reset Globe

The top-right action group contains only North Up and My Location.
It uses the locale button's cyan gradient, border, glow and 1 px lift on hover
or keyboard focus. Clicking keeps those colors without a lighter flash;
busy-state and pressed-size feedback remain unchanged. Its
desktop corner gap matches the locale button; right-to-left layouts mirror it.
The existing `top-center-actions` element ID is retained for integrations.
My Location requests browser geolocation only when clicked, then flies to a
straight-down neighbourhood view (1,500 m range). It needs HTTPS or localhost
and location permission. While locating, the button announces progress and
ignores repeat clicks. Denied permission, timeouts and unavailable locations
produce a toast; a late result cannot override newer navigation or a disposed
shell. Location is requested once per click, not continuously tracked.
Clear Layers, Share, Tilt Map and Reset Globe no longer have toolbar buttons. Their underlying
actions remain available through search, and their guided walks use search
instead of pointing at removed buttons. Keyboard tilt/rotation is unchanged.
Reset and the voice action release prior continuous/point-of-interest/entity
camera ownership and return to the 18,000 km globe frame. Location searches
hand off the camera only after a destination resolves; failed lookups leave
the current camera owner untouched.

Tilt Map
swings the camera between a straight-down map and a 35-degree oblique around
the point under the centre of the view, keeping that point and the distance
to it; North Up rotates around the same point until north is at the top,
keeping the pitch. Its needle shows the current bearing. Both decline
without moving the camera when nothing is under the centre of the view (a
camera facing the sky), and both are explicit camera actions, so either one
releases prior camera ownership through the same navigation path.
During an active Scene run, North Up and My Location
remain hidden until playback stops or completes because the
Scene transport owns layer and camera sequencing for that interval.

Clear Layers remains available through search (`> clear`). It turns off the currently
selected manager-owned data layers, while retaining detection, map and panel settings. A disabled layer may
still release camera work that it owns through its normal teardown.

## Title logo, start view and opening

The title and loading logos use a blue 10 px outer-eye stroke with a
translucent slate fill, while the globe-and-cage gaze travels up to 34 SVG
units toward the pointer for clearer feedback at the compact title size.
The top-left title, logo button and LIVE subtitle are omitted so the left
panel rail can rise to the screen-edge gap. The optional backquote FPS
readout remains available and is only an obstacle while visible.

On a bare address, the standalone app starts 23,000 km above the country of
the browser's time zone, looking straight down. It falls back to a preferred
language's region, then to the default start view. The lookup runs in the
browser (`src/homeCountry.js` and `src/data/homeCountries.js`).

Once the startup restore settles and at least one second has passed, the
loading text fades and the logo glides to the centre. The eye grows past the
screen edges as the drawn planet in its pupil gives way to the globe. The
globe grows to whole-planet size and turns once west to east, stopping over
the destination. For a closer or angled view, the camera then approaches or
turns to match it (`src/app/openingIntro.js`).
A bare address or a link that restores only a view plays the opening.
Links that follow or select something or open Street Level photos skip it,
as do failed, refused or superseded restores, a newer navigation,
links, embedded views, reduced motion and `?intro=0`.
A press, click, key, touch or wheel event lands the opening immediately.
Another camera move stops the opening where the camera stands. During the
flight the address keeps the destination and globe-in-view recovery waits.
Welcome appears once the opening ends and the loading cover has faded.

## Data attribution panel

The complete Cesium credit inventory stays available without taking over the
viewport. Its expanded desktop panel is capped at 70dvh/36rem, the wrapped
12px credit list scrolls inside it, and narrow screens keep Cesium's surface
with an internal scroller. The title, close control, links, and persistent
Google/Cesium line stay visible.

## World-overlay host

`src/overlays/worldOverlay.js` owns one shared DPR-aware text/card canvas,
one detection blend surface, and one world-overlay post-render scheduler.
Both surfaces share the same sizing, clear, projection, and teardown paths.
On a touch-only device (`(pointer: coarse)` and no `(any-pointer: fine)`,
`src/overlays/canvasPixelRatio.js`; a tablet with a trackpad, mouse or pencil
is not one) both are held at CSS pixels, as the globe is drawn; a fine pointer
keeps the display's ratio, and attaching or removing one resizes them
(`watchTouchOnly`). Both surfaces start 0x0; the detection surface holds
a backing store only while a detection lane is active, and an idle host
releases it without sizing the shared canvas.

The host includes bounded per-source/per-collision-domain arbitration,
horizon/viewport culling, shared keyhole fading, cached UI exclusions, pooled hit rectangles, and development diagnostics. A custom
paint-lane contract gives source-owned batched painters the same DPR-sized
context, per-frame view-projection matrix, ellipsoid occluder, keyhole
geometry, and cached UI rectangles without transferring their selection
policy into the host.

### Lane order

FIRMS, infrastructure and selected-target cards use the shared world-overlay
canvas. Detection paints through the same host/frame contract onto one
host-owned blend surface beneath that canvas. The exact detection,
ambient-label, ambient-track, ambient-card, thumbnail, selected, and tracked
lane sequence is binding; the detection callback runs first and z-index keeps
it at z5, below the z6 cards.

### UI exclusion

**UI exclusion is a per-rectangle PLACEMENT PREFERENCE over currently visible
chrome — it clips no canvas and vetoes no entry.** Rectangles are never
coalesced into bounding unions (the host punches no canvas holes). Exclusion
strength is decided per element by its EFFECTIVE stacking level (the outermost
positioned ancestor carrying a z-index, i.e. the stacking context that
competes with `#world-overlay-root`): chrome ABOVE the host — map panels
z90-1000 and the dock — is a soft
preference, so an entry with no collision-free placement keeps its full
placement set and simply renders beneath that chrome. Chrome at or BELOW the
host keeps an absolute veto: `#intel-hud` is z2, under both host surfaces
(detection z5, cards z6), so a kept placement there would paint over HUD text.
Placement runs two passes — prefer variants clear of all chrome, else variants
clear of the below-host chrome, else drop the entry.

### Idle and allocation behaviour

The empty-host path performs no post-setup layout reads or canvas work under
resize/mutation noise; removed entry records are pruned, and text measurement
uses a host-lifetime, 1,024-entry LRU. Steady-state rendering reuses arbiter
output, placement, paint-item, and paint-rectangle storage; track display text
is rebuilt only when its title or detail changes. DOM mutations only flag
exclusions dirty, with selector/layout scans deferred until there is overlay
paint work, and host teardown severs pooled record/entry references before
releasing every pool. Chrome mutation observation is scoped (body childList
filtered to inventory-chrome add/remove; per-occluder attribute observation
element-only, no subtree) and the right-rail allocator writes
`--right-panel-allocated-height` only on real change, so a parked camera with
ANY live overlay source fires 0 postRender / 5 s, the same as an empty scene.
Genuine chrome changes (occluder add/remove, own-attribute flips, resizes)
still invalidate; `qa-cables-overlay.mjs` gates idle at ≤6 / 5 s.

Shared placement records keep the raw anchor plus one signed integer leader
offset; painters apply that offset without materializing four pairs of
computed doubles per entry. The arbiter's spread distances and compact
placement-availability masks live in pooled numeric buffers. Because solve
occupancy only grows, few-placement identities whose complete set is blocked
are dismissed once instead of being returned and re-spread; the authoritative
collision lookup remains the final semantic check. Protected entries that
cannot separate completely choose the placement with the least total
protected-rectangle overlap rather than stacking on the first option.

### Keyhole fade

Cards use the host's shared keyhole fade and global detection fade/opacity
controls with no source-local edge constants; cached keyhole geometry is
invalidated by live tuning as well as canvas size, so Fade changes reach the
next frame. Outside opacity defaults to 1 % (`KEYHOLE_OUTSIDE_OPACITY_DEFAULT`).
The same default applies to detection: callouts and brackets outside the
keyhole paint at the Outside default and consume ambient budget viewport-wide under the same
fade-don't-cull principle; this is pending visual review. Cards scale with
distance on a `scaleByDistance` curve (1.0× at 250 km to 0.62× at 9,000 km).

### Ambient card budgets

FIRMS and retained infrastructure sources publish bounded ambient cohorts.
The host performs final cross-source declutter without letting any source
grow beyond its own source bound. Protected selection entries bypass ambient
quota and reserve their footprint against ambient entries.

### Infrastructure cards

Datacenters and Dams publish card entries into the host on their 450 ms
screen-grid cadence. Each source keeps two deterministic contenders per grid
cell and publishes at most 160 entries. Cards use the infrastructure name plus
available operator/capacity for datacenters or river for dams. Their native
Cesium points, stems, polygons, selection/picking, terrain sampling, and
enable/disable lifecycle stay in `src/data/localGeojsonCore.js`; it creates no
native label graphics. The bundled public-release snapshots omit
contact-oriented fields and note values containing email or phone identifiers.
Runtime cards and entity context do not depend on those fields; geometry,
identity, name, operator/capacity/river metadata, and ODbL attribution remain
intact.

Stem position and polyline properties change only at initialization, camera
`moveEnd`, and successful near-surface ground samples, never through
per-frame callbacks or on every 450 ms visibility pass. Unchanged or sub-0.5 m
tips do not call `setValue`, and each record alternates between two
preallocated two-position stem arrays so real tip changes notify Cesium
without steady-state allocation.

Mapped Military Installations create no empty native labels; selected names
show in the tracked readout.

### Submarine-cable labels

Cable text is a bounded nearest-160 `ambient-label` host cohort
(`src/layers/submarineCables/`). It publishes on a dirty sweep with
exactly two dirty conditions — camera `moveEnd` / layer enable / load
completion, plus a motion fallback that samples the camera at most once per
2 s and only re-arms past 250 m of travel since the last swept position, so
tracked and orbit cameras (which never emit `moveEnd`) cannot starve the
sweep while a parked camera still costs zero. There is no timer-driven sweep:
timer-driven stem re-sizes would rebuild the 2,629-instance batched stem
primitive mid-motion. The 2,629 reference stems are static constants (no
per-frame `CallbackProperty`), and an unchanged cohort is never republished,
so a parked camera stays governor-idle at the source level. Stems and points
stay Cesium-native, depth-tested, and pickable, so only the text loses tile
occlusion: cable labels may render on top of tiles, like every other host
label.

`load()` carries a load-generation ownership token : a stale aborted load bails after every await and never
clears a successor's lifecycle, so rapid toggle/destroy sequences cannot
double-add data sources.

The dedicated `submarine-cables` allocation row gates the source under a 19,000 B/frame budget. Aggregate allocation gates cover retained host-source cohorts without relaxing per-source ceilings.

### Detection surface

`src/data/detection.js` keeps its own `LabelArbiter` instance and 125 ms
solve cadence, density/altitude budgets, layer quotas, Elastic/Weighted
allocation, manual scalar matrix projection, tier palette, batched bracket
paths, callout painter, acquire/keyhole fades, sparse focus ring, banner,
scanlines, suspension, and diagnostic object. It creates or sizes no canvas,
clears no pixels, builds no camera matrix or UI inventory, observes no layout,
and attaches no render listener. The host creates and lifecycle-manages
`#world-overlay-detection-surface`, DPR-sizes it through the same frame path
as `#world-overlay-canvas` (0x0 while no detection lane is active), and
invokes detection against its plain source-over context. Detection writes the
exact theme `mixBlendMode` and `filter + drop-shadow(...)` strings to that
provided element, preserving the fixed normal presentation and once-per-layer filtering. The surface is host-owned but **parented into `#cesiumContainer`
at `z-index:5`**, not into `#world-overlay-root`: the root is a stacking
context (`z-index:6`), i.e. an isolated blending group, and a surface inside
it would have its `mix-blend-mode: screen` silently discarded by the browser
instead of compositing against the WebGL scene. z-index (5 under the root's 6) keeps it beneath ambient-through-tracked host paint.

The >22 ms odd-frame relief valve applies: the host does not clear the
detection surface on a held frame, while unrelated shared lanes repaint, and
`throttleSkipCount` is a live diagnostic. QA reads the detection diagnostics
through `styleManager.getDetectionDiagnostics()` (`src/ui/shellFacade.js`); the
canvas carries no `data-*` diagnostics. Disable and suspension deactivate only
the detection lane, leaving unrelated host entries intact; teardown unregisters
the lane before the host is destroyed. The production-shaped allocation gate
covers 5,000 visible Dense observations at 2,500 km under the 154
B/observation/frame ceiling. The host owns one world-overlay `postRender`
listener; other overlays retain their own lifecycle contracts.

### World-label accounting

All world labels and cards use the shared host; cable text may render over
tile geometry. The Directions A/B letters (`directions-markers` source) and
data-pack media labels (a pooled `data-pack-labels:<n>` source per pack
resource, through the pack handle's `label`) are host entries, and
`src/noCesiumLabels.test.mjs` keeps no allow-list, so **there are zero native
world-label creation sites**. A media pack shown without an `overlayHost`
fails to load rather than drawing a native label. Annotation SVG callouts and the host-owned detection isolation target keep their explicit rendering paths. Annotation callout text,
geometry, leaders, and behavior keep their tested presentation.
`src/overlays/worldOverlayTokens.js` is the single home for shared
world-overlay and detection presentation constants.
Source renderers own no canvas, DPR, or world-overlay listener path.

Browser/GPU performance comparison is operator-side; the repository records
only comparable population counts and deterministic Node allocation/solve
measurements. Those allocation gates run on both supported Node majors (24 and 26) with the same byte ceilings; the CI matrix executes both probes on its
Node 24.22.2 and Node 26 entries. Each probe compiles synchronously and
discards explicit-GC transition chunks before applying the byte ceilings. The
unit runner executes ordinary test files with Node's default parallelism, then
runs only the two explicit-GC allocation microbenchmark files sequentially and
one at a time with `--expose-gc`, so unrelated tests cannot perturb their
calibrated budgets and each isolated test process has the same GC contract as
its measurement worker. A worker spawn, exit, output, or availability failure
is a failing gate, not a passing skip.

### Host sources

- **Earthquake labels:** Earthquake disc ellipses and pickable entities stay
  Cesium-native, but their magnitude text is an `ambient-label` source in the
  shared world-overlay host. The source formats `M#.#` text and depth-band
  accent colors, publishes only the 96 largest current events with stable id
  tie-breaking, and declares a 48-winner ambient-label budget. Host keyhole
  fading, horizon culling, UI exclusion, and final collision apply.
  Disable/destroy clear and hide the source; real earthquake entities carry
  no native label graphic.
- **FIRMS cards:** FIRMS severity/source formatting, its 150 px greedy
  selector, selected-fire semantics, and LOD distance limits stay in
  `src/layers/firms/`; `firmsLabels.js` is formatting-only. FIRMS entries use
  the host's tactical card painter, vertical above/below placement, severity
  top rule, shared UI exclusion/clip, horizon culling, distance-alpha channel,
  and always-on `edgeFade: 'keyhole'` policy. Selected fires are protected in
  the selected lane and bypass both the 18-card ambient cohort and distance
  fade while excluding ambient cards from their footprint. Disable and destroy
  clear the source rather than leaving a stale host entry. Global
  collision/UI avoidance can choose fewer cards than the FIRMS selector, host
  horizon culling is explicit, and ordinary map mode applies the shared
  Outside floor.
- **Tracked readout:** `trackedReadout.js` is a presentation-model bridge
  only; it owns no canvas, projection, post-render listener, layout, keyhole
  fade, or paint path. Mapped installations write explicit `labelModel` objects and
  `displayPosition` getters, backed by their layer-owned frame/display cache,
  into the app's entity records (`src/data/entityRecords.js`), never onto the
  Cesium entity. A layer's private per-entity state goes in its own store from
  `createEntityStore()` .
  The host registers the
  active readout in the protected tracked lane with a zero ambient quota;
  protected semantics bypass that quota and reserve the painted footprint
  against ambient cards. Moving sources never fall back to a fresh
  `entity.position.getValue()` in post-render. Annotation fade queries the
  host's actual `getOverlayPaintRect('tracked', trackedId)` after layout and
  unions it with the tracked billboard extent. Untrack, context clear, and UI
  destroy clear/hide the source. Placement is host-rounded, cross-source/UI
  exclusion and horizon culling apply, accents are source-stable rather than
  detection-theme-derived, and position comes from the authoritative layer
  frame cache with no screen-coordinate deadband.

## Interface localization

Shipped locales: **en** (source and fallback), **ar**, **de**, **es**, **fr**, **he**,
**it**, **ja**, **pt** (Brazilian Portuguese), **ru**, **sv**, **uk**, **zh-CN** and
**zh-Hant**. The code lives in
`src/i18n/`. How to mark UI text: [`docs/I18N.md`](./I18N.md); translator workflow:
[`docs/TRANSLATORS.md`](./TRANSLATORS.md).

- **Keys are the English text.** `t('Save keys')`, `tn(count, '{count} camera',
'{count} cameras')`, and `msg('Live Flights')` for text stored in data and
  translated later. Markup opts in with `data-i18n` (element text) and
  `data-i18n-title` / `-aria-label` / `-placeholder` (that attribute's English
  value). English has no catalog; every other locale is
  `src/i18n/locales/<code>.json`, and a missing entry falls back to English.
- **Catalogs load on demand.** Each catalog is a chunk of its own: the page
  loads the one for the language it starts in before the first view renders
  (`startPageLocale`), and another when the user picks it. Browser builds and
  the Vite dev server import Vite's JavaScript catalog modules without JSON
  type attributes; native Node imports retain the required JSON attributes.
  `setLocale` and
  `switchLocale` apply a language once its catalog is loaded; when choices
  follow one another faster than catalogs load, the last one wins (an
  earlier switch resolves `'superseded'`, whatever the later one does), and
  a catalog that fails to load keeps the current language. A startup
  catalog that fails or takes over 4 s starts the page in English; until
  the language applies, `<html data-locale-pending>` hides the loading
  screen's status text. The build fails if
  a catalog is in a chunk the page loads at startup, or shares a chunk
  (`build/localeChunks.js`). `npm test` loads every catalog first
  (`src/testSupport/loadCatalogs.mjs`), so a test's `setLocale` applies at
  once.
- **Locale choice.** `?lang=` → stored choice (`gev:locale:v1`) →
  `navigator.languages` → English. Any `pt` tag (`pt-BR`, `pt-PT`) selects `pt`. Chinese tags default to `zh-CN`; Traditional Chinese tags
  select `zh-Hant`. Explicit `Hans` selects `zh-CN` regardless of region. `?lang=` is not stored, and share links drop
  it, so a recipient keeps their own language. The globe picker in the
  bottom-right corner (bottom-left in Arabic and Hebrew)
  (`src/ui/localePicker.js`) stores the choice, drops
  `?lang=` (keeps it only when storage is blocked) and switches in place:
  views re-render, code that published translated text words it again through
  `onLocaleChange`, and `<html lang>`/`dir` and the page's `data-i18n` markup
  follow, once the new language's catalog has loaded; until then the page
  stays in its current language. Nothing is lost; a toast already on screen
  keeps its words.
  An application that offers the language elsewhere (a menu) uses the
  `./i18n` entry (`src/i18n/page.js`): `await startPageLocale` at boot,
  `followPageLocale` for the markup and `switchLocale`, which does what a
  picker choice does, with `localePicker: false`.
- **Right to left.** Arabic (`ar`) and Hebrew (`he`) are in `RTL_LOCALES`, so
  `<html dir="rtl">`: the title, style indicator, both panel stacks and their
  icon rails swap sides through logical properties (`inset-inline-*`,
  `margin-inline-*`), the dock and corner row reverse their order, and
  `src/ui/styles/rtl.css` holds the rest: no letter-spacing on Arabic and
  Hebrew text, Noto Sans Arabic and Noto Sans Hebrew in the font stacks, the
  intel HUD kept as a left-to-right instrument overlay, FM seek and the radio
  dial kept left to right. Intl formatters get `ar-u-nu-latn`, so numbers and
  dates keep Western digits.
- **Gate.** `npm run i18n` (and `src/i18n/catalog.test.mjs` under `npm test`)
  extracts every message and fails on missing, empty, unused,
  placeholder-mismatched, still-English (plural forms included) or
  wrongly-shaped plural entries. `zh-Hant` is generated from `zh-CN`
  (`npm run i18n -- --zh-hant`: OpenCC `s2tw` through `opencc-js`, then a
  fixed list of character corrections), and the gate fails when it differs.
- **Not translated by design:** layer ids, share-link and hash parameters, API
  fields, voice tool schemas, provider names, feed data (callsigns, vessel and
  station names) and attribution.
- **Unmarked text.** The same check lists UI text that is not marked at all
  (markup without `data-i18n*`, literals reaching the page without `t`/`tn`/`msg`)
  and fails on it. Text kept on purpose says why: `translate="no"`,
  `data-i18n-runtime`, or `// i18n-ignore: <reason>`. `src/tools/` is skipped:
  it writes for AI clients, not the page.

## Canonical Docs Order

Use docs in this order when details conflict:

1. `docs/CURRENT-STATE.md` (this file)
2. `CHANGELOG.md` (release history)

Historical planning documents may not match runtime behavior.

## Current Baseline

- Repository metadata and public URLs use the `bilawalsidhu/gods-eye-view`
  project identity. Runtime behavior is defined by this document and the current
  source tree rather than historical branch notes.

## Runtime Stack

- Vite + CesiumJS app with Google Photorealistic 3D Tiles
- Director/HUD systems in `src/ui/` and `src/hud.js`. While `#intel-hud` is
  not displayed (it or a parent has `display: none`, or its view is
  unmounted), the Intel HUD runs no timers, drops a summary it was working
  out and publishes no readouts, only its own `active`, variant and colors,
  which stylesheets and layout elsewhere read; it shows current readouts, and
  a reply that was typing out in full, as soon as it is displayed again.
  A host-supplied HUD may implement `setDisplayed` to receive the current
  visibility on connection and later visibility changes.
- Layer management in `src/data/lifecycle.js`
- Map stack switching in `src/mapStackController.js`
- Voice control in `src/voice/` (OpenAI Realtime over WebRTC)
- Voice map whiteboard annotations in `src/annotations/`
- Detection overlay and tracked-target readout in `src/data/detection.js`, `src/data/detectionDraw.js`, and `src/data/trackedReadout.js`
- Proxy middleware and API wiring in `vite.config.js`

### Active Data Layers in Runtime

Qualified Radio playback requests—category, station, country, coordinates, or
nearby place—always use station selection. Unqualified “turn on/start the radio”
requests use Play; a qualified Play-shaped tool call is normalized to Select so
its criteria cannot be silently ignored.

| Layer                                | Source                                                                                                                                                                                                                                                                           | File                                                                                                                         | Proxy                                                                                                                        | Update Interval                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Mapped Installations ⌖               | OpenFreeMap military areas; optional configured Overpass names and Google Places search                                                                                                                                                                                          | `src/data/militaryInstallations.js`                                                                                          | OpenFreeMap tiles, `/api/military-installations`, `/api/google/text-search`                                                  | viewport-driven; transient errors back off, missing capability switches to tiles                                            |
| Earthquakes                          | USGS                                                                                                                                                                                                                                                                             | `src/layers/earthquakes/` via `src/app/layers/earthquakes.js`                                                                | —                                                                                                                            | 60s                                                                                                                         |
| Air quality                          | US AQI computed per station (default view, the one index); EEA-band per-pollutant views (CO on WHO-based bands); OpenAQ observations (worldwide, optional key); optional host-supplied model field and forecast                                                                  | `src/layers/airQuality/`                                                                                                     | `/api/air-quality/openaq`, optional `/api/air-quality/field`                                                                 | OpenAQ per view                                                                                                             |
| Traffic                              | Selectable TomTom / OpenStreetMap / Hybrid roads; optional TomTom flow (BYOK)                                                                                                                                                                                                    | `src/data/traffic.js`                                                                                                        | browser-direct OpenFreeMap tiles; `/api/tomtom` for flow                                                                     | viewport-driven; capped tile cache                                                                                          |
| Radio                                | Radio Browser (public-domain station directory)                                                                                                                                                                                                                                  | `src/data/radio.js`                                                                                                          | `/api/radio/stations`, `/api/radio/click/:uuid`                                                                              | 45 min directory refresh                                                                                                    |
| Transit 🚌                           | Operator GTFS-Realtime VehiclePositions (53 keyless feeds, 50 regions, `src/data/transitFeeds.js`)                                                                                                                                                                               | `src/layers/transit/` via `src/app/layers/transit.js`                                                                        | `/api/transit`                                                                                                               | 15s (poll + delayed playback)                                                                                               |
| Rail 🚆                              | Live operator train positions (GPS, or station reports for Irish Rail) and trip updates, trains only, with opt-in route packs built from static GTFS (30 keyless feeds, all on, 28 out of the box; `src/data/railFeeds.js`)                                                      | `src/layers/rail/` via `src/app/layers/rail.js`                                                                              | `/api/rail`                                                                                                                  | 15s (poll + delayed playback)                                                                                               |
| Directions 🧭                        | OSRM on FOSSGIS servers (OpenStreetMap)                                                                                                                                                                                                                                          | `src/layers/directions/` via `src/app/layers/directions.js`                                                                  | `/api/route` (`steps=1`)                                                                                                     | on placement / mode change                                                                                                  |
| Datacenters ▣                        | OSM extract (bundled)                                                                                                                                                                                                                                                            | `src/data/infrastructure.js`                                                                                                 | —                                                                                                                            | static                                                                                                                      |
| Dams ▰                               | OpenInfraMap/OSM extract (bundled)                                                                                                                                                                                                                                               | `src/data/infrastructure.js`                                                                                                 | —                                                                                                                            | static                                                                                                                      |
| Submarine Cables ◠                   | TeleGeography public map (bundled)                                                                                                                                                                                                                                               | `src/layers/submarineCables/` via `src/app/layers/submarineCables.js`                                                        | —                                                                                                                            | static                                                                                                                      |
| FIRMS Active Fires ▲                 | NASA FIRMS live (VIIRS ×2 NRT + MODIS NRT, trailing 24h)                                                                                                                                                                                                                         | `src/layers/firms/`                                                                                                          | `/api/firms` (`FIRMS_MAP_KEY`)                                                                                               | 10 min (proxy TTL 30 min)                                                                                                   |
| Street Level 📷                      | Mapillary street-level imagery (vector tiles, Graph API, MapillaryJS)                                                                                                                                                                                                            | `src/layers/streetLevel/` via `src/app/layers/streetLevel.js`                                                                | `/api/mapillary/status`, `/api/mapillary/tiles/coverage/{z}/{x}/{y}` (`MAPILLARY_CLIENT_TOKEN`)                              | camera-driven (320 ms debounce, ≤9 tiles, server memory cache 24 h)                                                         |
| Wind 🌬                               | NOAA GFS 10 m wind (keyless, 0.25°→1° grid; animated particles)                                                                                                                                                                                                                  | `src/data/wind.js`                                                                                                           | `/api/wind`                                                                                                                  | 1 h (forecast cycle)                                                                                                        |
| GNSS Integrity 📡 (`gnss-integrity`) | adsb.lol point snapshot, low navigation accuracy binned per H3 res-4 hexagon (GEV NIC/NACp threshold + gpsjam.org grid, formula and bands, keyless, ODbL)                                                                                                                        | `src/layers/gnss/`                                                                                                           | `/api/gnss-integrity`                                                                                                        | camera-driven (600 ms debounce, minimum 2.5 s between reads) + 60s poll (server cache 60 s; 30 min rolling window)          |
| S2 GhostMaps 👻 (`s2-ghostmaps`)     | S2 Underground's public GhostMaps repository on GitHub (KMZ intel products, keyless, CC BY-NC-SA 4.0)                                                                                                                                                                            | `src/layers/ghostMaps/` via `src/app/layers/ghostMaps.js`                                                                    | `/api/ghostmaps/catalog`, `/api/ghostmaps/events` (server-sent events), `/api/ghostmaps/file/{product}`                      | branch head checked every 15 s; new commits pushed to the page; 5 min catalog backstop                                      |
| Sea Marks ⚓ (`sea-marks`)           | OpenSeaMap seamark raster tiles (keyless; CC BY-SA 2.0 tiles, OSM data ODbL)                                                                                                                                                                                                     | `src/data/osmOverlays.js`                                                                                                    | — (browser-direct tiles)                                                                                                     | on view (Cesium tile requests; no polling)                                                                                  |
| Ski Pistes ⛷ (`ski-pistes`)          | OpenSnowMap piste raster tiles (keyless; CC BY-SA tiles, OSM data ODbL; no bulk download)                                                                                                                                                                                        | `src/data/osmOverlays.js`                                                                                                    | — (browser-direct tiles)                                                                                                     | on view (Cesium tile requests; no polling)                                                                                  |
| Fire Perimeters 🔥                   | NIFC WFIGS current interagency perimeters (keyless, paged past the 2000-record cap); InciWeb catalog + incident page origin and update time checks for verified incident-page links                                                                                              | `src/layers/perimeters/` via `src/app/layers/perimeters.js`                                                                  | `/api/fire-perimeters` + `/api/fire-perimeters/inciweb/*`                                                                    | 5 min (server caches: catalog 1 h; publication 30 min)                                                                      |
| Prohibited & Restricted Airspace 🚫  | FAA Special Use Airspace prohibited (P) and restricted (R) zones (keyless FeatureServer, simplified geometry)                                                                                                                                                                    | `src/layers/droneAirspace/` via `src/app/layers/droneAirspace.js`                                                            | `/api/drone-airspace`                                                                                                        | 1 h (server cache 1 h; stale-on-error)                                                                                      |
| Shipwrecks ⚓ (`shipwrecks`)         | EMODnet Human Activities heritage shipwrecks (European waters, keyless WFS, CC BY 4.0) and Wikidata (notable wrecks worldwide, keyless, CC0)                                                                                                                                     | `src/layers/shipwrecks/` via `src/app/layers/shipwrecks.js`                                                                  | `/api/shipwrecks`                                                                                                            | 6 h page check; server refresh once a day (stale-on-error up to 7 days)                                                     |
| News ◆ (`news`)                      | The last 24 h of reports in two sections, Conflicts and Local, with hotspots, outlines and disputed areas: from a news server (`GEV_NEWS_ORIGIN`), else Core's own reading of GDELT 2.0 events (no key), Liveuamap (`LIVEUAMAP_API_KEY`) and World News API (`WORLDNEWSAPI_KEY`) | `src/layers/news/`; panel `src/ui/newsPanel.js`, `src/ui/news/`; server `server/providers/news.js`, `server/providers/news/` | `/api/news/hotspots`, `/api/news/feed`, `/api/news/outline` (forwarded to `GEV_NEWS_ORIGIN` when set, else answered by Core) | 2 min map refresh; Local re-read when the camera settles 0.8 s in a new half-degree cell below 3,000 km                     |
| Wildlife Sightings 🦉                | iNaturalist wildlife observed within 48 h (whales 7 d), per view; Acartia Salish Sea marine mammal coverage (keyless)                                                                                                                                                            | `src/layers/wildlifeSightings/` via `src/app/layers/wildlifeSightings.js`                                                    | `/api/inaturalist/observations`, `/api/inaturalist/grid`, `/api/acartia/sightings`                                           | camera moveEnd (600 ms debounce; enable settles 300 ms) + 5 min (observations 5 / 10 min; tiles 15 min; stale ≤ 1 h / 24 h) |

GNSS Integrity samples a 250 nm circle around the Earth point under the screen
centre. Camera reads debounce for 600 ms with a monotonic 2.5 s minimum gap;
nearby views share whole-degree cache keys, and a minute poll refreshes data.
Counts and bands cover visited views over 30 minutes, including regions now off
screen. Cells are H3 resolution-4 hexagons, gpsjam.org's grid, keyed by their H3
index (`gnssCellKey`) and drawn from `cellToBoundary` (via `h3-js`) as clamped
polygons in one shapes set of the draw port, redrawn only when a cell or band changes; a cell across the
antimeridian is drawn with its longitudes unwrapped around its centre. As on
gpsjam.org there is no minimum aircraft count: every cell with an aircraft is
shown, and the one-aircraft discount is the only small-sample guard.
Non-pickable ground primitives preserve Street Level and perimeter selection. The legend describes a low-accuracy score, not the raw aircraft share;
`getStats().levels` exposes nominal, medium and high counts separately.

Transient source failures keep activation enabled and show unavailable/degraded
health with the next automatic retry. Upstream 429 deadlines are capped at one
hour, with the longest concurrent deadline retained; 5xx, timeout and malformed
responses impose a 15 s server cooldown. Cache hits and shared reads do not spend
upstream admission. Cache age and cooldown use a monotonic clock; observation
age comes from the upstream snapshot and is preserved in the row and voice stats.
Snapshots older than 30 minutes or without a source timestamp are refused.
Disable/destroy cancels pending requests, timers, subscriptions and primitives.

The GEV classifier remains unvalidated; anomalies do not confirm interference.
See [method, provenance and limits](../DATA_SOURCES.md#gnss-integrity), including
MLAT-positioned GPS loss, derived-field exclusions and the NIC 0 exception.
`scripts/qa-gnss.mjs` covers live freshness, bands, built primitives, camera/globe
anchors, recovery, keyboard and mobile states; emergency repainting is covered
by `scripts/qa-emergency-squawk.mjs`. Both accept `--timeout-ms` for slow boot.

Fire Perimeters uses capped, timed server reads with stale-on-error caching and a per-client limit. A stale snapshot is served for at most 24 hours; the layer row then reads STALE, dated by that snapshot's fetch, and `get_fire_perimeters` returns `stale` and `retrieved_at` with "(data may be stale)" in its summary. Link checks cancel on disable or selection change.

Fire Perimeters draws the fires and burned-area pieces of its source's snapshot. The `getSnapshot` contract is documented in the JSDoc of `createFirePerimetersLayer` (`src/layers/perimeters/index.js`). Pieces are coloured by age at `at` (or now). Areas under 6 hours old are yellow, 6–24 hours orange, and 1–3 days red. Older areas, areas of unknown age and areas dated after `at` are dark red. When every piece has its own `id`, each read compares the pieces by id and changes only those added, removed or moved to another age band. A moved piece is recoloured in the draw sets it is in. A new piece goes where the snapshot's order puts it. After every drawn piece, it goes into the newest set, and a new set starts once the newest holds 8,000 fills or 2,000 lines. Ahead of a drawn piece, it goes into that piece's set, which is then written whole. A snapshot with a piece without an `id`, or with an id repeated within a fire or containing a lone UTF-16 surrogate, is drawn whole. It is redrawn when `revision` changes or a piece moves to another age band, and on every read without a string `revision`. `scripts/qa-perimeters-perf.mjs` times an hourly step of a synthetic peak day (1,000 pieces, 0.8 million vertices) on Cesium. The legend counts fires by `lastGrowthTime` at the moment of the last successful read, matching the map, and shows the source's `note`. A failed read keeps the last picture and the row shows the error. For a snapshot with a past `at`, a card can link only to an InciWeb incident that began by that time. Of several same-name incidents in the fire's state, it links the one that began nearest the fire's discovery. If none of them began by then, or the ones that did failed to load, it links the fire's complex page by the same rule. A page that fails to load is skipped until the fire is selected again or a read finds its card without a link. `analyst_query` counts `ageHours` from `at` too and treats times after `at` as unknown.

WFIGS keeps one current perimeter per fire, so each of its polygons is one piece. Colour shows the age of the perimeter based on `poly_PolygonDateTime`. When that field is empty, the source falls back to `poly_DateCurrent`, which changes with any edit to the record. A time more than 10 minutes ahead of the browser clock counts as unknown, a nearer one as now. The `revision` follows fire ids and `poly_DateCurrent`. For a fire without `poly_DateCurrent`, it follows the mapping time and outline. A piece's `id` is that version (else a hash of the mapping time and outline) and the polygon's place in the perimeter. WFIGS snapshots always have `at: null`. The package's `./layers/perimeters/records` export carries `perimeterAnchorDegrees` and the snapshot helpers without rendering code, so a server or worker stands an incident card where the map does.

The incident card rounds the WFIGS size to whole acres, except under one acre,
where it keeps the reported hundredths: a 0.25-acre fire reads `0.25 ac`, not
`0 ac`.

Prohibited & Restricted Airspace is off by default (share-link token `8`) and sits in
Infrastructure. The proxy pages `TYPE_CODE IN ('P','R')` from the FAA SUA
FeatureServer, caps the body, and reuses a one-hour snapshot, serving the last
good payload as stale for at most 24 hours when a refresh fails; the layer row
then reads STALE, dated by that snapshot's fetch. An answer with no valid zone, or
paging that ends while the service still flags more records, counts as a
failed refresh. Client-supplied URLs are ignored. The route uses the keyless
same-site checks: a cross-site browser request gets `403` before it spends the
per-client quota or starts a refresh, and the app still works behind a reverse
proxy.
Polygons keep holes; pick ownership is deliberately unregistered so sibling
cards still work over a zone. The row legend and selected card state that the
layer is informational only and not a substitute for B4UFLY / LAANC.

Street Level is a docked, collapsible left-rail panel (`#street-level-panel`,
layer token `0`, option owner `street-level`, panel `ui` token `t`) that starts
collapsed. It opens itself only when the user, voice or a tool switches the
layer on or a photo opens, never on a restore, and those opens are not stored.
Like the iD editor's photo overlay, it has one chip per registered provider,
shared 360°/flat and captured-since filters (relative days, so a link keeps its
meaning), one viewer host and one on-globe credit per active provider. Each
provider draws in one colour (`PROVIDER_COLORS` in
`src/layers/streetLevel/policy.js`); 360° cones are rings and the selected
sequence is GEV cyan. Share options: `m` (Mapillary), `r` (the other providers' switches by id,
e.g. `google-1` for Street View), `p` (`a`/`p`/`f` panoramas), `s` (since, days). Mapillary, Google
Street View, KartaView and Panoramax are registered. Without
`MAPILLARY_CLIENT_TOKEN` (and no Graph proxy) Street Level starts on the first
keyless provider (KartaView), including a restored "Mapillary on" unless the link
switches the keyless providers off; filter-only updates never change the source.

Line coverage accepts a provider’s numeric `zoomFor` result or its legacy
`{zoom, kind}` shape. Overview levels and invalid zooms show the zoom-in hint
instead of silently requesting no tiles.

Coverage is z11–14 sequence lines below 60 km; above that nothing is drawn and
the panel says to zoom in. Tiles come from the visible ground within range of
the camera, nearest first, at most 9 (the halves of a view across
the date line count a shared tile once). Lines are draped
`GroundPolylinePrimitive`s (`ClassificationType.BOTH`), so they follow terrain
and Google 3D tiles alike; cones and the photo marker are ground-clamped
billboards with a horizon cull. When Mapillary is lit without `MAPILLARY_CLIENT_TOKEN` the panel
reads KEY REQUIRED, says which key to add and disables the filters; a rejected
key reads KEY REJECTED and stops tile requests until the layer goes off; a 429
pauses them for its Retry-After.

The server proxy (`server/providers/mapillary.js`) adds the token to
coverage-tile requests (the browser holds it too, for MapillaryJS and the Graph
API), serves only z11–14 coverage, refuses upstream redirects, strips the
unused `image` layer from z14 tiles (12 MB → ~80 KB), shares one upstream
fetch between concurrent requests for a tile, runs at most six at once
(cancelling those every client has left) and keeps tiles in memory for 24 h
(a body too big to be a trimmed tile is served but not kept). While Mapillary
rate-limits, the proxy answers 429 itself until the Retry-After (seconds or an
HTTP date, at most 10 minutes) is over, so the rest of a view does not go on
asking.

The header pill is the layer switch. Lighting a chip swaps the source;
clicking the lit chip turns the layer off. A chip without a usable key
explains the key instead of switching, and the other chips keep switching.
Lit off its map stack, a provider leaves the panel saying which map it
needs. When the switched-on providers lack
their keys but a switched-off one would draw with a key already set (no
Mapillary token, Street View on Google 3D with a Google key), the layer
reports it (`keyAlternatives`), and the panel's KEY REQUIRED, its coverage
line and the layer row's tooltip say to light it. The
viewer sits under the header with EXPAND, FIT/FILL and close above the
image. SINCE is a stepped slider whose readout names the cut-off date.
The viewer caption's bearing wraps after rounding to whole degrees, so a view
facing 359.5° or more reads `0°` rather than `360°`.

MapillaryJS loads on the first photo. Opening one frames it with a single
camera flight through the application's deferred navigation (`begin` /
`reassert`): it releases tracking, is skipped
if newer navigation took the camera while the photo loaded; closing the photo
cancels it. EXPAND is the browser's Fullscreen API on the viewer element; on
iPhone, which has no element fullscreen, the viewer opens as a top-layer
popover instead (hidden where neither API exists). Recording take an expanded photo out of full screen. At phone width the
viewer height comes from the rail band so the whole photo fits.

Providers implement the contract in `src/layers/streetLevel/registry.js`. The
core routes clicks by pick prefix, swaps viewer adapters in the one host,
manages each provider's credit and fans the filter out to every provider. To
add a provider: implement the definition, register it in
`src/app/layers/streetLevel.js` and add its modules to
`scripts/package-boundaries.json`; its share switch travels in `r` by id.
A provider with line coverage builds it on `lineCoverage.js` (camera-driven
XYZ tiles near the ground, draped, the selected sequence drawn again over
them) and its cones
on `sequenceCones.js`, passing its tile fetch, zoom ladder, colours and pick
prefixes; Mapillary, KartaView and Panoramax all do. With providers on different keys the
layer's `requiresKeyId` is null and each chip reports its own key.

Google Street View (`providers/google/`) runs on the Maps JavaScript API with
the browser `GOOGLE_MAPS_API_KEY`, which needs that API enabled; it is loaded
on first use (`mapsLoader.js`, CSP `script-src https://maps.googleapis.com`).
Its chip starts off (`defaultOn: false`; a link without its switch keeps it off) because every
panorama load is billed to the key. Google's terms forbid Street View beside
non-Google maps, so the provider declares `requiresMapStack: 'photoreal'`:
off Google 3D it does not appear at all (no chip, globe
credit, layer source or button, and Google's script is not loaded), lookups
and opens skip it, and leaving Google 3D closes its panorama; the share
option keeps the user's choice for when Google 3D returns. Google offers no coverage layer
for other maps, so it draws none: with it on, a click on the map itself
(`scenePick.isSurfacePick`: nothing picked or Google 3D tile content, so a
Mapillary line under the pointer wins; no tool holding the pointer; camera
below 3 km) opens its nearest Google-collected outdoor panorama within 50 m
and leaves the camera where it is (`groundClick.js`). Higher up the hint
says to zoom in. **OPEN STREET VIEW** beside that hint (`#sl-nearest-btn`)
does the same at the view centre, so Street View needs no pointer; it is
disabled until the camera is at street zoom (and aimed at the sky, it opens
nothing and says to aim at a street). One provider is lit at a time:
`setProviderEnabled(id, true)` darkens the others, a chip click sends every
switch in one update so the share link records the swap, and params that
light several keep the one already on, else the first in chip order
(`litByParams`; reapplying them never flips). Mapillary, free, is lit by
default. The chip reads GOOGLE STREET VIEW, and an open panorama's globe
marker is a Google-blue view cone (`marker: {kind: 'view-cone'}`) in place
of GEV's amber pin. Its
panoramas are all 360° and it draws no coverage, so it declares `filters: []`
(a provider's `filters` default to both `pano` and `since`): lookups ignore
the IMAGERY and SINCE filters, and the panel hides each filter row no lit provider
honours (`filterControls`). The viewer is Google's `StreetViewPanorama` in its own
element in the viewer host, without Google's fullscreen, close and address
controls (the address goes in the caption); a pose goes out at once and
again when the panorama's month, photographer and address arrive (one
successful lookup per panorama per session, seeded by the nearest lookup;
a details lookup that fails or takes over ten seconds waits five seconds
before a view event can retry, and an unmount drops lookups in flight). Opening
another panorama settles the previous open before registering its wait; closing
then releases the current wait immediately. A details lookup released while its
service loads makes no panorama request after that service becomes available. A key
Google refuses (`gm_authFailure`: the API not enabled, a referrer it does
not allow, billing off) reads KEY REJECTED and fails a pending open at
once; a lookup or open Google never answers fails after 10 or 20 s. In CI
(no Google key, no Google 3D) the gate checks that nothing of Street View
shows off Google 3D, even switched on by a share link; the click and button
step skips as `no Google key`.

KartaView (`providers/kartaview/`) is keyless and browser-side: CORS is open
on `api.kartaview.org` (the documented `api.openstreetcam.org` answers but
serves empty tiles), `cdn.kartaview.org` and `storage*.openstreetcam.org`.
Its chip starts off. Coverage comes from z14 JSON tiles below 2.5 km above
ground and z13 up to 6 km (lower zooms take seconds per tile; z10 does not
answer), so higher up the hint says to zoom in, and an empty view says there
are no KartaView photos in it. A tile's lines are OSM way segments with
photos and carry no sequence, date or projection, so `decode.js` chains
segments that meet end to start (about four times fewer lines; linear time,
at most 20,000 segments a tile and 5,000 points a line), they are
drawn as `kv:line:<z/x/y/n>`, up to 1,600 per tile, and never highlighted, and the
provider declares `filters: ['pano', 'since']` and `coverageLabel` ("N
streets in view · click a line for its nearest photo"). KartaView filters
coverage only in its PNG tiles (`/sequence/tiles/{x}/{y}/{z}.png?fieldOfView=360|plane&startDate=YYYY-MM-DD`;
its JSON, GeoJSON and jsoncanvas tiles come back empty once a filter is
asked for), so a filtered tile is drawn from the cached JSON segments that
lie on the filtered PNG's drawn pixels (`maskedSegments`: at least half the
points sampled every 2 px have a drawn pixel within one).
A filter change reloads the lines (`lineCoverage.reload`), keeps the JSON segments, and caches masks per
filter and tile. A dense filtered PNG can take KartaView over a minute the
first time (it answers 504 at 60 s and keeps drawing), so a timeout or 5xx is
asked again 4 s later, four tries in all; then the panel says it did not
filter the area in time. KartaView's `startDate` is the upload date (its
server filters by nothing else), so SINCE goes by upload date throughout,
the cut-off taken as its UTC day (`passesKartaViewFilter`): the nearest
lookup asks the photo API for the projection (`SPHERE`/`PLANE`; it ignores
`fieldOfView`) and upload date and checks each answer the same way (when
photos are near but none passes, the panel says so), and the cones pass on
each photo's projection and upload date. The provider declares
`sinceBasis: 'upload'`, so while it is lit the panel shows "(by
upload date)" beside the SINCE value, as ANY DATE (by upload date) (`sinceNote` in the UI state). Tiles come uncompressed and
uncacheable, so the last 24 decoded tiles are kept for 10 minutes while
KartaView is lit (`createTileCache`, dropped when it is switched off); one
that does not answer in 20 s is asked once more, and one that is not a line
list is not cached. A click on a line reaches
`handlePick(id, {groundPoint})`, and the provider asks the core
(`actions.openNearest`) for its nearest showable photo within 50 m, without
framing: many photos are archived (their file answers 409, while a HEAD says 200) or have no file, so the six nearest are probed at once with a GET cut
off at the headers, and where all are gone the panel says KartaView's photos
there are archived. Only a definite answer (403/404/409/410, or 200) is
remembered; a storage timeout or 5xx is asked again. The open photo's
sequence draws as cones from the 250-photo page holding it
(`/2.0/sequence/{id}/photos`); the panel counts the drive's own photos
(`countActivePhotos`, asked once per sequence). The camera direction (the
marker, cones and a panorama's centre) is the direction of travel
to the next photo a few metres on (`assignCourses`): KartaView is dashcam
imagery, while its `heading` is the device compass, which reads 0 for whole
drives without one and can sit a steady 110° off inside a car. Until the
drive's page arrives the compass stands in (0 counts as unknown), and the
pose is sent again once the course is known. The open photo's marker is a
purple view cone (`marker: {kind: 'view-cone'}`), as Street View's is blue. Pages follow photo ids, which only roughly
follow the index, so the page is found by search (both ways, halving past the
end when many photos were deleted), a neighbour page joins within 12 photos
of an edge, and the cones re-centre whenever a photo of the selected sequence
opens on another page. ‹ › (and ← →) open through the core without framing,
step on from the photo already on its way, skip archived photos, and disable
up front at the ends. `api.kartaview.org` speaks HTTP/1.1, so of the
browser's six connections to it tiles take three, lookups two and pages one
(newest first), and a lookup never waits behind tiles; the photo API answers
429 to more than about three requests at once, so a 429 is retried with
backoff (at most 10 s), and a lookup gets 8 s, then 15 s once more (KartaView
sometimes sits on a lookup for 11 s and answers the same one in 3 s); a
request that could not be made at all (no network, CORS) says so and is not
repeated. Answers
are read with a running byte count and cut off past 16 MB (KartaView sends
them chunked, without a length). Photo URLs are built from
`storage` and `filepath*`: the API's `fileurl*` always name storage1, where
photos stored elsewhere 404, and a `fileurl*` fallback must itself be an
https storage host. The viewer (`viewer.js`) shows a flat photo at 1,280 px,
then 2,560 px, from the image proxy (`pr:sharp/rs:fit:W:H/<base64url>`),
with KartaView's own 1,280 px file as the fallback, and a 360° photo's
equirectangular `wrapped_proc` image (13,000 px wide upstream) resized to
1,024 px, then 2,048 (docked) or 4,096 px (expanded, or once the viewer
grows), decoded off the main thread into an ImageBitmap and uploaded as RGBA
(about 90 ms → 15 ms for 4,096 px on a phone-class CPU), on `panorama.js`, a
single-triangle WebGL renderer (image centre = the camera heading; drag,
pinch, wheel, Shift+← →, ↑ ↓, + −; the canvas re-measures every frame; a
closed viewer keeps a 1×1 texture). Without WebGL, or if the proxy fails
within 15 s, a 360° photo shows its front view. A lost context draws the
photo again on a new canvas (a lost canvas only gives back its lost
context), through the core and facing where the user was looking; a newer
photo that was opening is drawn on the new canvas instead. FIT / FILL hide
for panoramas (`supportsRenderModes`). The
caption has no place name (KartaView's is where the drive began) and links to
the full-size photo through the image proxy, since kartaview.org's photo
pages fail for signed-out visitors. The viewer itself is `photoViewer.js`,
shared with Panoramax: each provider hands it a `PhotoSources` table (first
and sharper flat and panorama URLs, and the caption fields). It builds no
element: it presents the viewer through the layer's
`subscribePhotoViewer()`, which the application shell publishes to the
`gev-street-level-photo` store, and `StreetLevelPhotoViewer` draws it in the
viewer host and hands back the canvas the panorama is drawn on (a fresh one
after a lost context). Each mount and each canvas has a key of its own, so
a viewer never draws on another one's elements, and of two viewers
mounting at once only the later one is drawn (`photoViewers.js`): the
earlier one's mount closes. A view may draw at once or later; what it
reads (`mountKey`, `actions.supersede()`) is `ViewerAdapter.subscribeView`
in `registry.js`. Without a subscribed view these photos cannot open.

Panoramax (`providers/panoramax/`) is keyless and browser-side: the
meta-catalogue `api.panoramax.xyz` (CORS open) federates every instance, and
each picture is served by the instance holding it (OpenStreetMap France,
IGN, MapComplete…; IGN's redirect to its OVH object storage). Its chip
(orange, `#ff6f00`, Panoramax's own) starts off. Coverage comes from its
vector tiles (`/api/map/{z}/{x}/{y}.mvt`, an hour's HTTP cache): sequence
lines from z14 below 1.8 km above ground, z13 to 5 km, z12 to 12 km, z11
to 30 km and z10 to 60 km, as Mapillary's (a dense z10 tile over Paris is
~2.1 MB and 8,600 sequences, 750,000 points). `decode.js` simplifies each
line (Douglas–Peucker to the segment, 4 units of a 4,096 tile: about a
pixel where it is drawn, 6–10% of a GPS track's points), and the tiles in
view draw their longest lines within 90,000 points (`maxPoints`,
`keepOrder`), split evenly between the tiles in view (10,000 points
each). Every point becomes ~8 ground-line vertices:
unsimplified, the lines hang the tab. Decoded tiles are kept while the
provider is on (16, ten minutes, `tileCache.js`, shared with KartaView).
Above 60 km nothing is drawn and the panel says to zoom in.
A tile decodes in slices of about 8 ms, the page getting a turn between
them (a 2 MB z10 tile is ~200 ms of work). A busy API (429/503) holds the
tiles back for its Retry-After, which the browser cannot read here (the API
exposes no headers), so the wait doubles from 5 s to 5 minutes until it
answers; an answer may take as long as it keeps arriving (silent for 15 s
is given up), so a slow link still gets its megabyte tiles. Both
filters apply: lines carry their day and camera type. A click on a
line asks the core (`actions.openNearest`) for that sequence's picture
nearest the click, within the camera height / 100 (50–400 m: from high up
a click lands well off a line), without framing, then any sequence's within
50 m. Each lookup is two searches side by side, ranked by distance in the
browser: `place_position` (nearest first, but even at
`place_fov_tolerance=180` it leaves out pictures looking away from the
point) and a bounding box (those too, roughly nearest first, so 20 are
asked for: ~60 kB, against ~600 kB for 100); the filters go to both (`filter=field_of_view=360`, `datetime=<since>/..`). A line is dated
by its sequence's first day, so a sequence still growing can hide under
SINCE; a line with no camera type or day stays drawn. Lines keep the
decoded longest-first order under the per-tile cap (`keepOrder`). Once the picture is on screen
its sequence is highlighted and drawn as cones from the z15 tiles around it
(their `pictures` layer, ~110 bytes a picture, against ~7.5 kB for a STAC
item), plus the neighbours within 150 m of an edge, on their own connection
(coverage tiles take three, searches two); each tile's list for the sequence
is kept. The open picture's own tile draws at once and the neighbours join
as they arrive; one that fails is not counted, so a picture opening in it
re-centres the cones there. The cones re-centre when a picture opens outside the tiles
they were drawn from, judged from the moment their load starts, and centre
only on a picture actually shown (never on a lookup that came back after
the user moved on); a lookup nobody waits for any more is stopped. ‹ › follow the picture's own `prev`/`next`
links, so stepping costs one small search per picture. The viewer shows the
2,048 px SD derivative (equirectangular for a 360° picture, decoded at
2,048 × 1,024) and swaps in the HD original only when the viewer is wider
than SD (flat) or, for a panorama, expanded; once, shrunk while it decodes.
When SD fails a flat picture falls back to the thumbnail, and to the
original only in the expanded viewer. Every download of a photo, first or
sharper, stops when another opens or the viewer closes. Originals wider than
8,192 px are never fetched; a file's header (JPEG, PNG, WebP, GIF) is read
before it decodes, and one declaring more than 64 MP or 16,384 px a side
is refused undecoded, as is an `<img>` that decodes larger and any file
over 48 MB. The caption names every
producer (an uploading app and its photographer; never an account named by
an email address), or else the instance holding the picture ("via
panoramax.ign.fr"), and the picture's licence (CC BY-SA 4.0, Licence
Ouverte 2.0…; StreetPose `license`), and links to the picture in the
Panoramax viewer. Esc anywhere in the docked viewer clears the selected
sequence before the panel can take it (KartaView too). After a GPU reset
the viewer draws the same picture again itself (`onReopen`), leaving the
core's lookups alone. The MCP globe panel allows the meta-catalogue and the
three biggest instances; a picture on another instance shows only in the
app.

**"Show me X on Street View."** `show_street_level` (voice and typed;
`src/voice/gevActions.js`) is one call whose stages fail separately
(`location`, `view`, `map`, `provider`, `layer`, `key`, `imagery`):

- **Key first.** A keyless source explains itself and changes nothing, as a
  chip does.
- **Place.** A name, coordinates, a pointed spot or a numbered item: it flies
  there at street framing and waits for arrival. With no place it looks at the
  ground under the screen centre, as OPEN does (`aim: 'screen-centre'`,
  `armed: false`: sky refuses, and a link's armed point is not used and is kept
  until a photo opens). Coordinates off the globe are refused.
- **Map and source.** It switches to the map the source needs (Google Street
  View: Google 3D), lights the source through `setLayerParams`, one at a time
  and kept like a chip click (origin `voice`; a link runs the action with
  origin `programmatic`, so it never writes the recipient's saved layer state),
  turns the layer on and calls `openNearest`. `provider` is `google` for
  "Street View", `mapillary`, `kartaview` or `panoramax` by name, else the lit
  source.
- **Hidden panel.** Recording or scene playback end it at
  `view`, before the flight and after every await; embed mode's panel suppression
  is exempt, since the photo is lifted over the globe.
- **Superseded.** After every await (flight, map switch, layer on, lookup) a
  newer turn, a shell navigation stamp (`_navigationGeneration`, re-taken where
  its own flight lands) or a press or wheel on the globe stops it
  (`superseded: true`). The same checks run before a found photo loads
  (`proceed`), so nothing billed loads for a request that was given up. A
  lookup given up leaves the panel as it was when the request kept the photo's
  source; one that had switched the source off closes that source's photo with
  it. A photo that opened after either is closed again.
- **Replacing a photo.** An open photo stays up while the new request looks
  (`openNearest` `replace: true`; the viewer is replaced, not closed, so EXPAND
  stays, also across sources through `holdViewer`, which holds only the action's
  own switch-off of the photo's source: a source switched by hand meanwhile
  still stops the load) and closes if nothing opens, so a place with no imagery
  shows its own error; a link that only arms closes it at once. A replacement
  from another source drops the old photo's details, and the request's error or
  armed OPEN outlives the old viewer. A replacement stops a playing Mapillary
  sequence.
- **Outcome.** `noImagery` marks an empty result, `imageryError` a source or
  viewer failure and `aim: 'sky'` a sky centre (from `street.nearestOutcome`);
  an empty result names a narrowing 360°/flat or SINCE filter the source
  honours, as `filter`. Every photo the action opens reveals the panel, also
  one the user had collapsed.
- **Search.** A source without a coverage layer searches up to 250 m
  (`NEAREST_RADIUS_MAX_M`; Google honours it); clicks keep 50 m. Mapillary
  asks for 100 photos within 50 m, its API's most (the API returns them
  unordered and cuts at the limit), and gives up after 12 s, body included
  (`NEAREST_TIMEOUT_MS`).
- **Phone.** The panel sits in the Cameras tab sheet: a photo that opens, or a
  link that arms, opens the sheet and scrolls the panel into view
  (`revealPanel`, which does nothing above 720px).

The layer also exposes `requiredMapStack(id)` and `providerStatus(id)` for
callers that decide before the panel lists a source, and `holdViewer()`. A
caller's abort is honoured through the viewer's mount and
load, and only the lookup that still owns the panel changes its spinner or
error.

Views carry the request as `street_level` (`src/view/index.js`): a source and
a point, which defaults to where the camera looks (below 20 km, at a pitch
steeper than -5° and within 10 km ahead; else the camera's own point); half a
point is not mixed with the camera's: both coordinates come from that default. A `google` source brings `map: photoreal` and refuses
another map; `street_level` does not combine with `follow`.
`show_in_gods_eye_view`, and the embedded app for a posted view with no
point, measure the view's altitude from the terrain under the camera
(`groundedLookAt` with the terrain heights service) before taking the look-at
point, and keep the view's own estimate without a terrain answer (the embedded
app waits 2 s for one). Links carry
`sl=<source>,<lat>,<lon>`; the globe panel applies views through the action,
and a plain link runs it once restored (one shot: the rewritten hash drops
`sl`). A link that follows an entity ignores `sl`.

- **Billing gate.** A plain link never loads a photo from a source that bills
  every load (`billedPerImage`; Google): the action runs with
  `autoOpen: false` and arms the layer (`armNearest`: the link's point and
  radius, for the next OPEN press only, and only while the ground under the
  screen centre is within 1 km of it (`ARMED_REACH_M`) or cannot be picked; a
  sky centre refuses; any other lookup, open, close, disable, the source
  switched off or its map leaving drops it), opens the panel and shows a toast
  pointing at OPEN GOOGLE STREET VIEW. A link whose source has no working
  key here changes nothing and says so in a toast (not in a frame).
- **Who may open.** Posted views, and the panel page's own link (inline embed)
  for a tool result issued in the last 5 minutes, open the photo:
  `show_in_gods_eye_view` stamps a street-level result `issued_at`, every
  `gev:view` the panel posts carries `fresh`, and the inline app applies a
  view without it with `autoOpen: false` (a framing page's posted views still
  open). `?embed=1` on a published link only arms, without the panel nudge or
  toast.
- **Who owns the camera.** A link's photo step is skipped when a newer link
  superseded its restore, when its restore flight never landed
  (`share.camera !== 'applied'`: the visitor dragged or searched), or after
  any navigation since the generation that flight owned (`navigationToken` on
  the settled result), also while its layers still load. A link pasted into
  the open tab runs its step after its restore settles
  (`gev:share-navigation-restore-settled`).
- **Embed.** The rail is hidden, so an open photo moves to an overlay on the
  globe (`sl-viewer-wrap-embed`) and back when it closes; Esc closes it (in
  full screen, Esc leaves full screen first). EXPAND stays under embed mode's
  recording and scene playback hide the overlay. Loading
  errors render inside the overlay, and inside the viewer while EXPAND is on.
  A posted view whose photo step fails before the imagery stage closes the
  earlier photo before its camera flies; one the user overtook (a click on the
  map, a newer request) leaves their photo and camera alone; one that found a
  photo it could not load keeps that error.

Street Level has two browser gates. `npm run qa:street-level -- --url <server>`
runs against real Mapillary and needs `MAPILLARY_CLIENT_TOKEN`. `npm run
qa:street-level:fixtures -- --url <server>` answers every Mapillary request
from fixtures (`providers/mapillary/coverageFixture.mjs`,
`scripts/fixtures/street-level/`), and KartaView's and Panoramax's too, so it
needs no network. It opens and closes a photo from Mapillary, KartaView and
Panoramax; stepping, EXPAND, FIT/FILL, the filters and Street View stay with
the unit tests. CI runs the fixture gate against a production build served by `vite preview` with a dummy token.

Directions is a keyless front end to the routing the voice agent already
uses. Its row chips are the whole interface: DRIVE / WALK / BIKE pick the
profile; SET A and SET B arm the next globe click (Escape or a second press
cancels), placing clamped A/B markers; with both placed the layer requests
`/api/route?…&steps=1`, drapes the geometry as a `ClassificationType.BOTH`
ground polyline with the annotation renderer's flowing-dash material (so it
reads on the keyless terrain globe and on 3D tiles alike), and drops one white
point primitive per intermediate maneuver. Those dots are anchored on the
shared ground floor (`cachedGroundFloor` — the rendered mesh cell on the
photoreal stack, the Re:Earth DEM cell on the keyless terrain stacks) and stay
hidden until their cell answers, so a route through Denver is not marked a
kilometre and a half below the city. Clicking a dot opens a protected
shared-host card with the instruction, the leg after it, and the next
instruction; Escape or a click on empty globe clears it. Below the chips the
row lists the turns in order — distance and instruction per step, each one a
button a keyboard can reach; clicking one opens that maneuver's card once its
ground cell has resolved, and the step the camera is on is highlighted and
scrolled into view during FLY. SWAP
reverses the endpoints and reroutes; changing the mode reroutes; CLEAR removes
everything. The row meta reads `OSM routing · 21 km · 25 min · Drive`; while
routing it shows `Routing…`, and a router miss reads
`No route found between A and B` — the layer never substitutes a straight line.
The layer holds continuous render only while a route is drawn (the dashes
animate). Disable clears all state.

At the metre/kilometre boundary, route distance labels use the rounded
ten-metre value to select the unit, switching to kilometres at 995 metres;
a 996-metre leg displays as `1.0 km` rather than `1000 m`. Whole kilometres
start where the label would round to 10.0 km, so a 9.96 km route displays as
`10 km` rather than `10.0 km`.

**Keys needed: none.** Directions works on a keyless boot, and the layer is off
until the operator turns it on.

**Context behavior.** Directions is not a Context layer: Contacts does not
read it, depend on it, or list it as a companion. It is therefore one of the
layers the exclusive Contacts mode switches off on entry
(`_clearLayersOutsideContextMode`) and restores on exit, like every other
non-participating layer — the route and both endpoints are cleared with it, and
placing them again is the way back.

**Clicks and the camera.** Arming SET A or SET B claims the shared pointer
(`src/data/inputOwnership.js`) as owner `directions` and keeps the lease it is
given; re-arming for the other endpoint reuses that lease rather than asking
for a second claim, and every release names the lease, so a superseded instance
can never free the claim its replacement holds. The claim is held until
the click that uses it has finished being dispatched: the input dispatcher
checks the claim once per click, before any subscriber runs, but DOM canvas
listeners (the evidence cards) still see the same browser event afterwards, so
a claim dropped the instant the endpoint is placed would hand them that click.
It is returned on the next tick after placement, and immediately on cancel, Escape, CLEAR, disable
and destroy. The newest claim takes over: arming takes the pointer from a tool
holding it, which is told and turns itself off, and a newer tool taking it
disarms the layer as Escape would. Maneuver-dot selection is an ordinary ambient handler and yields while any
tool holds the pointer. FLY runs through the UI shell's immediate-navigation
facade — the same camera authority validated voice destinations use — and is
handed the shared ground-floor read and corridor warm, so the dolly does not
fly a mountain corridor at sea level. A reroute (SWAP, or a profile change),
CLEAR, disable and destroy stop the flight _this layer started_ and only that
one: `flyRoute` returns a motion id and `interruptCameraMotionIfActive` refuses
to stop a motion someone else began.

`/api/route` (`server/providers/places/routes.js`) asks OSRM for maneuvers only
when the request does (`steps=1`), so a caller that does not read them — the
voice route annotation, `fly_route` — gets a small response without steps;
a cached response that carries steps still serves those callers their own
shape. Identical requests that are in flight at the same time share one
upstream call. Outbound calls pass a shared gate that spaces them at least one
second apart across every client and profile, which is the rate the routing
service's usage policy states; past a bounded queue the answer is a 429 with a
`Retry-After` rather than a queue that grows until everything times out. The
upstream host is pinned and a redirect is refused rather than followed, and a
rate limit from the routing service is reported as one instead of as "no route
found". Upstream failure statuses except 400 and 429, network failures, and
unreadable, oversized or non-JSON bodies return `502 routing service unavailable`.
Voice hears `Routing service unavailable (HTTP 502)`; Directions shows
`Routing unavailable (HTTP 502)`. OSRM 400 responses or successful responses
without a usable route return "no route found". The 12 s upstream budget includes
queue time: expiry before dispatch returns 429 "routing busy" when the queue slot
opens; expiry during the upstream request returns 502.
`src/data/routeSteps.js` turns OSRM maneuver type / modifier / exit /
road name into one plain-English sentence per decision, folding
`exit roundabout` steps into the roundabout they leave, and caps one route at
200 maneuvers — a route with more is reported as cut off, in the row summary
and as the last line of the list, because the arrival step is among the ones
dropped. A route of exactly 200 is complete, and a roundabout exit after the
200th keeps folding into it.

Directions ramp and exit text uses “on the left/right” only for a bare side;
slight and sharp modifiers read as “slightly/sharply left/right”. Lane instructions
name the left or right lane. The localized page and proxy English stay in sync.

Route duration labels select their unit after rounding seconds, switching to
minutes at 59.5 seconds; a 59.6-second leg displays as `1 min`, rather than `60 s`.

A step's card opens from its dot on the globe or from its line in the list, and
the list covers every step including departure and arrival, which have no dot.
What a card needs is a resolved ground anchor: a step whose ground cell has not
answered yet opens nothing rather than a card hanging at sea level. The cells
are re-read for up to 90 seconds, which outlasts a cold terrain round trip;
reroute, CLEAR and disable cancel that.
Transit is off by default, and share links use token `j`. The movement panel order
places Transit directly after Street Traffic and before Rail. Cameras and
utilities retain their own groups. The layer polls
registered feeds near the camera every 15 seconds, below a 3,000 km altitude
gate. Fifty keyless regions are available: Boston, Austin, Minneapolis–St Paul,
Helsinki, the Netherlands, Norway, South East Queensland, Cairns, Rio de Janeiro
(municipal buses and the Mobi-Rio BRT, two feeds), Szczecin, the Lisbon Metropolitan Area and the city of Lisbon, Prague and Central Bohemia, Warsaw, Kraków (buses and trams, two feeds), Poznań, Gdańsk, Rzeszów, Vilnius, Bucharest, Cluj-Napoca, Iași, Rome, Turin, Venice (buses and waterbuses, two feeds), Bordeaux, Montpellier, Rouen, Toulon, Le Havre, Tours, Málaga, Sendai, Johor Bahru, Kota Bharu, Adelaide, Atlanta, Denver, Edmonton, Halifax, Victoria, and nine in
Ontario — Toronto (TTC surface vehicles; the subway publishes no
positions), MiWay, Hamilton HSR, Durham Region, YRT/Viva, Guelph,
Burlington, Barrie and Kingston. Mode silhouettes
identify buses, trolleybuses, trams, cable cars, subways, monorails, trains,
funiculars, gondolas (aerial lifts), ferries and unclassified vehicles.

A vehicle's mode comes from, in order: the feed's fleet-number hint
(`vehicleMode`, which knows a bus standing in on a streetcar route); the feed's
correction for a route its own routes.txt mistypes (`routeCorrections`: Le
Havre's funicular `8-FUNI`, which LiA's routes.txt types as a bus); the GTFS
`route_type` of its route, when its record carries one as `routeType` (basic
0–12 or extended 100–1799, each extended type taken as the basic mode it is a
kind of: 200 coach is a bus, 101 high-speed is rail, 405 is a monorail); the
feed's route-id hint (`routeMode`); and the feed's default (`transitModeFor`,
`src/data/transitFeeds.js`). The GTFS-Realtime decoder carries no route type, so
a record from the bundled proxy is classified by the hints alone. Route hints
read from each operator's routes.txt cover Prague's trolleybus lines and Petřín
funicular, and Bucharest, Cluj-Napoca and Turin's trams, trolleybuses and metro
lines (and Turin's Sassi–Superga rack tramway, typed a funicular in its
routes.txt). Route-id hints also cover TransLink's rail, Gold Coast light rail
and ferries, and Adelaide Metro's trains, trams and SeaLink ferry; their other
routes stay buses by default. Le Havre's funicular is a correction, not read from routes.txt: its
route hint and its correction both say funicular. Vilnius publishes no route ids in its positions, so
its trolleybuses read as buses. TransLink labels drop the GTFS version and
Cairns's `C` prefix (`C123-33` reads as route 123). Retained history classifies
its epochs the same way, so a trail joins the live vehicle.

Retained transit history uses the same outlier quarantine as live observations and
preserves the active live bracket. Rejected reports do not publish route or mode
changes to sprites, cards or detection text.

**Timestamp playback.** Vehicles play between reports at 1× or hold while
waiting for the next report. The display delay adapts within 25–120 seconds;
late updates do not make a vehicle accelerate. A short reported crawl still
plays between fixes. Stationary segments schedule a wake at the next motion
boundary. Motion wording and orientation come from the displayed segment;
underflow says “Waiting for update,” and stale reports override confident
motion wording. Reported speed and stop status remain explicitly labelled as
reports. Duplicate timestamps and implausible observations cannot create a
zero-duration journey or immediately relocate a visible vehicle.

**Selected history.** Selecting one vehicle draws its available recent path,
clipped to the displayed time. The browser retains up to 15 minutes and 128
fixes per vehicle, under a global 32 MiB history budget. Capacity pressure may
shorten that history. Only the selected vehicle has a trail: completed segments
are batched primitives, and a small moving head ends at the marker. Trail
geometry is bounded to 640 prepared vertices, prioritizing the active corridor
and shortening the oldest geometry first. Active and future marker corridors
retain their own 640-vertex budget; long report intervals use coarser subdivisions
than 25 m instead of dropping an admitted vehicle. Supported scenes use ground polylines
classified against both terrain and 3D tiles, including after map-stack changes,
with per-segment age colours. History changes rebuild the body. The head is one
short draped corridor, clipped to displayed time by a material uniform; only
subdivision crossings rebuild it. Ordinary frames upload no head geometry.
Without ground-polyline support, ordinary primitives retain a mode-coloured
0.55-alpha depth-fail path, including the head, without dimming it to near-black.
Instance attribute updates write back the same typed array returned by Cesium;
its getters return copies, so reading a second time discards a visibility or colour edit.
Normal instance colours follow the age ramp once per display second or style change. Subdivision crossings update only changed visibility
attributes. Deselecting releases selection geometry; marker paths retain only
active and future corridors.

MBTA history is also retained in the running proxy: up to 15 minutes and 128
observations per vehicle, with a 16 MiB feed limit and 64 MiB process limit.
`GET /api/transit/trail/mbta/<encodedVehicle>` reads only observations already
received by this process; it never contacts the operator. Selection reads it
once and cancels the request on deselection or disable. Reload can recover
available history while the same server stays running. Restart clears it, and
there is no background collection or promise of complete coverage. Other feeds
remain live-enabled with session-local trails; proxy history is opt-in per feed.
The catalog and source tests pin that distinction and the MBTA / MassDOT credit.
Epoch metadata grows as contexts arrive. Snapshot members are protected during
ingestion, eviction uses receipt-ordered queues, and capacity loss is disclosed
when history is recreated.

**Surface and route limitations.** Heights are aligned to work with Google 3D
tiles. Draped history is prepared on selection even while marker floors are unresolved;
Cesium resolves its surface. Without ground-polyline support, unknown historical
surfaces leave gaps. A selected body follows layer enablement and vehicle existence,
so an off-screen head does not hide an on-screen tail. Sparse reports can
cut across corners; these paths are not surveyed route geometry. Subway markers
are projected to street level because the feed does not provide depth, and the
selected card explains that choice. Actual street-level views still require
visual inspection.

**Appearance.** Fleet frames are 20 px, growing to 30 px on selection.
Source rasters are 48/96 px before padding, with 1/1.5 px external halos.
Course-known vehicles use a directional front; unknown course uses a symmetric
outline until a course arrives. Cache size is bounded by mode, size and heading
availability. Mode colours are bus `#5EF08A`, trolleybus `#B6F04A`, tram
`#FFC24A`, cable car `#FF8F4A`, subway `#FF4538`, monorail `#FF6FB8`,
rail `#D9A6FF`, funicular `#E8C98A`, gondola `#7FA8FF`, ferry `#5FD6FF`
and unknown `#D8DDE5`. Selection retains the mode colour. Transit brackets
use a 1.25 px mode-colour stroke over 3.25 px dark backing. Selected trails
use a 3 px mode-colour core over 5 px backing. Alpha fades from 0.80 at
the head to 0.45 at two minutes, 0.20 at ten and 0.08 at fifteen.

**Cards and DETECT.** The card presents route, mode/operator, displayed motion,
display delay and newest-report age, reported speed/stop, vehicle ID, and
available trail duration. Report age is rounded to whole seconds and stays in seconds while that rounded
count is below 90; otherwise it shows completed minutes calculated from the
rounded second count. The reported heading wraps after rounding to whole
degrees, so a bearing of 359.5° or more reads `hdg 0°` rather than `hdg 360°`.
Its anchor follows the rendered marker; text is
checked at 4 Hz and published when it changes. DETECT labels retain route,
mode and motion, with the selected label suppressed beside its fuller card.
Candidate membership changes on revisions, coalesced at 4 Hz; paints read
cached contacts and strings. Marker migration explicitly updates cached
position references. Freshness and delay use the shared sample’s anchored clock;
newest bearings are explicitly labelled as reports. Rejected fixes cannot alter
lag reservoirs or the target delay. Returning from a hidden tab explicitly
synchronizes visible playback before its next frame.

Playback reserves numeric scratch before the first sample, including unknown
heights, and reuses caller-owned sample and segment storage.

**Scene work.** Stationary and animated vehicles are two draw-port icon sets
(`transit:<n>:still` and `transit:<n>:moving`), made at adjacent draw orders
from the sprite order (`spriteDrawOrder`), in the retained sprite ordering. Each marker
is a plain record (position, show, image, size, colour, rotation); a frame
writes the changed ones to their set in one batched upsert, markers taken out
in one task go in one removal, and a marker that starts or stops moving moves
between the sets. The renderer moves and turns an icon without restyling it.
Rotation is computed in screen space through the query port's projection
(`perspectiveCourseRotation`). Clicks read the draw-port hit. The
layer does not reach Cesium: a caller handing it a Cesium viewer,
with no renderer bound, loads the `./render/cesium/unbound` export
once first. Transit listens to the camera port at its own `changed` threshold
(0.05); the port measures each listener separately, so no layer changes
another's camera trigger.
Visibility checks combine the camera port's frustum and the query port's
ellipsoid occlusion at no more than 4 Hz; missing map bounds do not admit the
globe's far side. Whether the globe is the bare ellipsoid is asked of the
height service at the camera's subpoint each time the globe's surface
changes; the answer comes asynchronously, the last one holds until then, and
floors are read again when it flips.
Camera arrivals
rebuild an unprepared or cold marker corridor during that visibility sweep,
adopt a loaded surface, and update both heightPending and surfaceReady diagnostics.
A resolved display sample clears its pending-height gate without waiting for a poll. Frame work
visits moving visible vehicles, up to 64 pending height changes, and the selected
head. Rotation visits visible membership at 5 Hz, with selected rotation per
frame. The transit render hold exists only for visible positional or orientation
animation. Polls, surface completions and trail fades request individual renders.
Disable clears vehicles, detection references, requests, timers and holds;
destruction also releases collections and registrations.

The `scripts/qa-layer-visibility.mjs` gate uses the development-only registration seam and real browser tab visibility to prove periodic work pauses while hidden, explicit refresh still works, resume performs one overdue refresh, and disabled layers stay stopped.

**Acceptance harness.** Run against an already running development server:

```sh
QA_BASE_URL=http://localhost:4305 QA_TAG=keyless node scripts/qa-transit.mjs
```

`QA_BASE_URL=http://localhost:4305 node scripts/qa-transit-recovery.mjs` is the
focused keyless camera-arrival regression. With destination tiles loaded, it
injects nine disclosed moving-bus reports and delays their floor acquisition,
selects the hidden vehicle, then releases the floor and calls camera.setView.
Within two seconds it requires a visible marker, a prepared visible body and
at least six of eight paired off/on trail pixel samples. It uses production
selection, visibility and geometry owners and writes screenshots plus JSON;
it does not establish Google 3D acceptance.

The full run samples completed frames at 1920×1080 CSS pixels, records DPR, and
measures moving fleets of 800 and 3,000 vehicles with 128 fixes each and DETECT
on. Street/metro targets are respectively: transit frame CPU p95 ≤1/4 ms, frame
interval p95 ≤20/25 ms, billboard uploads ≤256 KiB/1 MiB per frame (counted by
`src/render/cesium/uploadProbe.js` for the two marker sets), and retained
heap growth ≤24/48 MiB.
Transit-authored frame allocation is ≤8 KiB/frame at both fleets, attributed
by source stack to `src/layers/transit/**`, `src/data/contactPlayback.js`,
`src/data/contactTrailRenderer.js` and `src/data/transit*.js`. Whole-frame
allocation and its three largest allocators are reported without gating:
Cesium billboard buffer uploads and the shared DETECT painter are outside
this layer's allocation budget. The shared DETECT placement and paint scratch
in `_buildLabelPlacements`, `_materializeCandidate`, `_drawOverlay` and their
cohort/arbiter helpers is not pooled. Heap growth is measured
conservatively as GC-bracketed page growth; allocation sampling includes objects
collected during the interval. These are acceptance budgets, not measured claims
for every machine.

Artifacts in `qa-shots/transit/` include per-budget metrics and allocation
profiles, the Boston Red/741/742/Green-E matrix on measured bright and dark
backgrounds in the fixed normal presentation, selected and restored screenshots, reload recovery, and disable checks. Matrix routes are
scripted fixtures; the separate live-feed/reload checks use actual observations.
The separate Boston live pass uses actual MBTA observations at 120–600 m and
20–45 degree oblique views, with live selection and image readback.
Live visual cities are otherwise chosen for local daytime operation. Motion checks use
injected playback independently of live fleet activity. DETECT checks set density
and exercise the real OFF/restore button. Cesium render errors fail selection
acceptance.
The `trail-visible` section requires a visible Google 3D tileset. It selects a
scripted straight bus with CapMetro metadata under the isolated `qa-trail-capmetro`
feed ID, with nine retained fixes, runs for 20 seconds at each
300/600/900 m view (55/45/45 degrees), then freezes playback and waits for sustained tile and primitive readiness.
It captures off/on/off/on framebuffer patches at eight distinct projected surface
points outside the padded sprite and selection bracket. `Google 3D selected trail visible at 6 of 8 projected samples`
prints the selected key, fix count, elapsed display time, path length, hit count,
per-point coordinates/hits and renderer strategy. At least six points need a
repeatably changed green core or dark backing at the same pixels. Repeated off
and on channels and their contrast deltas must agree within 8 RGB levels;
background refinement, overlapping samples and unchanged dark roads fail. The dark
backing must reduce summed RGB by at least 40%, and either match needs RGB
distance of at least 40, so a faint depth-fail wash cannot satisfy visibility. Artifacts are
`<tag>-<altitude>m-trail-visible.jpg` and matching JSON. Run the same harness
against the base and patched keyed builds; partial runs are diagnostic.
Node checks run Cesium's final geometry pipeline, including batch IDs and
position encoding: 1,576 bytes per head subdivision and 2,014,128 bytes for the
1,278-instance body. The body plus a separate 81,792-byte instance reserve totals
2,095,920 bytes, below the 2 MiB body limit; the head remains below its separate
2 KiB/frame geometry limit. Ordinary frames upload no head geometry. These are
pipeline buffer measurements, not measured GPU time or instance-texture uploads. The same 20-second browser interval scopes
WebGL uploads to the trail body/head, forces one body rebuild, reports head CPU
p95/max, and gates body uploads at 2 MiB and head uploads at 2 KiB/frame.

Required empty or unexercised checks fail acceptance. The passing final line is
`HARNESS: PASS (0 unexercised)`. A `QA_SECTIONS` subset is diagnostic only and
cannot claim full acceptance.

**Lifecycle and proxy.** The proxy fetches registered URLs only, validates redirect origins, bounds
responses and decoding, caches successful snapshots, and backs off after failed
refreshes. A 304 confirms contact without appending history. Missing vehicles
are removed after two missed polls; reports older than ten minutes and feeds
silent for five minutes are removed. Credits appear when the feed is used.

**Rail.** Rail is off by default, and share links use token `02`, with five
boolean options for its categories: `t` (urban), `l` (local), `r`
(regional), `n` (national) and `i` (international), all on by default. It sits
in the Movement panel directly after Transit. The layer
lives in `src/layers/rail/` and is built by `src/app/layers/rail.js`; feeds are
registered in `src/data/railFeeds.js`.

Every train shown is live: it is where its operator last reported it, by GPS
or, for Irish Rail, by the station or timing point the signalling last
reported. No train is placed or moved from a timetable, and a feed whose live
positions fail shows as unavailable while its trains age out as any quiet
train does. Below a 3,000 km altitude gate (with 150 km hysteresis), the layer
polls every 15 seconds each listed feed whose coverage circle contains the
centre of the view; a feed already polled stays active 40 km past its edge. A
feed's trip updates are polled every 30 seconds while one of its trains is
selected and its schedule pack is loaded. The registry lists 30 feeds, all
switched on and all keyless: every realtime feed and every static timetable
is published for anyone to fetch, so no feed needs a key, an account or a
registration, and no rail request carries a credential.

**Opt-in packs.** Live feeds work out of the box, and nothing is downloaded
when the app starts. A path pack and a schedule pack, built only when someone
runs `scripts/build-rail-paths.mjs` for a feed (Packs below), are an extra for
its live trains: the operator's own route lines, stop names, the next stop
and, from the trip updates, the delays at each stop. Renfe long and medium
distance and KTMB, whose vehicles name no route, are classified from the
pack's routes (`railFeedNeedsSchedulePack`), so `/api/rail/feeds` lists them
only once `<id>.schedule.json` is in the pack directory (`publicRailCatalog`).
The server checks that the file exists, never reading it for this, and keeps
each answer for 60 seconds; the catalog itself is sent with `max-age=300`. So
a host that has built nothing shows 28 feeds, in 22 regions, and the other two
appear as their packs are built. The browser reads the catalog once per layer
instance; until it answers, or while it fails (asked again after 30 s,
doubling to 10 minutes), only the feeds that need no pack are polled. A feed
the catalog lists without live positions is never polled.

Five enabled feeds publish no licence for their train positions and are used
on the basis their entries record, which is never a licence and never
credited as one: MARC on what its publication says, and METRO light rail on
the basis the Transit layer uses for the same file. Tri-Rail and Charlotte's
LYNX are used without a published licence by project owner decision. The fifth is Irish Rail, whose train positions publish no licence
while its NTA timetable is CC BY 4.0. The
Montpellier tram's GTFS is ODbL, so the packs built from it are ODbL too: a
deployer who serves them publicly makes them subject to the same licence,
offered under it with the attribution kept, and France's national access
point adds that a re-shared derived database must be published on
transport.data.gouv.fr in its original format.

By position source, 29 feeds publish live GPS. 13 are in the US: Metro-North,
LIRR, MBTA, SEPTA Regional Rail and trolleys, MARC, Tri-Rail, RTD, CapMetro,
METRO, Charlotte's LYNX, the Seattle Streetcar and Cincinnati's Connector. Three are in Australia: Citytrain, G:link and Adelaide Metro. The
remaining 13 are GRT ION in Canada, VR in Finland, Renfe long and medium
distance and Cercanías in Spain, the four Entur operators in Norway (SJ Nord
through SIRI VM), KTMB in Malaysia, the Bordeaux and Montpellier trams in
France, and the Manyōsen and Toyama trams in Japan. Irish Rail publishes the
station or timing point the signalling last reported.

22 feeds register trip updates; on a feed whose pack is built their delays
reach the selected train's stops. Irish Rail and SJ Nord publish none, but
each train's report states its delay: with the pack built, that delay moves
the train's stops and the run its report is matched to, in the browser and,
for Irish Rail's train codes, on the server, so a late train is not shown
past a stop it has not reached. `DATA_SOURCES.md` lists every feed, one row
each, with its licence, terms and attribution.

**Proxy.** `GET /api/rail/feeds` returns the public catalog of listed feeds,
`GET /api/rail/trains/<feedId>` one feed's snapshot,
`GET /api/rail/updates/<feedId>` its trip updates, and
`GET /api/rail/paths/<feedId>` and `GET /api/rail/schedule/<feedId>` its path
and schedule packs once built (`src/sources/railService.js`,
`src/data/railProxy.js`, served in development and preview by
`server/providers/rail.js`, which reads the packs from `.cache/rail-paths/` or
`RAIL_PATHS_DIR`). The request policy is the Transit proxy's: a memory cache
with single-flight refresh (15 s, or the feed's own poll interval; 30 s for
trip updates, or the feed's own), serve-stale for up to 10 minutes after a
failure (an empty or header-less GTFS-Realtime reply is refused as unreadable
and counts as one: stale, or 502 without a snapshot), per-feed and global
admission limits, the failure cooldown ladder, redirects followed hop by hop
only on the feed's own https origin, and an 8 MiB body cap unless a feed sets
its own, at most 64 MiB. A feed whose positions or trip updates can be read
only with its schedule pack (routes taken from the pack) answers
503 "Rail schedule unavailable" (`X-Rail-Backoff: schedule`, never cached)
whenever every record it sent was dropped, rather than an empty list: the
pack is missing or refused, or names none of the trips the feed runs now (a
stale pack: Renfe's trip ids carry their date). The server refuses a schedule
pack, as it does one it cannot read, when it is of another format version or
another feed, or once the last run it holds has arrived (its window has
ended), and reads it again after five minutes. A feed that needs
its pack to be listed is served only once that pack is built: until then
`/trains` and `/updates` answer 503 "Rail schedule unavailable"
(`X-Rail-Backoff: schedule`) without contacting the operator. Without a
`hasSchedulePack` probe, the server asks `schedulePackVersion` or
`readSchedulePack` (null: not built); with neither, no such feed is listed.
Only a missing pack is 404: a pack that cannot be read answers 503 with
`Retry-After: 60`. A pack is sent `no-cache` with an ETag from its file's
modification time and size, and a request whose If-None-Match names it is
answered 304 without reading the file: a feed's path and schedule packs pair
by `builtAt`, so a browser never keeps one of them past a rebuild. The browser asks again for a path or schedule pack after
30 s, doubling to 10 minutes. LIRR and Metro-North, whose positions and trip
updates are one document, are fetched once per freshness window for both.
Each feed's classifier runs on every decoded vehicle; only trains leave the
server, each tagged with a `category` (`transit`, `local`, `regional`,
`national`, `international`) and a `mode` (`rail`, `metro`, `tram`).
Everything else, buses in a mixed feed included, is dropped and counted as
`dropped`. There is no disk cache and no history.

**Packs.** `scripts/build-rail-paths.mjs` builds, for each feed it is given
that has a static GTFS (29 of the 30), a path pack (`<id>.json`: the
operator's track shapes) and a schedule pack (`<id>.schedule.json`: routes,
stops, stop patterns, run-time profiles and the service dates of a window) into `--out`, else `RAIL_PATHS_DIR` when the build's own environment sets it (the folder the server reads), else `.cache/rail-paths/`, which is gitignored. A
build names its feeds (`--feed <id>`, repeatable) or passes `--all` for every
enabled feed (many downloads and a long run); a bare run exits 1, and
`--help` prints the usage. A build in which any feed fails exits 2 once the
others are built (1 stays for a build that cannot start: a bad argument, or
another build holding the lock). `--out` may not be `src/` or `public/` or a
folder inside them. The window is four service dates by default (yesterday,
today and the next two days), 1 to 14 with `--days`, starting at `--from`.
`--local-gtfs <id>=<zip>` builds a feed from a zip already on disk instead of
downloading it, a copy of the GTFS the feed publishes; the zip is only read,
and the packs record its file name, not its path. The server serves a pack of
up to 24 MiB, passed through as bytes from a 64 MiB in-memory read cache keyed
by the file's modification time and size (`server/providers/rail.js`), and
answers a larger one with 503 "Rail paths too large" or "Rail schedule too
large". The build refuses to write a pack over that cap (the feed counts as
failed and its previous packs stay), and a pack whose trips fall under a fifth
of the pack it would replace, or to none, which reads as an upstream fault,
unless `--force` is given. A feed's two packs are written together: to
temporary names, then renamed into place, the path pack first, only once both
are written; with `--no-schedule` the feed's old schedule pack, whose patterns
index the old path pack, is deleted, and a feed named only through its
schedule pack (Renfe long and medium distance, KTMB) is refused and counts
as failed. A lock file in the `--out` folder
(`.build-rail-paths.lock`) makes a second build there refuse to start. A
schedule pack records the `builtAt` of the path pack its shape indices refer
to (`pathsBuiltAt`); where the two no longer match, its shape indices are not
used. Every download is open and made over https only (a redirect to plain
http is refused), capped in size and time, with the script's User-Agent and
any identifying header the operator asks for (`staticHeaders`). Shapes are
taken at face value: the operator's `shapes.txt` as published; nothing is
redrawn from other map data, and no line is drawn where the operator
publishes none. A shape with a gap of more than 5 km between two points is a
chord, not track, and is dropped; a trip without a usable shape gets none, and
its train moves between reports in straight lines. A feed's
`staticRouteTypes` lists the route types it keeps when its classifier accepts
every route of a mode-specific feed. A frequency-based trip
(`frequencies.txt`) becomes one run per departure, `<trip_id>@<HH:MM:SS>`, on
its template's stops and run times. A stop the GTFS gives no coordinates,
which some feeds write as (0, 0), is left out of the run with its times, so no
line is drawn to it; a run needs two located stops. The Toyama tram has no
static GTFS registered, so it has no packs and its trains move in straight
lines between reports.

**Duplicates across feeds.** Where loaded feeds carry the same train,
`src/layers/rail/dedupe.js` draws it once. Copies from different feeds match
by train number within 100 km of each other. A train number is three or more
digits, or a shorter number after a long-distance product (EC, ECE, EN, ICE,
NJ, RJ, RJX, TGV; not IC, where a short number names a line); a trip id that
is an operator prefix and a number, or a headsign that is a bare number, is
read too, and numbers that differ are different trains. A short line name
(S1, RB 1, U6) names a line many trains run: copies on different lines are
different trains, and copies on one line match only in the same category
within 15 km, the nearest pairs first. The copy drawn is scored by its
position source (live GPS, then station reports), then by its line (bound to
its operator's shape in a built pack, then without one). A drawn copy stays
until another scores strictly higher, and the comparison runs once per poll,
never per frame.

**Ukraine.** No train is placed in Ukraine, a safety rule
(`src/data/railNoPositions.js`: its recognised borders as mapped in
OpenStreetMap, via geoBoundaries, simplified to about 50 m, and stop ids that
name the country). The path build leaves out every run with a stop there: a
stop whose id names Ukraine or whose position is inside its borders, either
being enough, so an id naming another country does not keep a stop that
lies inside. The proxy drops every live position inside it, for every feed.

**Categories and markers.** Each train is a disc in its category colour (urban
`#FF7A59`, local `#F2D04B`, regional `#7BE495`, national `#5AB8FF`,
international `#C58BFF`) with a white glyph for its mode: a train front, a tram
with a pantograph, or an "M" for metro. The layer row shows one chip per
category, which hides or shows that category, and a colour legend with live
counts for the categories present. On photorealistic tiles a train's height
is sampled from the rendered mesh at points on its own line
(about every 55 m, for trains within 8 km of a camera at most 5 km above the
ground there, and only once the tiles in view have loaded), where the draped
line is the track bed or the deck. A reading more than 25 m under or 80 m over
the floor there is a coarse tile and is dropped; a kept one is read again
after 30 s, and the new reading replaces it when the camera is no higher than
it was, or once the old one is five minutes old. Elsewhere it stands on the
shared ground floor that Transit uses, and on a floor cell not
sampled yet it keeps a neighbouring cell's floor or its last one. Only a train
with no floor yet, or a stop of the selected trip, stands on the ellipsoid,
and only until its cell is warm: the stops are read again every second until
they stand on a floor. Rail warms those floor cells on one shared budget that
refills at 1,200 cells a minute and holds at most 320, so no minute spends
more than 1,520 cells (about 24 of the 90 requests of 64 points that
`/api/terrain/heights` allows a client each minute), and only under trains
within 30 km of the camera and at the selected trip's stops, the selected
train and its stops first and then the nearest, in one batch a second, so a
view full of trains cannot use up the limit every layer shares. Its drawn
height changes no faster than 5% of the distance it moves (plus 0.5 m/s while
it stands), so a roof or overpass sampled under it is a bump, not a jump, and
a followed train rides smoothly; it snaps when a better height replaces a
fallback (a real floor, or any floor replacing the ellipsoid) and after a jump
of more than 2 km.

**Playback, lines and cards.** Trains use the Transit layer's delayed
playback between reports, so a train glides at 1× behind real time rather
than jumping. Between reports they move along the line in the feed's path
pack where there is one, else in straight lines. A loaded feed's faint
network is drawn in full below 150 km and not at all above 200 km. A feed
out of use for ten minutes gives back its network, path pack and schedule
pack; they load again when it is next used. The selected train's line, its
operator's shape from the path pack, is drawn ahead of it and, fainter,
behind it. Clicking a train opens a card titled with its route or headsign,
with at most six lines under it: category, mode, feed and region; displayed
motion and position source ("Live GPS" or "Estimated from station reports");
the next and previous stops with their times and delays where the schedule
pack gives them; report age (marked "feed time" when the feed stamps the
header rather than the train) and display delay; reported speed and heading;
the last reported stop status where no stops are known; and the vehicle id.
Metro trains are shown at street level, as in Transit, and the card says so.

**Camera.** Selecting a moving train gives it the camera: Cesium's tracked entity rides on the train's marker, framed
2.5 km out and 35° down along the camera's heading (`WORLD_FOCUS_FRAMING.train`),
and a drag or a zoom orbits or zooms around the train. A train counts as
moving while it glides between reports, waits at a stop with its departure
already reported, or waits for its next report after its last two moved it
at least 15 m. Any other train (parked, known from one report, or not heard
from for 90 seconds) gets one fly-to with the same framing.
The follow lets go, leaving the camera where it is, when the train is
deselected (a click on anything else, Escape, its category hidden, the train
leaving its feed, the layer turned off) or another train is selected, which
takes the camera in turn. A navigation that only releases the follow camera
(a search, a fly-to) keeps the train selected. When the duplicate filter moves
the selection to another feed's copy of the train, the follow stays and
glides to the new copy over 1.2 seconds.

**The selected train from far out.** While a train is selected its feed stays
polled at any altitude and wherever the camera looks, so the train, its line
and its stops stay on the map from orbit. While nothing else would keep that
feed loaded, it carries the selected train alone: its other trains and its
faint network go as they would with the feed. On the far side of the globe
the selected train and its stop dots are hidden. Deselecting returns the feed
to the usual rules.

**Limits.** A train a feed stops listing for two polls is removed, as is any
report older than ten minutes; a train without its own timestamp is aged from
the snapshot's fetch time, so a frozen feed empties rather than showing old
trains as live. A feed whose operator has not answered for 90 seconds reads as
stale, and its trains are removed after five minutes. The layer holds at most
5,000 trains drawn (a copy hidden as another feed's does not count); past that
the layer row reads PARTIAL. Rail is not voice-controllable: it is listed in
`VOICE_OFF_LAYERS` for prompt budget, and the "trains" alias names
Transit. Credits appear when a feed's trains are shown.

**Upkeep.**

- Packs cover a fixed window of service dates, so they are rebuilt before it
  runs out: daily at the default four days, or weekly with `--all --days 7`
  from a `--from` date that starts the coming week. The window and build time
  of a pack are in its `window` and `builtAt` fields.
- After a rebuild, the server picks up the new pack within a minute: it
  checks each schedule pack's file time and size once a minute and rebuilds
  what it reads from a changed pack (a host with its own `readSchedulePack`
  and no `schedulePackVersion` keeps it up to an hour). A feed whose
  first pack was just built is listed within a minute; a browser that has
  read the catalog sees it after a reload, once its five-minute cache has
  passed.

Distance labels that switch between metres and kilometres share
`distanceParts` / `formatDistanceText` in `src/data/distanceFormat.js`: the
Directions rows and step cards, placed annotation
labels, the drawn-line measure and `formatRouteDistance`. Each cut is taken on
the value as it prints, and kilometres come back already rounded, so the
plain and localized labels agree. Rounding precedes the unit switch: 999.5 m
displays as `1.0 km`, and 9,960 m as `10 km`. Callers choose the metre step (whole metres;
tens, as annotation labels use; or tens with whole metres under 100, as
Directions uses) and keep their own rendering. The HUD altitude tag and the spoken view
height choose their own unit.

At global scale, ambient Radio cluster badges are hard-opacity shared-host
entries: count/category updates and identity replacement do not run keyhole or
enter/exit ramps. Shared collision, viewport rejection, allocation, and horizon
culling can remove an invalid placement, and Cesium owns the cluster
point geometry and picks. Their 50,000 km line-of-sight range covers the
supported full-globe camera above 24,000 km, including farther horizon clusters.
Unclustered visible stations publish nearest-first ambient labels through that
same host, capped at 16 labels globally, 32 at intermediate zoom, and 48 nearby;
cluster and singleton candidates share the Radio source's 64-entry ambient
cohort. Cesium owns each 13 px station point, horizon visibility,
and direct/nearby picking. Native points and shared-host text use one 50,000 km
interaction limit, so a painted singleton or cluster label always retains a
pickable point at its anchor throughout the supported high-global view. No
Radio entity uses native Cesium label text.

Selected and singleton globe labels use the same compact 30-character
presentation: a credible explicit or leading-decimal frequency is rendered
first (`93.9 FM — Station`), otherwise the station name is ellipsized. Full
upstream names are kept unchanged in the directory, player, and search state.
Fresh Radio sessions open on All stations while enable and restoration remain
silent. Directory refreshes retain cluster overlay identity for unchanged
represented membership and discard only identities containing removed stations.
When the user explicitly clicks Enable inside the expanded Radio section, the
Context panel performs one internal post-render scroll to reveal the station
filter and primary transport together without moving keyboard focus, the page,
or the globe. Compact controls, voice/tools, restoration, Data Layers, and
programmatic activation do not trigger this reveal.

Radio directory admission is atomic on both sides of the proxy boundary. A
refresh is healthy only when it reaches the minimum accepted-query and station
coverage from broad/specialist queries; their schema-valid responses with zero
normalized stations count as failed queries rather than inflating refresh health.
Optional priority-country outcomes do not gate catalog health. Each specialist query also needs
an accepted station whose normalized tags match that requested category; rows
tagged only for another category remain usable catalog data but do not earn
specialist health credit. A partial cold result remains
usable but is explicitly `DEGRADED` and has no accepted catalog generation, while a
partial or malformed refresh cannot replace a warm catalog. The client likewise
rejects stale/future freshness metadata, incomplete rows, and empty catalogs as
a whole, preserving its last usable stations with `STALE`/`DEGRADED` state.
Every healthy admission publishes a monotonically increasing generation scoped
to a restart-stable `catalogInstance` token (a new server process starts a
fresh sequence — never read as a repeat or a regression) with a deeply
immutable station snapshot; stale/degraded warm responses retain the same
generation so tuner and cluster consumers can preserve exact station identity.
Generation semantics assume the app's actual single-process dev-server
deployment; concurrent replicas behind one origin are out of scope.
The client snapshot contains only the normalized station-field allowlist,
preserves object identity for an idempotent repeat of the same generation, and
degrades without replacement if a fresh response presents an older generation.
Snapshot records mark community metadata as untrusted, and Radio tool results
omit station names so directory text never becomes model instruction context.
One bounded country parser maps recognized ISO codes and English/common names —
including widely used exonyms the Intl display label omits (Turkey, Holland,
Burma, and similar) — through proxy metadata and final station selection, while
malformed, non-ISO, control-containing, ambiguous, and oversized inputs fail
closed. Literal or resolved
non-global IPv4/IPv6 targets are refused. Destroy fully releases the Radio audio
session, voice ducking/restoration, request state, filter, selection, volume,
accepted snapshot, and feed telemetry before re-initialization; monotonic
ownership tokens plus the session boundary keep late callbacks from a retired
session inert.
A tuner drag resolves previews against the single accepted snapshot captured at
pointer-down, even while a newer catalog is admitted. Like Previous/Next,
release starts playback only if a stream was active when the drag began;
otherwise it just selects the station. It commits only when the current same-ID
record still exactly matches the frozen presentation and stream metadata.
Removal or replacement reports the channel as unavailable and never silently
retargets the drag. A cold degraded fallback may
still populate the directory and globe, but its null accepted generation cannot
populate or begin the tuner.

Context entry and exit consider both rejected lifecycle promises and resolved
`false` manager results to be transaction failures. Entry awaits isolation and
restores the exact prior layer snapshot when isolation or activation fails;
when a direct Context shell fails after lifecycle work starts, reconciliation
waits outside the manager notification until that shell's queue settles, then
restores the complete snapshot rather than treating the in-flight layer as an
exclusion. An uncertain shell is retried and incomplete cleanup retains the
snapshot for a later restore. Direct-shell isolation and its compensating
rollback share one operation-scoped notification token, so an inner lifecycle
failure cannot announce separately from the outer blocked action. Context exit
waits for every sibling transition, retains the exact pending snapshot
after failed compensation, and can retry it later instead of silently reporting
a partial restore. User-facing Context chooser, direct Data Layer shell,
mapped-installation Search, rollback/exit, and Radio chip routes settle those
failures through the toast surface, release busy controls, and avoid
unhandled promises. A wrapped operation owns exactly one failure or blocked
notification; its synchronous manager event is suppressed only for that
operation, while unwrapped lifecycle failures retain the manager-level fallback.
The toast is a polite atomic status announcement.
When no tracked entity owns the follow camera, Radio Previous/Next and tuner
previews rotate to the requested broadcaster without changing zoom. A local
view whose optical center remains safely over the Earth, or a full globe already
contained in the viewport keyhole, uses one direct station flight and preserves
its initiating view angle. If a fit-capable Earth disc is clipped/off-center, or
a closer oblique view leaves the viewport center outside the Earth disc, Radio
first animates a centered north-up nadir composition, then focuses the latest
station from that canonical frame. Closer views keep their initiating altitude;
an extreme zoom-out is capped at 13,000 km so recovery returns to a useful
whole-globe scale instead of preserving an empty-space view. The two-stage navigation has one generation:
a playback fallback retargets it to the broadcaster that will play, while a newer
Radio action—including direct globe or non-moving voice selection—supersedes
older callbacks, and layer disable/destroy invalidates
the pending stages. While Flights, Military Flights, or any other
`viewer.trackedEntity` is active, Previous/Next and tuner previews continue to
change station and playback without cancelling or flying the camera. Tracking
acquired between the recenter and focus stages suppresses the later stage, and
a delayed fallback rechecks the same live ownership. Voice Radio navigation
remains non-moving; explicit station focus remains a separate user-requested
route and also yields to a live tracked entity.
The Radio tuner exposes the complete current filtered directory, up to 750
stations, in stable catalog and filter order. Needle progress is absolute across
that directory: the left, center, and right of the control resolve to the first,
middle, and last available station. Every position snaps to a real station, so
there are no selectable static gaps. During a drag, the bounded virtual tape
moves left as the needle moves right and travels faster than the needle without
creating DOM nodes for the complete directory. Camera movement never re-ranks or
rebuilds this order. Tuner-owned preview flights remain monotonic on the captured
strip, and release commits the frozen station before selection and playback
settle. That exact release clears older fallback ownership, so a broadcaster
failure cannot silently play a station left over from an earlier non-playing
cycle; the failed target retains its static/error handoff until Stop or another
explicit choice. Pointer cancellation instead cancels the active preview flight and
restores the exact pre-drag station ordering, absolute position, and frozen
presentation-only marker without starting a replacement camera flight,
committing, or autoplaying. That marker is restored even when an
accepted concurrent catalog removes the station or replaces its metadata, but
it never becomes current playback authority. The next accepted healthy catalog
refresh clears that presentation-only marker, including when the accepted
generation repeats and the immutable directory snapshot is intentionally kept
by identity. Every accepted filter action also clears and rebuilds the marker,
including a request for the already-active filter; a lifecycle-rejected filter
event leaves the restored marker and tuner band untouched. An accepted filter
action synchronously rebuilds the complete navigation pool after the layer state
notification, so Previous/Next and the tuner cannot observe an empty interim
directory. This restoration
also holds at either directory endpoint. Previous/Next traverses the same stable
pool and updates the absolute tuner position.
Cluster refresh identity follows the prior cluster contributing the greatest
absolute number of stations to the new cluster. This preserves majority identity
during merges instead of allowing a fully retained minority to win; deterministic
similarity and stable-ID tie breakers cover equal contributors and splits.
Every positive overlap participates in greatest-contributor discovery, so ratio
thresholds cannot discard a diffuse or one-station maximum. Inheritance is
bilateral mutual-best: a current cluster accepts only a greatest contributor and
a prior identity transfers only to a strongest split child. If that identity is
already claimed by an equal or stronger child, the later cluster receives fresh
identity instead of falling through to a historical minority. Disjoint clusters
also receive fresh identity; sequential fresh IDs are allocated in canonical
membership/station order so input permutations do not rename them.

Voice interprets “turn on/start the radio” as Radio Play, including when it is
combined with a camera action. Explicit “show/enable the Radio layer/markers”
remains a silent layer-only action and does not close the voice session.

Successful explicit user playback from Play/Resume, Previous/Next, the tuner,
or a globe station closes an active voice session only after Radio reaches
`playing`; a failed stream leaves voice active.
An interrupted or superseded voice turn aborts pending Radio location resolution
before it can enable the layer or select a station. Radio enable and disable are
abort-aware manager transactions: cancellation restores the authoritative
pre-transaction state only when the compensating lifecycle call succeeds and
emits no settled explicit-intent event for Context persistence. Failed
activation and teardown expose explicit `enabling` and `disabling` lifecycle
states while the manager retains the last authoritative visibility. The public
lifecycle vocabulary is `enabling`, `enabled`, `disabling`, and `disabled`, plus
a separate uncertainty bit. Radio controls present that phase and remain
non-interactive until the lifecycle is certain `enabled`; only a successful
transaction publishes the new `enabled` or `disabled` settlement. Radio's data
layer state, player message, compact status, launch controls, and generic Data
Layers row explicitly show `UNCERTAIN` when cleanup cannot establish authority;
their accessible labels name the uncertainty while Enable/Disable remains
available to reconcile it.
The Radio source, shared overlays, selected marker, and pick handler use the same
manager-owned presentation gate:
they remain hidden and inert throughout enabling, disabling, cancellation,
failure, and uncertain reconciliation, and activate only for certain `enabled`.
The same gate rejects direct station selection, Previous/Next cycling and its
camera/fallback preparation, tuner-static and category-filter mutation, volume
mutation, and every non-Pause playback toggle before fallback, selection, or
audio state changes. Voice volume and station-starting actions require a fresh
manager lifecycle read.
Every returned `control_radio` result, including status, failure,
cancellation, and a missing Radio module, exposes that same authoritative
`lifecycleState` plus `lifecycleUncertain`; the manager lifecycle record takes
precedence over the stable enabled fallback. Status only reads this state and
does not enqueue lifecycle or player work.
Generic `set_layer_visibility` results expose the same atomic `enabled`,
`lifecycleState`, and `lifecycleUncertain` summary for Radio on success,
fulfilled-false failure, rejection, cancellation, reversal, and missing-module
outcomes. Realtime suppression and settlement refresh all three fields together,
so dedicated and generic Radio routes cannot publish mixed lifecycle snapshots.
`disabled` is inert, while a transitional or uncertain shell is reconciled
through the manager and may proceed only after a fresh read confirms certain
`enabled`; false, rejection, or cancellation preserves the prior player state.
Stop and Pause keep their immediate authority.
Cancelled-disable compensation reports failure and records whether lifecycle
state remains uncertain. Any same-target request made while state is uncertain
performs the real lifecycle work instead of taking the stable-state no-op, then
clears that reconciliation debt only after a confirmed enable or disable. A module-local
`AbortError` is a cancellation even while the caller signal remains live, while
that settled transaction releases its abort listener so the old caller cannot
disable a later successful retry. A resolved `false` from init, enable, first
update, or disable is a lifecycle
failure. Unrelated sibling tools remain independent, while each Radio control
captures the current playback-handoff epoch. A later Radio
Pause or Stop provisionally freezes prepared or already-started playback
handoff work without aborting active Select/Play auto-enable or an independent
explicit dedicated or generic Radio visibility ON. After semantic success it
cancels the active Select/Play lane and clears the frozen handoff. Semantic
failure leaves active work live and releases and resumes the frozen handoff.
Disable and generic OFF own visibility as well as playback and may cancel both.
These controls commit their authority only after semantic success, so a failed
stronger control cannot suppress a valid completed sibling. Pause uses the
production player's synchronous boolean contract; Stop and Disable additionally
handle their awaited failure paths. The control's function output is sent before a failed reservation releases,
so resumed playback cannot close the voice channel before the failure is
reported. Resumed handoffs own their attempt-scoped cleanup, so a stale predecessor
cannot clear the successor's in-flight result or block a later failed
reservation from resuming it again.
Generic `set_layer_visibility` Radio disable participates in the same ownership
domain as dedicated Radio controls, so an older Select cannot reverse it. Direct OFF
from either Radio control or the Data Layers row publishes intent before joining
the lifecycle queue and aborts in-flight voice work before an intermediate ON
event can settle. Every absolute manager visibility request also advances a
per-layer intent epoch and aborts the older absolute lifecycle transaction,
including a same-target request whose newer origin must own persistence. An
obsolete queued request never starts; obsolete in-flight cleanup keeps
presentation transitional and hidden, and only the latest request may adopt or
reconcile that state and publish settled visibility. The epoch is rechecked
after synchronous lifecycle-presentation callbacks, so a re-entrant newer
request prevents the older transaction from arming a timer or publishing a
settled visibility event. Superseding an uncertain same-target retry also keeps
the last authoritative enabled boolean until cleanup confirms the real module
state. Direct OFF also freezes
prepared or already-started playback handoff
until the manager queue settles; confirmed OFF discards that handoff, while a
failed OFF releases the reservation and resumes the valid prepared result. A
successful Stop cancels stale Radio work across older response ids as well as
its own response. If a Radio action has already completed its station mutation
before the later control succeeds, only its playback handoff is suppressed; its
result reads enabled state from the manager and audio state from the Radio
module. Voice Pause is a playback-only no-op while the layer is disabled; it
never enables Radio and reports a fulfilled-false pause as failure. A
newer-response or user-origin Stop still cancels stale handoff work, as do a
user Pause, a user Previous/Next that only selects another station, and a tuner
release onto a station the directory removed or changed mid-drag.
Only a newer user turn or session teardown aborts the complete active-tool set.
A cancelled turn cannot publish a late Radio playback request. Dedicated Radio
controls and generic layer-visibility commands both forward cancellation.
Each explicit Radio play attempt owns one active audio element; replacement
retires the prior element, making its queued callbacks inert. Pause retires the
current stream and fallback attempt, so delayed callbacks from a replaced or
paused stream cannot change current state or start another station.
Pause and Stop settle attempt ownership and authoritative audio state before
synchronous playback-control observers run, so reentrant voice cleanup cannot
overwrite a released stream with a stale paused state. Layer
destruction likewise retains an enabled manager entry when module disable or
destroy fails semantically, preventing an active orphan and allowing retry.

Bundled datasets live in `src/data/local_data/` with per-folder provenance READMEs; they are lazily loaded via `src/data/localGeojsonCore.js` (Vite `?url` assets) when toggled on.

A bundled dataset that fails to load is a broken install, not a blip, so it is
never swallowed: `src/data/localGeojsonCore.js` guards `response.ok`, reports
`error` + `lastUpdate` through `getStats()` (UNAVAILABLE chip, not a green ON
over an empty globe), and commits its Cesium data source only after setup
completes so a partial failure retries on the next enable. The two non-layer
packs (`naturalEarthRegions.js`, `neighborhoodPolygons.js`) have no stats
contract to report into, so they instead refuse to memoize a failure —
`src/data/retryableLoad.js` caches success permanently and retries a failed
load after a doubling cooldown (5 s → 5 min), which keeps one bad load from
silently demoting every later lookup for the session.

### Motion & Symbology Correctness

- **FIRMS**: no ground clamping (zero 3D-tiles height sampling), ≤18 screen-decluttered ambient labels, click-to-inspect detail card, 2.5k/3k sprite budgets viewport-clipped by FRP. Fire-power labels share display rounding before localization: one decimal below the rounded 10 MW boundary, then whole megawatts (for example, 9.96 MW reads 10 MW).
- **Deterministic sprite stacking:** contact sets are made at draw orders (`SetSpec.drawOrder`, from `spriteDrawOrder`) that stack them bottom to top as retained source order, independent of enable order, whichever layer was turned on first; picks name the topmost first. The orders are negative, so every overlay at the default order (selection highlights, route endpoints, a selected vehicle) still draws over all of them. In 3D logarithmic-depth scenes with a depth texture (`ICON_GLOBE_DEPTH`), GPU icon sets reject fragments outside the active frustum (`v_depthFromNearPlusOne <= 0.9999999 || > far`); surface GPU icon sets (`drawOrder < 0`, non-opaque blend) draw and pick in `Pass.OPAQUE` with `depthMask: false` (testing `min(own, globeDepth) - bias(drawOrder)` clamped to `[1e-5, 1.0]` so closer 3D models and `drawOrder >= 0` overlays stay in front, `PickDepth` / `pickPosition` sees only the underlying surface even immediately after `scene.pick`, and ascending host order makes render and pick agree over both terrain and sky). Contexts without `depthTexture`, non-log-depth scenes, or explicit `blend: 'opaque'` sets compile out or bypass the surface command and fall back to near-plane depth in descending host order; native `PointPrimitiveCollection`/`BillboardCollection` sets with `disableDepthTest` still use Cesium's built-in near-plane depth. Cesium OIT weighted blending may soften strict alpha layering on some GPUs, so the ordering needs a real-browser check.
- **Sprites over trails:** transit and rail trail line sets use `TRAIL_DRAW_ORDER` (below every sprite layer). In the Cesium port, a default-blend line set at or below `TRAIL_DRAW_ORDER` routes its colour-pass commands into `Pass.VOXELS` (after globe and 3D-tile passes, before `Pass.OPAQUE` and `Pass.TRANSLUCENT`) for both colour rendering and colour-ID picking. Within each camera frustum, visible and terrain-dimmed (`depthFail`) trail segments draw and pick beneath opaque sprites, single-pass translucent sprites, 3D models and translucent edges while exposed trail segments stay pickable (a nearer frustum still draws after a farther frustum). Ground-clamped lines stay in their classification passes, and depth-only picks restore the command's original pass and render state.

### Optional Overpass configuration

Public Overpass instances are not used by default. `OVERPASS_UPSTREAMS` is a
server-only comma-separated list of HTTP(S) instances the operator runs or pays
for, resolved lazily after env loading. The default list is empty;
there is no built-in fallback. Local/private instances are allowed. Requests
carry the stable `gods-eye-view/…` User-Agent. URLs never appear in response headers
or upstream errors, including old cached endpoint metadata.
Disk cache entries for both routes carry a SHA-256 tag of the configured
instance set (order does not matter) and are served only while it matches, so
repointing `OVERPASS_UPSTREAMS` refetches instead of serving another instance's
answers; untagged entries stop serving once an instance is configured.

The shared transport guards `/api/overpass` and `/api/military-installations`.
Both query handlers refuse cross-site browser requests before any rate-limit,
cache or upstream work: `/api/military-installations` through the shared
local-request gate, which also refuses forwarded requests, and `/api/overpass`
through the keyless same-site gate, which admits reverse-proxy forwarding
headers, as for `/api/terrain/heights`.
With no configured upstream, each route serves existing cache data (including
expired entries, marked stale with the original cache/retrieval date) without
refresh. An annotation miss returns HTTP 503, `OVERPASS_NOT_CONFIGURED`,
`retryable:false`; installations return that capability as HTTP 200 and select
the working vector-tile source without a failed-network console entry.
`GET /api/overpass/status` answers `{configured}`; the browser asks once per
page and, when nothing is configured, returns the unavailable result for
annotation and location-feature queries without sending them (so no 503 is
logged). A server without the probe gets every query. The probe
times out after 3 s; a failed or timed-out probe is retried after 30 s, and
queries in between go to the server. Each query stops waiting on the probe
when its own signal aborts.
Configured endpoints have per-instance cooldowns for 406/429, honoring
Retry-After; absent delays back off from 30 seconds to five minutes. Empty
`elements` is a valid answer. Byte, query, concurrency and cache caps
apply. Malformed capability-probe responses remain unknown and are retried after the 30-second backoff; valid configured decisions remain memoized.
Consumer capability misses never schedule automatic retries.

**Overpass cache admission.** After that gate, `/api/overpass` limits POSTs to
300/min per peer — IPv6 peers keyed by /64 — and 900/min across all remote peers
before reading or validating bodies. Direct loopback (no forwarding headers) has
its own 300/min window outside that global; a local reverse proxy's requests
carry forwarding headers and are counted as remote, keyed
`proxied:<socket peer>`, so they cannot spend the owner's window. Upstream quota
stays shared, so owner cache misses can still hit 429. Tag-filter brackets are
scanned once; nested or unmatched brackets return 400. It then checks fresh
memory, identical in-flight work, and fresh disk entries before invoking its
separate local 90/min upstream limiter. Cache and single-flight responses
therefore do not spend upstream quota; upstream-bound misses go through the
limiter, configured-upstream, stale, and sanitization paths. An unconfigured
transport serves dated stale data or a non-retryable capability error.

Overpass reserves each normalized query before its disk-cache lookup. The
initial disk lookup, upstream quota admission, fetching and memory publication
are coalesced under that reservation. A caller that joined a reservation
rejected by another client's quota retries admission with its own quota.
Stale fallback runs per response after the reservation is released, and disk
writes finish asynchronously. Settled and rejected reservations are removed
only while they still own their map entry.

Search framing and annotations request semantic map features from an explicit
source. The Overpass adapter owns bounded queries, member/tag decoding and
request deadlines; callers retain candidate ranking, outline caching, deferred
retries and scene placement. Empty, unavailable, transient and throttled
outcomes remain distinct; a data reply is refused only for its `remark`, never
for text in element tags. Traffic sources return road records and installation
sources return mapped records with freshness/saturation metadata, so their
layers do not decode upstream elements. Keyless installations use
military-area tiles. Detailed feature queries require operator-configured
Overpass.

Keyless browser validation also probes the optional Google tiles-token route.
The token client cancels rejected response bodies before returning unavailable,
so they do not remain pending in browser network observation. The Overpass gate
accepts only that same-origin route's expected 404 console diagnostic; other
HTTP and JavaScript errors still fail acceptance.

Operator-configured Overpass area and focus-footprint queries use body-level
`out geom` (with `center` for focus), preserving relation member outlines.
Member geometry is printed only inside a box around the point (6 km for
neighbourhoods, 3 km for street areas, 1.5 km for focus footprints); a
relation cut by the box does not close and falls back to its pin.
Street Traffic never uses Overpass. Installations switch once to vector
tiles after a capability miss. Annotation and location-feature sources retain
a distinct unavailable result and stop querying for that source lifetime.
`scripts/qa-overpass-offload.mjs <dev-url>` checks Austin road dots,
Camp Mabry markers/outlines, at most 12 Fort Cavazos installation markers,
an area annotation with zero console errors (and zero `/api/overpass` queries
when unconfigured), and zero browser requests to external Overpass/Nominatim hosts. It waits for
visible photoreal tilesets, dismisses first launch and measures at least 150
street-view dots within -3/+25 m of sampled mesh height, for both keyed and
keyless OpenFreeMap roads (an isolated page overrides only TomTom key availability).
Keyed Austin defaults to Hybrid (`roadSource: TomTom + OpenStreetMap`) with positive flow coverage.
It records milliseconds from enabling Street Traffic to first rendered dots at
2 km on a fresh page for each mode, plus warmed street-view timings and orbit screenshots;
`server/providers/overpass/overpassOffload.test.mjs` separately proves server-handler zero egress.
All QA modes record per-view request counts, decoded response-body bytes,
transferred bytes and browser cache hits for OpenFreeMap TileJSON/tiles and local `/api/tomtom/*` responses. `--tour` measures
Austin, London, Dubai, San Diego, Tokyo and São Paulo with the retained layers on,
at 450 m and -35° pitch (São Paulo: 1250 m), then revisits Austin to measure
cache reuse. The tour disables camera collision adjustment and asserts the actual
latitude, longitude, altitude and pitch so remote terrain cannot shift a revisit.
`--compare` captures TomTom, OpenStreetMap and Hybrid at identical close tilted
photoreal views: Twin Peaks, Lombard Street, Loop 360, Dubai and Shibuya. The
mode order rotates per view so each mode meets cold caches somewhere. It records
first-dot latency (null where TomTom has no roads), projected dots,
surface-aligned dots (-3/+25 m), floaters, sinkers and missing samples, saving
`qa-shots/compare-<view>-<mode>.png` and `overpass-offload-compare-result.json`.
The comparison also clicks a real row chip and verifies its stored preference.
`--pan` runs 20 settled Austin moves: ten 150–300 m steps, five 1–2 km steps,
and five exact returns. It records OFM requests/bytes, flow tile requests, all
local API calls and dots per move, rejects repeat XYZ downloads and any new
OFM request on a return, and checks small-pan tiles against admitted bounds.
Its TomTom session ceiling is 32 browser flow requests (0.53% of the default
6,000/day upstream budget); cached server responses also count toward this
conservative session bound. `--profile` captures cold/warm Austin at 450 m,
-35 degrees with settled mesh. Development `roads:*` phase measures include
status, TileJSON, per-tile fetch/decode, parsing and surface sample counts/CPU
time, slice maxima and cache hits. The six-city tour records first-dot and on-mesh counts
and asserts the 4 s cold / 2.5 s cached-return deadlines.
Reports go to `qa-shots/overpass-offload-result.json` and separate
acceptance/tour/pan/profile result files, with a console summary table. These are browser
session measurements; TomTom upstream usage still depends on the server cache
and budget. MB uses decimal bytes; transfer totals include response headers.

Configured Overpass responses use `overpassPayloadIsData()` for cache
admission and stale fallback: refusals and body-level errors are never data.
Identical requests share a configured endpoint sequence and last-good fallback;
all configured endpoints carry the stable application User-Agent. HTTP refusals
rotate only among those configured endpoints, honoring their cooldowns.

Street Traffic reports OpenFreeMap road failures separately from TomTom flow:
`OpenFreeMap tiles rate-limited`, `OpenFreeMap tiles timed out`, or
`OpenFreeMap tiles unavailable (HTTP 406)`. `RoadRequestError` retains a numeric
`status` (null when absent); malformed snapshots and network failures read
`OpenFreeMap tiles unavailable`, never `HTTP undefined`. Detailed-pass failures
retain the major roads and display the same upstream reason with reduced coverage.
The TomTom /api proxy reports key unavailability (503), daily budget (429),
and unreachable upstream (502/504) separately from road geometry.

### Share-link v2 layer state

- Share links carry retained camera, layer/options, panels, detection, map,
  world time and Data Library state. The live address is long v2; Copy Link
  uses compact version 1. See [the permanent wire registry](SHARE-LINK-FORMAT.md).
  Removed visual state is ignored; compact entity-follow views are rejected
  with `unsupported-view-kind`.
- The registry seals only after every production layer registers, and every
  layer has an explicit serialization disposition. Unknown, empty, or repeated
  enabled-layer tokens reject the whole layer payload (`l=` alone is the valid
  explicit-empty form); unknown option tokens are ignored. Restoration
  settles independently per layer so one failed or unavailable source cannot
  block its siblings.
- An application that registers fewer layers (an embedder with a smaller
  catalog) keeps only its own: `LayerStateCoordinator` drops enabled-layer ids
  the application did not register before it normalizes a share, saved state or
  explicit change, so such a layer is never restored, written to local storage
  or carried into a link this application shares. Options that depend on a
  dropped layer (a tracked selection) go with it. An application with every
  layer registered drops nothing.
- Layer tokens are permanent public compatibility identifiers. The reservation
  JSON ledger at `src/data/layerStateTokenReservations.json` pins all existing
  one-character assignments (all letters plus `0`, `1` and
  `2` on current `main`) even if a layer is later removed. New layers allocate
  the remaining unreserved single-character digits first (`3` through `9` on
  current `main`), then the next unreserved two-character
  base-36 token (`00` through `zz`) after rebasing onto the merge-time `main`;
  the dot-delimited v2 codec accepts both widths without changing existing
  links or the schema version. The contributor
  check reads the complete published JSON ledger from `origin/main`, including
  retired reservations, so later assignments cannot silently replace published
  ones. A base without the ledger, or with a malformed one, fails closed.
  Pull-request CI runs this check against `origin/main`.
- `scripts/qa-layer-token-twochar.mjs` simulates exhaustion of the earlier
  digit slots and injects a no-network `00` layer only into isolated dev-browser
  responses. It checks encoding, a cold-recipient reload, restoration, explicit
  OFF, and legacy-token compatibility. This is synthetic
  end-to-end evidence, not production allocation: `00` remains unreserved until
  the first eligible real layer receives it after the free digits through the
  normal allocation process and passes its own application share/reload check.
- Normal loads restore the last successful explicit UI, voice, or tool choice
  from versioned local storage. Any valid camera share wins for the current load
  without overwriting recipient preferences. Restore ownership is split by
  visibility, option/selection, camera, visual, map, and individual panel lane:
  a newer explicit action supersedes only the field it owns. In particular,
  navigation cannot turn unrelated layers off, and an option change cannot
  cancel the same layer's visibility transition. Explicit detection and map actions claim their corresponding restore lane before mutation. Invalid requests do
  not claim that lane or partially change controls.
  Direct globe pointer and wheel gestures supersede the delayed shared camera
  without aborting unrelated layer visibility or
  display-option restoration.
- The initial restore has one terminal promise spanning the camera flight,
  visual/map/panel callback work, every production layer result, . Hash writes remain
  suppressed and the startup screen continues to read `Restoring shared view...`
  until that aggregate settles. Destroy settles it as destroyed rather than
  permitting late mutation. A superseded shared visibility intent follows
  the authoritative successor chain to a terminal lifecycle result, including a
  same-target re-enable or opposite-target disable, before releasing the layer
  barrier.
- Share-link camera restoration re-applies its settled pose and requests a
  render after the flight completes, ensuring Google Photorealistic 3D Tiles
  stream at a deep-link destination without requiring manual camera input.
- Radio category persistence shares the live directory's bounded normalizer,
  including generated genre identifiers with spaces or `&` such as `Hip Hop`
  and `R&B`.
- Shared panel state starts from deterministic defaults and excludes responsive
  auto-collapse. Partial or malformed panel fields cannot import or overwrite
  recipient-local layout preferences.

### Voice Control

`GEV MIC` button (bottom UI) starts an OpenAI Realtime session over WebRTC:

- **Token flow**: browser fetches a short-lived client secret from `/api/realtime/token`; the Vite middleware uses `OPENAI_API_KEY` by default, or the signed-in local ChatGPT/Codex OAuth access token when OAuth was explicitly selected in Provider Settings, and posts the full session config (instructions, tool schemas, VAD, truncation) to `api.openai.com/v1/realtime/client_secrets`. Both long-lived credentials stay server-side; OAuth minting is loopback-only. SDP exchange goes directly to `api.openai.com/v1/realtime/calls` with the ephemeral token. With no OpenAI key the token route answers `503` with code `API_KEY_MISSING`, and the voice control shows `Needs OPENAI_API_KEY — add it in Provider Settings` in the interface language, reworded on a language change, without the microphone-permission hint.
- **Session defaults** (env-tunable): model `gpt-realtime-2` (or `gpt-realtime-2.1-mini` when the MINI tier is selected — see the model-tier entry below), voice `marin`, reasoning effort `low`, semantic VAD with low eagerness, no response interruption, context window truncated to ~3,000 post-instruction tokens with 0.5 retention ratio — the conversational window stays short because map state is fetched live per turn.
- **Shared tool schemas:** `src/voice/actionSchemas.js` owns retained action arguments; providers add description metadata and the client executes through `gevActions.js`. The catalog includes navigation, layers, panels, detection, map selection, scenes, radio, annotations, analyst queries, areas and imagery. Optional `osm_query` requires configured Overpass. Description overrides cannot replace argument types, enums or required fields.

**Allocation microbenchmarks and the Node major:** the two GC-bracketed
allocation microbenchmarks (`src/data/focusAllocations.test.mjs` and
`src/overlays/worldOverlayAllocation.test.mjs`) run on both supported Node 24
and Node 26. Unsupported majors may skip those files unless
`GEV_REQUIRE_ALLOCATION_GATE=1` is set; every supported CI matrix entry is
calibrated and therefore executes them.

- **Camera verbs** (`src/cameraVerbs.js`) — one motion slot, driven per clock tick. `move_camera` orbits/pans/tilts/rotates; `fly_route` is a cinematic dolly along an existing route annotation. `rotate_globe` rotates the world-space camera rigidly around Earth's center using its screen-up axis, preserving geocentric range and framing. Left/right describe visible globe motion, while `rotate` turns the camera in place. `tilt` swings the camera about the ground under the crosshair, so the place stays centred and the heading is kept. It tilts in place instead with no ground under the crosshair, from beyond 1,000 km of range, or while an entity is tracked (voice releases the follow camera before moving, so a voice tilt from a tracked view still pivots); pitch stays within -89° to -5°, clamped only in the direction of travel so a top-down (-90°) view can tilt up out of it. Angles and limits are the camera's own pitch; at regional range the pivot's pitch is up to about 8° shallower (the Earth curves away), so the swing solves for the pivot pitch that gives the camera the angle asked for. A pivot swing toward the horizon lowers the camera (height above the pivot is range × sin|pitch|), so the swing stops lowering it at 150 m above the pivot (not above the terrain behind the camera) and the rest of the tilt happens in place. Beyond about 17 km of range the swing never hands over to an in-place tilt (that would lift the crosshair onto the sky); it keeps the camera at least 0.5° above the place's own horizon, which from roughly 500 km stops it short of -5° with the place still centred: a tilt to an angle beyond that stops at the angle reached and says so (`pitchDeg` is the angle reached, with a `note`), a continuous tilt stops there, and a further tilt up is refused as at the limit. A zoom during a pivoting tilt scales the range it holds, as for orbit, but a zoom in stops at the range that keeps that 150 m clearance; a zoom that can move no further (that floor, the 80 m floor, or the cap: 1,000 km for a tilt, where pivoting stops, and 5,000 km for an orbit) is reported as not zoomed. A zoom during a tilt to an angle re-judges the place's horizon limit at the new range: when that moves where the tilt ends, the tilt eases from where it is to the new end (holding the camera's pitch through the range change; a camera the zoom leaves past the new range's limit steps down to it with the zoom, since past it the place would drop behind the Earth), and the zoom's result names that angle (`pitchDeg`) with a `note`. Once the tilt continues in place, a zoom moves the camera like any zoom. A tilt with `pitchDeg` (or with neither angle nor direction, which means -45°) eases to that angle; a positive angle means the same angle below the horizon. `pitchDeg` is absolute, not a step: sent with a `direction` it contradicts, the tilt is refused. An angle the camera already holds answers `unchanged` but still takes navigation, so it stops a running motion and releases the follow camera. A tilt left or right is refused. A voice tilt, orbit, pan or rotate sent while a voice `fly_to_location` is still looking up or flying ("fly to London and tilt the camera" or "fly to Paris and orbit it" arrives as two sibling calls) waits for that flight to land, up to 15 s (moving to a later fly-to in the same reply as soon as it begins, whatever the earlier one reports), so it neither cancels the flight nor gets replaced by it; if the flight is cancelled, finds nothing or times out, the user grabs, touches or scrolls the map during it, or another navigation (a location-panel search, share link or file import, which leave the flight flying) takes the camera during it, the motion is not run and says so. A motion that runs after a fly-to of the same reply has already found nothing (Gemini runs one turn's calls one by one, and passes its turn as the reply) is refused the same way rather than moving the old view; a motion in a later reply runs. `stop` and `rotate_globe` do not wait, and a motion sent before its fly-to is not reordered: it runs at once, and the fly-to's result names the motion it stopped (`stoppedMotion`). Orbit arms (`armed: 'waiting-for-arrival'`) when it starts during any other camera flight, and captures its target once the tween queue has been quiet for 0.8 s. Omitted globe direction/mode default to right/continuous; explicit values prevail. Other camera motions keep their once default. Admission requires 3D, the whole globe inside the existing keyhole circle, using the shared keyhole/projection geometry and vertical camera FOV with a rotation-local bounding-sphere cone for off-axis containment. Canvas-edge clipping alone does not block a rigid rotation or its unchanged Globe View preset. There is no altitude cutoff. An already smaller, fully framed globe rotates directly; repeated nudges, direction and speed changes recheck current framing without demanding a reset merely because ellipsoid altitude varied. A close-up or overlap refuses without moving the camera. When the unchanged Globe View preset fits, voice says “Globe rotation isn’t available from this view. You can say ‘Reset to Globe View and rotate the globe.’” without asking a permission question or automatically resetting. Explicit Reset/Show Globe View commands remain direct; an explicit reset-and-rotate request waits for reset success before requesting rotation. If OpenAI dispatches both tools together, rotation waits for earlier same-response resets and is skipped if any fails or is cancelled. OpenAI rejects later tool calls in the same response after a globe refusal, including calls arriving while globe admission is pending, and preserves response-scoped `tool_choice: none` for the refusal follow-up; Gemini rejects further tool execution, including queued sibling calls, until fresh typed input or admitted speech. Model interruption, advisory captions and microphone toggles do not release that guard. There is no pending Yes/No offer. Outside the refused response, explicit-command interpretation and avoiding repeated resets remain model-guided; a distinct model-issued reset call is not an app-enforced proof of user intent. A failed standalone reset can still be retried by the model, and a reset result does not guarantee the camera has fully settled. Before suggesting a reset, a cloned camera checks the unchanged Globe View destination against the same keyhole/depth rules without moving the live camera. If that preset cannot fit, `globe-reset-unavailable` asks for further zoom and the refusal instructs further zoom instead of a reset; this also covers ultrawide views. Unsupported view geometry or non-WGS84 projection assumptions fail closed without the closer-zoom instruction. Supported camera inputs/navigation intents cancel rotation before their action. Finite radius greater than the ellipsoid's maximum radius proves whole-arc clearance at constant centre-distance; no low-altitude swept solver is needed. The unchanged Globe View reset preset is 18,000,000 m. Terrain and buildings remain outside the guarantee.
  - **The route dolly is shaped, not linear.** A trapezoid speed profile (smoothstep up, cruise, smoothstep down, distance taken as the closed-form integral) eases both ends without changing the pace — duration is `totalM / ROUTE_M_S[speed]`, with one exception: a 0.5 s minimum keeps a degenerate route from being an instant teleport, so routes under 10 m (slow) / 20 m (normal) / 45 m (fast) fly SLOWER than the speed word, never faster. Turns bank up to **10°** (a 90° street corner settles near 7.5°), measured as a triangular pulse over a 4 s window centred on the camera so the roll leads in and unwinds after. Altitude breathes ±20 m around the 260 m mean and lifts up to 26 m into turns. Pitch is LOCKED at −32°; heading comes from a gaze that leads the path by 6.5 s of travel. `prefers-reduced-motion` zeroes the roll and the altitude shaping and keeps the easing.
  - **Invariants — do not "fix" these.** (1) **Every** release levels the roll: completion unwinds it through the ease-out envelope, and `interruptCameraMotion` zeroes it synchronously (heading/pitch/position preserved). Cesium keeps the last up vector it was handed, so skipping this leaves the user holding a tilted horizon. (2) Heading is interpolated as an ANGLE about the local up, never as a Cartesian lerp — a lerp cannot cross an antipodal pair, so an out-and-back route would look backwards for the entire return leg; `signedTurnRad` branches the exact-180° case deterministically because the cross product's sign there is a floating-point coin toss. (3) A COLD floor cell is missing data, not flat ground: route vertices carry height 0, so trusting them flies a mountain corridor at 260 m above the ELLIPSOID. The corridor warm is fire-and-forget, so the dolly ARMS — camera untouched, no teleport onto the route — for up to 1.2 s waiting for real floor data, falls back to a rendered-mesh probe (`scene.sampleHeight`) when the DEM stays cold — latched to ONE firing per flight, for exactly the cells the cache could not answer, so a route costs at most 8 `sampleHeight` calls however long it arms — and otherwise holds the launch altitude for the whole route. A corridor is only RESOLVED when every cell is accounted for: one warm cell says nothing about the ground under the other seven, and treating it as an answer lets the dolly descend to 460 m over a 1,600 m rendered surface. The probe reads the rendered surface at the current LOD (rooftops and primitives included) — a better estimate than nothing, not a guaranteed upper bound. Never descend blind. The floor is SMOOTHED in both directions for the ride while the hard clearance clamp reads the RAW sample, so a cell boundary cannot pop the eye but a cliff is still cleared on the frame it is seen. A pre-departure floor is adopted whole; one arriving mid-flight is eased onto, and the eye's descent rate is capped.
  - Pins: `src/routeCinematics.test.mjs`, with `scripts/qa-flyroute-mutations.mjs` reverting each guard individually to show it is load-bearing; rendered check `scripts/qa-flyroute-cinema.mjs` (drives the real voice runner, measures the real Cesium camera every frame, writes a labelled contact sheet).
- **Public control facade:** navigation, detection, map source, layers and Director actions share explicit ownership and currentness checks.
- **Scene context** (`get_entity_context`): selected entity from the context store, or visible entities ranked by distance to the view target (≤100km altitude); plus basemap context — view-target picking, 7-point viewport sampling, view-scale classification (global/continental/regional/metro/city/local), reverse geocoding (center ≤750km, viewport samples ≤3,000km), Google Places Nearby via `/api/google/nearby-places` (≤25km), known-landmark matching against `CITY_POIS`. Context assembly is capped at 1.5s with cache fallbacks; caches are deduped in-flight.
  - **A typed command supersedes the turn it interrupts.** `sendTextCommand` defers its `response.create` behind an active response instead of colliding with it, marks that response superseded so a late function call from it is refused rather than dispatched, and drops the old turn's queued follow-up. A refused call is still ANSWERED — a terminal `{ok:false, superseded:true}` `function_call_output` — because an unanswered `function_call` strands a pending call and deadlocks the model; the refusal creates no response of its own. A burst of typed commands coalesces into one response while keeping both conversation items. If the local channel rejects the user item, that command requests no response and adds no deferred answer; earlier accepted deferred input remains queued. Interruption and pointer preparation still happen before the send attempt.
- **Visual grounding**: at `local` view scale with no structured identity, the client captures the Cesium canvas (≤1200px JPEG, black-frame detection, double-render for freshness) and sends it as `input_image` with a strict "do not invent labels" instruction.
- **Context window**: only the latest viewport screenshot stays in context — the client deletes the prior image item (`conversation.item.delete`) before adding a new one (images are the most expensive item, re-billed every turn). Text history is bounded by the **server-side** `truncation: { type: 'retention_ratio', retention_ratio, token_limits.post_instructions }` set in `/api/realtime/token` (cache-friendly batched truncation). There is intentionally **no** client-side per-turn conversation-item cap — deleting from the front of history each turn busts the Realtime prompt cache.
- **Model tier + spend guard** (`src/voice/voiceCost.js`): hosts without the voice panel keep the `STD`/`MINI` toggle and running session-cost readout (`~$0.42`) in the heading. Panel hosts place these controls in Voice Settings and mirror warning, capped or unknown cost states in the dock heading while Voice Settings is closed.
  - **Tier selection.** `standard` = `gpt-realtime-2` (default), `mini` = `gpt-realtime-2.1-mini` (~3× cheaper per audio token). The client sends `?tier=` to `/api/realtime/token`; the endpoint resolves it through the shared registry, so an unknown, empty, or hostile value falls back to `standard` rather than reaching OpenAI as a model id. Responses echo `X-GEV-Voice-Tier` / `X-GEV-Voice-Model` (plus `X-GEV-Voice-Tier-Fallback: 1` when a bogus tier was downgraded). Persisted at `godsEyeView.voiceCost.tier`.
  - **Applies NEXT session.** The model is fixed when the ephemeral token is minted, so a live session always keeps the model it connected with; toggling mid-session only records the preference (the button title says so). The cost tracker's lifetime is the session's lifetime and its model binding is immutable from `start()` to `stop()` — rebuilding it on toggle would erase accrued spend and let repeated toggles bypass the cap. The tracker may only be replaced once the session is FULLY SETTLED (`isVoiceSessionSettled()`: not active **and** no data channel **and** no peer connection) — `!isActive()` alone is not enough, because the `error` status reports inactive while the transport can still deliver a late `response.done`. The toggle itself reads and writes only the persisted preference, never the live tracker.
  - **Env overrides.** `OPENAI_REALTIME_MODEL` / `OPENAI_REALTIME_MODEL_MINI` remain authoritative per tier, so a drifted upstream model id is a `.env` fix rather than a code change. Because an override can point a tier at any model, the client prices against the model id the server actually echoed, **not** the tier it requested. An unrecognised id is billed at the most expensive known rates plus one console warning — under-metering is what lets a cap be overrun.
  - **Metering.** Token usage from each `response.done` is folded into a per-session estimate. Cached tokens are subtracted from their modality totals; any aggregate-minus-details residual (and any payload with no detail at all) is attributed to audio rates, so uncertainty always resolves _upward_. Caption transcription (`OPENAI_REALTIME_TRANSCRIBE_MODEL`, default on) is metered into the session cost and cap in API-key sessions; ChatGPT OAuth sessions count captions without pricing them.
  - **Thresholds** (one object, persisted at `godsEyeView.voiceCost.limits`): soft warning at **$2** — amber readout plus exactly one console line; hard cap at **$5** — the session ends through the ordinary stop path (data channel and peer connection closed, mic tracks stopped) and the readout reads `Session ended — cost cap`. `0`/negative disables a threshold and round-trips through storage as an `'off'` sentinel (raw `Infinity` would JSON-serialize to `null` and silently restore the default); a corrupt entry falls back to the defaults rather than disarming the cap.
  - **Cap semantics — in-flight tools COMPLETE and are NOT rolled back.** A session-ending latch (`isSessionEnding()`) is checked at the tool-dispatch site, so no _new_ tool is dispatched once the cap trips. `extractFunctionCalls` yields at most one call per event, so that single check covers the whole batch. A tool already executing may still finish its map mutation (a camera flight, a layer toggle, an annotation). This is deliberate: unwinding a partially applied map change has no safe general implementation, and a half-reverted camera/layer/annotation state is worse than a completed one.
  - **In-flight response at teardown → the accounting is INCOMPLETE.** Usage only arrives with `response.done`, which never comes for a response cut off by teardown (`stop()` closes the peer connection, and the server cancels rather than completes it). Rather than invent a token count for it, the tracker is marked `incomplete`: the chip shows a trailing `*` (`~$1.00*`) as a see-note mark and the tooltip carries the reason. Deliberately **not** presented as a lower bound — the estimate can also run high (residuals and unrecognised models bill at worst-case rates, and sub-cent totals round up), so it is partial rather than directional. There is no teardown drain: `pc.close()` closes the data channels a drain would listen on.
  - **⚠️ Model ids and rates are external facts** read from OpenAI's model + pricing pages and marked VERIFY-AT-RELEASE in `voiceCost.js`.
- **Reliability**: tool-call dedupe (2.5s window across call/item/args keys); response-create queueing that respects active responses and defers follow-ups when the user starts speaking; per-tool follow-up instructions so the agent confirms only what actually happened (zoom confirms only on `ok=true`).
- **Diagnostics**: every client/server event is posted to `/api/realtime/debug-log` and appended to `.gev-logs/realtime-conversations.jsonl` (gitignored) with secret/image redaction; last 30 errors persist in `localStorage` (`gev-realtime-errors`); `window.__gevVoiceCommands.getDiagnostics()` in the console. The debug log omits transcripts, text, tool arguments and complete tool-result bodies (including serialized function outputs) unless `GEV_VOICE_LOG_CONTENT=1`; tool names, call IDs, protocol event metadata and usage stay in the log. `turn.span` debug records carry generation and playback latency, silence, preamble and word-count figures.
  - **Visual-context escalation** (OpenAI Realtime): when a response's last tool result is a `get_entity_context` answer, a tool output from that response was sent and the data channel is open, it logs one `viewport_context.decision` with `contextId`, `send` and `reason`, plus `viewScale` and, when `send` is true, `kind` (`viewport` or `crop`). Decision reasons: `structured-identity-sufficient` (structured context made an image unnecessary), `view-scale-not-local`, `structured-identity-missing` (requests a viewport), `pointer-crop-eligible` (a pointer answer with no identity; requests a crop, and the crop checks below decide whether one is sent), `pointer-identity-present` and `pointer-missing`. A send decision is followed by exactly one outcome with the same `contextId` and `kind`: `viewport_context.result` (`sent`, `data-channel-send-failed`), logged as soon as the send returns, or `viewport_context.skipped`. Pointer-crop skips are `pointer-not-fresh` (no snapshot, or a stale one), `pointer-not-ground`, `pointer-off-screen`, `pointer-scale-not-useful` (zoomed out past `local` or `city`), `pointer-already-requested` (the most recently requested snapshot again: already sent, still being captured, or an earlier attempt for it threw), `pointer-expired`, `pointer-pose-unknown` and `pose-changed`; dropped captures are `capture-unavailable`, `session-reset`, `superseded` (a newer request or turn), `channel-lost` and `frame-stale`; a step that throws before an outcome closes the pair with `error`, and the caller then logs `viewport_context.failed`. Direct calls to the crop or image senders log their skips with a null `contextId`. Decision and outcome are separate records, so the debug-log rate limit can drop one half of a pair. Payloads are static codes only, never image data, tool payloads or user text, and other tool results log nothing here. Gemini Live uses a different gate in `geminiSession.js` (no pointer crop, a 1 s throttle), which is not instrumented.
- **Counting semantics:** every answer names its scope, counts the full admitted
  loaded set rather than the displayed list, and retains coverage/freshness
  caveats. Named-place radii and view/area scopes are explicit. Unknown and
  unavailable counts are not reported as zero. Follow-ups preserve the original
  scope unless the caller supplies another.
- **Degradation**: Selecting OAuth without a usable local ChatGPT/Codex sign-in starts the local `codex login` browser flow, polls for the resulting local token, and selects OAuth when sign-in completes. If the Codex login flow cannot start or does not complete, the rest of the app is unaffected.
- **Login lifecycle and storage**: one pending Codex login is shared by the login and status routes. Process failure, success without readable credentials, and a two-minute timeout each report a clear failure; timeout and server shutdown cancel the owned process. The launcher resolves `CODEX_HOME` before changing directories and refuses a mismatched `CODEX_AUTH_JSON`. GEV reads file credentials only, never writes or refreshes them, and does not require the vendor refresh token. Expired access tokens report `CODEX_OAUTH_REAUTH_REQUIRED`. OAuth status and login routes also use the same-site request gate.
- **Auth button focus**: changing voice auth updates the existing controls in place. Enter, Space, and mouse selection keep focus on the auth button; Tab then follows the normal control order. Pending sign-in blocks repeated activation without removing the button from the focus order. Completion does not take focus from another control or discard text in the key fields. `scripts/qa-voice-auth-focus.mjs` checks these paths in Chromium with fixture sign-in responses.
- **Support boundary**: the local OAuth option is experimental. OpenAI's documented Sign in with ChatGPT plan-sharing inference endpoint is `/v1/responses`; support for third-party reuse of Codex credentials at `/v1/realtime/client_secrets` remains unconfirmed. Technical success does not establish a supported auth or billing contract.

Realtime voice composes separate connection, response/tool, Radio handoff, input
and audio-meter, cost, viewport-context and diagnostic owners. Stopped
connections, stale offers and delayed captures cannot affect a
replacement session; audio meters release failed initialization and reject revoked
frames. Delayed action results and post-capture continuations cannot resume a
stopped conversation or send output into a replacement. See [voice ownership](VOICE-OWNERSHIP.md).

Voice controls compose a supplied action runner and connection controller.
Realtime token and SDP requests live in a configurable backend, with independent
transports and cancellation through response parsing. Stop and application
teardown abort pending connections; reconnect requests a new client secret.

Voice controls bind to a protocol-independent session factory. The default WebRTC adapter carries the Realtime connection, push-to-talk, cost controls and radio handoff. Session subscriptions expose state, transcript, action call/progress/result, interruption, completion and turn-metrics events; stopping or replacing a session cancels pending actions. An active session's normal Stop publishes one idle transition, including adapters that emit their own terminal state; a restart triggered by that transition keeps ownership of its new startup state. Alternate adapters can use the same controls and action runner.

The standalone app offers OpenAI and Gemini Live through the **AI Provider** setting, shared by voice and typed chat. Gemini keeps its permanent API key on the local server and mints a short-lived, single-use credential with server-owned instructions and the standalone action catalog. With no Gemini key the token route answers `503` with code `API_KEY_MISSING`, and the voice control says `Add a Gemini API key in Provider Settings` without the microphone-permission hint. Voice status and error messages keep the message as given on the session's `state` event (`sourceDetail`, English catalog text when it is the app's own, with `sourceParams` for its placeholders), beside the worded `detail`, so the voice control words them again after a language change. Typed-chat errors and the chat panel are worded once. Its native WebSocket adapter supports open microphone and push-to-talk input, streaming audio, captions and the action runner. In push-to-talk, a tool call that arrives with no input, reply or tool result outstanding is answered with a failure and never runs, and neither does any other call in the reply it starts; open-microphone turns start on Gemini's server-side activity detection, which reports no boundary to check. Switching providers ends the old conversation and releases its microphone and connection; only the input mode carries over. Gemini uses bounded shutdown draining and explicit manual restart, without automatic reconnection or a promise of uninterrupted session duration. Hosts that do not opt into the provider facade keep their default or custom adapter.

#### Voice panel and typed chat

The opt-in voice panel shares Preview and Voice Settings, with browser-local
Preview and inactivity preferences. Voice-requested timeout changes apply directly
without a confirmation question; results distinguish a live change from a saved
browser preference. `set_voice_inactivity_timeout` accepts integer minutes from 1–60,
or 0 for None. Named `voice-settings` and `voice-preview` targets open the requested voice UI. Newer manual choices, Stop and provider replacement prevent an older operation
from revealing its UI. Ambiguous requests to open settings ask whether the user
means Voice Settings or Provider Settings before opening either panel. Named
Voice Settings applies directly; Provider Settings opens the local
provider dialog when available. Visual Presets opens the Visual panel,
while Scenes (the Authoring panel) targets saved scenes. Selecting Preview does not enable a disabled
Preview preference. Unverified speech captions use the localized Recent
speech label; ordinary user captions retain YOU. Caption attribution does not
control tool dispatch.

Voice inactivity waits for local input, output and actions to become quiet.
A matching OpenAI response that explicitly completes without audio can restore
idle eligibility; completion of an audio response does not prove playback has
drained. Missing or ambiguous output evidence remains conservative. Gemini
retires its per-audio observer wrappers on close, replacement or session end,
so repeated Stop/Start does not retain old audio instances until the panel closes.

Automatic Voice Preview uses output from the active mounted provider, including late replies that may answer an older request. Manual panel choices remain until genuine local input rearms automatic presentation. Preview stays off when disabled, retires on Stop or provider replacement. In the panel, the last reply stays until the next turn replaces it; only the voice card floating on a control without the panel hides 14 s after its last update. Display events do not grant command authority.

Typed chat sits beside voice in the dock. Chat replies are silent and never
request microphone access. The first message connects with the selected
provider and runs the same map actions as voice through each provider's text
API: OpenAI uses `OPENAI_CHAT_MODEL` (default `gpt-4.1-mini`) and needs an API
key; Gemini sends a text-only `generateContent` request with
`GEMINI_CHAT_MODEL` (default `gemini-3.5-flash-lite`) and never starts Live.
Only one mode runs at a time: the microphone closes chat, and opening chat
stops voice. Enter sends, Shift+Enter adds a line, and Up or Down at the start
of the field recall recent messages and restore the draft. Attachments are up
to four map-layer references or UTF-8 TXT, Markdown, CSV, JSON and GeoJSON
files, 10 KB in total, sent only with the message; a layer reference names
the layer without exporting its records. The conversation and recent commands
stay in memory for the page.

The chat routes answer a missing key with `503` and code `API_KEY_MISSING`.
OpenAI chat can only bill `OPENAI_API_KEY`, so while `GEV_PREFER_CODEX_OAUTH`
pins OpenAI to ChatGPT OAuth it answers `503` with code `CODEX_OAUTH_REQUIRED`
instead; Gemini chat is unaffected. An upstream `429` or `503` keeps its status
and passes on a `Retry-After` given in seconds, capped at an hour; the chat
names the wait, and a throttled reply carries code `RATE_LIMITED`. A refused
key or account stops reaching the provider for a minute, unless the configured
key changes: `API_KEY_REJECTED` for a `401` or Gemini's `400` with reason
`API_KEY_INVALID`, `ACCESS_DENIED` for a `403`, and `QUOTA_EXCEEDED` for
OpenAI's `429` `insufficient_quota`. Each refusal answers `502` with its code,
and the chat shows a matching message.

Chat and the voice panel sit above the dock or dock into the right rail's lane,
which hides the rail until the panel minimizes or closes, or a rail panel opens.
A newer explicit card selection stays authoritative while an action runs, and steps a panel docked in the lane down to its bar so the rail
shows it; a panel above the dock leaves the rail in view and stays as it is.
Minimized panels always sit as a bar centred above the dock; restoring returns a
docked panel to the lane. Panel height animates when one panel replaces the
other or the voice view changes. Minimized voice shows the last sentence from
each side, and the empty Voice Preview suggests things to say until voice
starts. Settings opened from chat keep chat's frame and show the shared AI
provider, the quick-commands option and then the voice preferences (Voice
Preview, inactivity timeout and model tier), so they stay in reach while
Preview is off, with Back to chat; voice Settings show Back to voice. Switching
AI Provider keeps that view: Settings opened from chat stay chat's Settings,
in chat's frame, for the new provider. Escape steps back from either Settings view, closes Voice
Preview, and does nothing in chat. Closing chat ends a typed session, and the
voice panel's close turns voice off. Opening chat or closing the voice panel
also clears a voice error left on the dock. Asking the assistant from chat to open
Voice Settings or Voice Preview puts chat away, minimized or not, and shows the
voice panel; the typed conversation and its running reply carry on, and the
chat button brings them back.

#### Speech and the voice card

Voice speech: `src/voice/speech.js` adds `{ say, display, referents?, schedule? }`
to layer toggles, fly_to_location, frame_overhead,
get_entity_context, annotate_map and analyst_query. Analyst speech and the card
share one bounded, lossless count/scope headline; combined flight, military and
and partial answers name the unanswered layers. `get_current_view_state` lists enabled layers only.
The spoken view state (ellipsoidal camera height) and the ALT tag of the local
HUD summary line (height above mean sea level) each round their own height to
the meter before choosing m or km, so either one reads "1 km up" or "1.0KM",
not 1000 m, from 999.5 m.
FIRMS entity labels are English in shared context and tool data;
voice-card titles and pointer presentation translate those known labels at display
time, while arbitrary names and callsigns stay untranslated.
The model-free `gods-eye-view/agent/world-packet` export exposes
`getWorldPacket({ viewer, styleManager, dataManager, sceneDirector })` to
non-voice consumers. It reads the same enabled-only state and feed
provenance before voice adds speech/card fields, with no new network requests
or mutations.

The voice card nested in the mic control (`voiceCard.js`) shows captions, plan
steps and the result. `resultDisplay.js` is the one adapter from a result to
the card: builder results show as built, and analyst results show a title
with their scope, window and caveats. Caveats are on the card; the model speaks
one only when it changes the answer, and always says lower bounds and partial
answers. `narration.js` speaks one
code-authored line for the current step of a tool still running at 1.5 s
(out of band, never after the result). Tools that report steps: layer
toggles, place lookups and annotate_map (finding,
outlining). Other tools get one "still working" line at 8 s. The
earcon plays in push-to-talk only. A claimed Space hold while the assistant
speaks is a barge-in (WebRTC cancel + audio clear), refused while Radio holds
the speaker (`mayVoiceClaimSpeaker()`). Progress lines stay outside the reply
lifecycle and Radio handoff.

Numbered analyst targets resolve from current layer records, including layers
without pick/context lookup; numbered annotations retain their resolved coordinates.
Requested analyst lists and rankings may speak up to three returned items and
values in result order alongside the count and its caveats. A rejected current
action emits a failure result to settle its card; cancelled turns remain silent.
Coverage grading validates calls before accepting an expected capability match.
The voice manifest includes Street Level visibility toggles; its imagery has no
analyst query or entity-context records.

#### Point and ask

Point and ask: `pointerContext.js` reads what the cursor is on. A Space hold
is the pointing gesture: its keydown snapshot (released with the key) is sent
as an inert `pointer_context` item with the target, with reticle and chip.
Open-mic speech and typed turns count only a pointer that moved on the map in
the last 5 s and send only the kind (`pointing:"entity"`/`"ground"`); the chip appears when a tool
resolves it. Losing the pointer sends one `target:"none"` item. `deixis.js` resolves `'pointer'` in
fly_to_location queries, get_entity_context scope, analyst_query
`scope.kind` and annotate_map targets, plus `referent:n` from the latest
numbered result (`referents.js`, cleared at session end). A new result set (an analyst count) replaces
the numbered list even when it is empty. Only the five rows numbered on the
card are resolvable; `-1` means the fifth/last visible row. Navigation accepts named queries and numbered references; empty targets are rejected. A reticle marks the
point during the turn and the voice card shows "THIS"/"HERE"; both hide in
recording. A ground-only pointer lookup at local/city scale sends a ringed 512 px crop in
the one retained image slot, dropped if the camera moved or a newer capture or
turn started. The pointer path makes at most two bounded fresh-frame requests so
a slow render loop can recover without accepting a stale frame; a missing camera
identity, expired snapshot, invalid geometry, black frame or oversized payload
fails closed. screenX/screenY against the crop are mapped back to the canvas. Harness: `qa-voice-routing.mjs --layer deixis`,
`--layer deixis-live`, `--layer behavior --deixis-only`.

#### Voice areas and layer actions

Voice areas live in a store owned by the action runner for the page (`src/data/areaStore.js`); the model gets an `areaId`, a rounded bounding box and a summary, never geometry. `resolve_area` (`src/voice/areaActions.js`, `src/data/areaResolver.js`) checks the store, bundled Natural Earth regions, then bundled countries and states by name — a name several prominent units share returns up to four candidates unless the view is inside exactly one — and then the annotation outline ladder (`resolveAnnotationTarget`: bundled counties, Census places and neighborhoods, the guarded `/api/geocode/outline`, and Overpass only when configured). Administrative geometry is stored only when its source identity agrees with the requested unit, by name or by a form the bundled matcher reads as that unit at its level ("State of Texas", "Province of Bagmati", "USA", "UK"; not "Great Britain" or "Korea"); stale, mismatched, synthesized or otherwise unverified administrative boundaries are refused rather than relabelled. Clarification IDs use the bounded `ne:<kind>:<slug>` grammar and are accepted only from the current resolver's candidate memory. A lookup past 8 s answers `AREA_TIMEOUT` and keeps filling the caches. `around=true` asks the same ladder for the grounds enclosing a landmark (Nominatim, then the OpenFreeMap area holding it) and otherwise stores a 250 m buffer marked approximate. `analyst_query` scopes add `area`, `drawn` (newest draw-tool outline) and `annotation` (newest or named outline); region scopes use the same resolver within 3 s. Drawn outlines are a simplified copy (≤1,200 vertices); counting reads the stored geometry (`src/data/areaGeometry.js`). `find_imagery` (`src/voice/imageryActions.js`) sets the Recent Imagery box from an area, the view or the turn's pointer snapshot and pins the best acquisition; any hand change to the panel or explicit layer OFF while it searches ends the request (`DISPLACED`) without pinning or success narration. `osm_query` asks `/api/osm/features` for one curated preset in a bounded box; the route answers `OVERPASS_NOT_CONFIGURED` without an operator Overpass. Results go to the session-only `osm-places` layer and become the analyst's last answer; a list capped at its limit stays incomplete in follow-ups, which keep its "listed the first N" caveat and report counts as floors. An explicit OSM Places OFF while the provider is pending aborts the work and prevents re-enable, result, credit and follow-up-memory commits. The voice answer deadline also aborts the client provider request, so the caller does not leave a timed-out request without a cancellation owner. The server's whole search (22 s across every configured endpoint, with Overpass told 20 s) ends before that 25 s deadline, because a browser that stops waiting cancels the upstream query and leaves nothing cached for a retry.

`src/voice/layerManifest.js` declares each catalog layer's voice capabilities: spoken aliases, `toggle`, in-view `context`, and analyst `query` fields with type and unit, or `noQuery` with the reason. The `set_layer_visibility`, `show_data_layers_menu`, `get_entity_context` and `analyst_query` layer enums, the runner's alias table and the analyst field hints are generated from it. `src/voice/layerManifest.test.mjs` fails when a catalog layer is neither listed nor named in `VOICE_OFF_LAYERS` (only the two scene-driven Bhote Koshi layers). `set_panel_open` also opens `weather-panel` and `recent-imagery-panel`.

### AI HUD Summary

- HUD `SUMMARY` readout requests a five-word intelligence-style summary from `/api/openai/hud-summary` (model `OPENAI_HUD_SUMMARY_MODEL`, default `gpt-5-nano`, minimal reasoning).
- Input: place/street/nearby-place labels, enabled layers and `feedProvenance`, with layer names as the user sees them; outside English the narration note and per-layer state ids are left out (`overall` carries the state). No model call without a place, street or nearby-place label: the deterministic line is shown.
- Place-name lookups: the HUD looks up place names for the view only when the summary can use them. The page asks `GET /api/openai/hud-summary/status` once; a server without an OpenAI key answers `{ configured: false }`, and the HUD then makes no reverse-geocode or Nearby Places request until the page reloads. A server without the route is asked once, and an unconfigured summary reply stops the lookups the same way. Each lookup reverse-geocodes at most two points: the view center alone below 10 km, the center and one viewport point up to 750 km, and two viewport points up to 3000 km; Nearby Places is also added below 25 km. A lookup is reused until the view center moves a quarter of the visible width, the camera's distance to the center doubles or halves, or the camera crosses one of those heights. The width is measured from the camera's distance to the view center, so terrain and tilt scale it. A reused lookup asks again only for what it did not get (a timeout, a failure, an empty answer); everything else is a cache hit. A small pan over a reused lookup repaints the last AI reply instead of asking for a new one. A host passing `cachedOnly` keeps reading every cached sample. These limits do not apply to voice context lookups.
- Language: the HUD sends `locale` (part of the dedupe signature); the proxy keeps a shipped locale, English otherwise. Switching language in place drops the reply and aborts the request in flight, so the next tick asks again.
- Reply: `{summary, feedState}` (`text.format` JSON schema, `feedState` a snapshot state or null). A view that is not nominal needs the matching `feedState`. The HUD adds its own translated tag, state first and layer names last (`STALE | … | LIVE FLIGHTS`), so the warning is never clipped. Outside English a reply falls back when it carries a feed-state id, a translated layer's English name or id, only Latin letters in a non-Latin language, or, with every feed healthy, the UNAVAILABLE word.
- The model is asked for at most five words; the proxy keeps up to 80 characters, or 20 for Japanese and Chinese, cut at a word boundary unless the first word is longer. It does not count words, since the model reads a name like Rue de Rivoli as one. Errors and the 5 s timeout fall back to the deterministic line; a camera move during typing shows that line instead of the fragment.
- `partial` is a feed state of its own, ranked between `fallback` and `nominal`, so one partial layer, or partial plus nominal, reads partial, not off or nominal (HUD, voice view state, `analyst_query`, `brief`, the agent world packet). Its narration note says coverage is incomplete rather than not live.
- A summary asked for before the camera starts moving never paints over the next view: `moveStart` marks the summary dirty and bumps its revision, as `moveEnd` does, aborts the request in flight and stops a reply still typing; neither a reply nor a fallback line (on an error, the 5 s timeout, the abort, or a failed context build) paints once the revision has moved. A dropped request forgets its signature and a timeout counts as a failure, so the next 15 s tick asks again even over the same place. An interrupted typewriter reply also forgets its signature; fully displayed answers remain reusable.
- The LAT/LON degrees-minutes-seconds readout rounds the coordinate once, to hundredths of a second, and then splits it. A value within 0.005" of the next whole minute carries into the minutes and degrees, so `-122.35` reads `122°21'00.00"W` rather than `122°20'60.00"W`.

### Omnibar

The desktop Omnibar sits above the footer with the existing mic and chat
buttons on either side. Suggestions open upward. On phones the same dock spans
the width above the World Timeline and tab bar, with 44px targets, rises above
the on-screen keyboard and steps aside while a sheet is open. While voice is on, the desktop field shows
three audio traces in place of the search text and icon. The thinking dots
sit on the field's top edge. World Time appears immediately above the dock
and hides while suggestions, chat, or voice settings are visible. `/`
focuses search from outside a text field, as do Cmd+K on macOS and Ctrl+K
elsewhere (Ctrl+K on macOS is left alone); none of them takes focus from an
open modal dialog or from inside a dialog such as the guide; a modal dialog
kept on the page inside a hidden container is closed and does not count. While voice is
on, the suggestions give way to the waveform but an error stays shown. The map credits stay on the
Power Up row in the ordinary desktop layout. Detection and map controls stay in Visual.

The field offers places, latitude/longitude and grid coordinates, named map
entities, and layer controls. The strip can show cities and landmarks,
nearby small places from the bundled Wikidata packs, selected items and
drawing shapes. The cities of a state or country are those inside its
extent and in its country (by the ISO code Photon returns); with only one of
the two known, that one decides. Selecting a
guided result highlights the existing app controls. "Show me how", "how do
I …" and "how to …" find a walk by the words people use: a layer's name
("how to turn on transit"), or a feature's (`FEATURE_TOPICS` in
`src/ui/omnibarRows.js`): the
map underneath ("change the map", "switch to OpenStreetMap"),
north or the compass, tilt, the globe or a reset ("get back to the globe"),
sharing, clearing all layers, and drawing and measuring ("how to measure
distance": open Utilities, press Draw, pick Line for a distance or Area for
its size). A leading `>` opens the
command menu; use it for exact layer commands such as `> show transit`.

The rows come from one pure pipeline, `createOmnibar` in
`src/ui/omnibarRows.js`: the line is normalised once (`normalizeLine` in
`src/ui/omnibarIntent.js`, through `readLine` in `src/ui/omnibarRows.js`:
full-width forms folded, curly apostrophes made straight, a closing full
stop or "!" dropped (an initial's kept, as in "Washington D.C."), and a
"please" before or after a request dropped, never one in a name ("Please
Touch Museum", "Pretty Please")), read once (`parseOmnibar`), turned into
rows, and ordered by the Enter rule; the same reader decides what may go
to Photon and what is a count request. A whole line searched as a place is
searched as typed ("Paris, Texas.", "Yahoo!"). The
component (`Omnibar.vue`) supplies the layers, Photon's answers, the map's
items and the selection, and runs the chosen row; the strip of chips under
the field (landmarks, cities of a region, villages, recent places, draw
shapes) is built in the component from the same normalised line. What Enter does with no
row chosen follows one rule, in `src/ui/omnibarEnter.js` (`enterDefault`),
pinned by an input-to-outcome table in `src/ui/omnibarRows.test.mjs` and
by the mounted table in `src/ui/commandDock.test.mjs`. Only the first row can be the default; an
empty field and a bare `>` have none; the pointer never chooses a row
(hovering then pressing Enter runs the default, a click runs the row), and
the arrow keys choose any row. Enter performs an action (a plan, a layer
switch, a command, Ask GEV) only when the line asks for it outright:

- the action's own clause starts with a verb from the one list
  (`ACTION_VERB` in `src/ui/omnibarIntent.js`, read in any letter case by
  `hasActionVerb`): show, hide, turn, switch, toggle, enable, disable, add,
  remove, display (with something after it), play, start, open, close,
  listen, tune, mute, unmute, draw, measure, share,
  copy, reset, silence, pause and the like, or a clause
  ending in "on" or "off" ("radio off"). A map, camera move or
  layer followed by "on" or "off" reads as that switch ("orbit off" stops the camera,
  "maptiler off" runs nothing), never as a place called "off"; words that also start names count
  only alone or before what they act on ("clear the map", "zoom in",
  "tilt", "orbit", "stop the radio", "kill the radio", "face north"). Verbs
  are read per clause, so a verb inside a place's name asks for nothing
  ("radio near Clear Lake", "radio in Show Low", "radio near Stop,
  Arkansas" search the place). A layer is asked for only by a switch (show,
  display, add, enable, turn or switch on, hide, remove, disable, turn or
  switch off) right before its word: "Show Low radio" and "Kill Devil Hills
  radio" name places, and a verb with a name left beside its keywords asks
  for nothing else in its clause ("Show Low noir", "Start Point noir",
  "Track Hill noir"). A clause joined to a "go to"
  clause by "and" or "then" counts as asked ("go to Paris, Texas and
  noir");
- or it is a command's exact label, alone or after `>` ("North up", "Noir",
  "> Clear all layers"). A command row runs on nothing else: a bare switch
  verb ("hide", "turn off", "disable") only lists what it could switch;
- or a data layer's whole shown name or synonym alone, which names that
  layer as a command's label does ("transit", "earthquakes", "Satellite");
- or, for Ask GEV, it is a real question: it ends with "?" (full-width
  "？" and Arabic "؟" too), has a word of two letters or more, and has a
  question's form (below), or two words in a
  non-Latin script; or five Han, Kana or Hangul characters ("what?", "??",
  "N Y?", "New York?", "Truth or Consequences?" and "東京都？" are not:
  Ask GEV is offered first and Enter runs nothing; small talk such as "what's up" or "how's it going" is never one); or, without "?", it
  starts with
  what/where/when/who/why/how/which followed by is, are, was, do, does,
  did, can, could, should, would, will, 's, many, much, far, long or to,
  then has a word about something ("what is here", "how far is paris"; not
  "what is", "how to", "who is it"), and is not written as a name (three
  words or more, each capitalised: "Where Is My Mind"). A line starting
  with an auxiliary and a pronoun or determiner (is it, can you, do it…)
  asks only with "?": without it, Ask GEV is offered first and Enter runs
  nothing ("can you show me", "is it raining in tokyo"), and with a capital
  after its first two words it is a name and searches the place ("Can You
  Imagine", "Do it Best Hardware"). "Can Tho City" and "Is Kinabalu Park"
  are places. A line
  with a comma and no "?" is a place ("Why, Arizona"), never a question.
  Any other line, small talk and question words included ("why", "help",
  "what cheer", "List"), still offers the place row first, with Ask GEV
  after it.

A whole layer name with a place after near, in, around, over, across or
above ("transit near Tokyo", "earthquakes above m5 in japan") asks outright
too; after "of" or "at" the line may be a name and the whole line is
offered as a place first ("Planes of Fame Air Museum", "Boats at Sea"). Keywords without a
verb ask for nothing, however many clauses they fill ("New York City
noir", "Fire and Rain", "traffic near austin, north up"): with a
place after near or in that place is searched, and otherwise the whole
line is offered as a place first ("Storm Lake and Spencer", "Thermal and
Indio"), the plan after it. Draw opens on Enter only for "draw" itself or a
draw verb with something to draw ("draw a line"; not "Draw Bridge"), and a
guided walk found by forgiving a typo, or on a line written as a title
("How To Train Your Dragon"), is offered, never run. A switch verb before
a capitalised name that names no layer is a place ("Remove Island",
"Toggle Inn"). A
layer row runs only when the line names that layer before any other, by a
whole word of its shown or English name (never its id, and not a word of
kind such as local, global, live, world, new, open, data, map, view or
level) or a synonym, with a plural "s" allowed from four letters
("transit" yes; "a", "display", "Local", "Global", "new" no). "show
transit" with Transit already on offers Transit, which then
switches nothing; Words about a layer after a switch are no place ("show radio
stations", "show transit here"); without the switch the line may be a name
("Train Station"). A line of more than six words left over as a
place (ten with a number in it), or of more than eight words that asks for
nothing outright, is a sentence (pasted text, a remark): it is never sent to
Photon, Ask GEV is offered, and so is a row that searches the whole line as a
place when picked ("San Miguel de las Piedras Primera Sección"); Enter runs
neither. A word that is
both a bundled place's name and, alone, a command or layer word
(`PLACE_WORDS` in `src/ui/omnibarEnter.js`: Bike, Hurricane, Normal, Rain,
Ski, Street, Thermal) searches the place first and offers the switch
second. With the list, no bundled name (139,502), alone or with " radio"
or " transit" after it, defaults to anything but a place in the mounted
Omnibar; a test samples about 2,000 of them. Some actions need more: sound (the Radio layer and command),
clearing the map, closing panels need a verb or their exact
label ("turn on radio", "close all panels"; not "radio near
tokyo" or "Radio, Tokyo"), and the microphone, sharing the view, resetting
it and the globe view need their exact label ("Talk to GEV", "Share this
view", "Reset view", "Globe view"; not "mic", "share", "home" or "start
over").
Otherwise the place row is the default and moves first ("Thermal,
California", "radio near tokyo" searches Tokyo), and any plan or command is
offered after it; a line with neither ("hi", "NY", "?") runs nothing. "hide everything near tokyo" clears the layers and flies to
Tokyo. "hide everything except transit" (or "all but", "other than", with
"turn off", "clear" or "remove") switches off every layer that is on but
the ones named, on Enter, or says no other layers are on; with a layer to
keep that is not read, nothing is switched off and only Ask GEV is offered.
"remove transit from the
map" is "remove transit", after hide, remove,
turn off, switch off or disable, and after clear only for the whole map
("clear everything except transit from the map", "clear the layers from
the map"; "show me the view from the map" is a question), a doubled verb ("hide hide everything") is read
once, and a grid reference after "near" is the place ("transit near 14R PU
2090 4906"). "goto" requires a place after it ("Goto" alone is a town). A row chosen with the arrow keys is kept by its key while rows
arrive above it, and the default comes back if it goes away. After a row
runs with Enter, the field empties and keeps focus for the next line on
desktop; a tapped or clicked row lets go of it, and on the phone shell any
row does (so the keyboard does not stay over the map), and so do Ask GEV, the mic, a guided
walk, and any row while drawing is on (the draw tool reads Enter, Backspace
and Esc). Escape closes the list, and on an empty, closed field lets go of
it, so the app's own keys work again. While voice
is on, the list is closed (not expanded) and Enter runs nothing.

After "go to" (or "fly to" and the like) the rest of the clause, and a
following part after a comma that has no verb, is the place, read before
any keyword in it: "go to Thermal, California" only searches there. A
request ending that clause is peeled off and offered as a plan after the
place: "in", "with" or "at" and a map or layer ("go to tokyo with traffic", "go to London with transit"), a switch and a layer ("go to tokyo show
transit"), or a comma part that is exactly a style, map, camera move or
layer ("go to Tokyo, north up"). A line with one keyword and no verb beside
the rest of a name ("Tilt Cove", "tokyo traffic", "Hurricane, Utah") offers
the whole line as a place first and the plan second. When that keyword
starts the line with no comma after it and the rest is only a word for a
kind of place ("Fire Island", "Radio City"), it begins the name: the place
and the layer are offered, and no plan goes to the rest ("earthquakes
japan" and "traffic city hall" keep their plans). Further places joined
with "and" are offered as their own rows. Retained loaded items matching the line are offered alongside places. An unrecognized explicit command
stays in search. Questions can be sent through Ask GEV, which uses the
existing typed chat.

Han, Hangul and Kana names are looked up from two characters (東京), others
from three.

Plans run step by step, and a layer step reads the layer's state when it
runs, not when the line was read. A step the app refuses (an action
answering `ok: false`, a layer switch answering `false`, a globe action no
connected owner answers, a panel to open with no rail button) stops the
plan and shows the same error under the field as a single action, with
the action's own short spoken reason (`say`) when it gives one and the
interface is in English (the runner speaks English, so other languages
get the translated message alone); a flight cancelled by a newer
one stops the plan quietly. A running plan is superseded, and none of its
later steps run, when the field's text changes, another row or chip is
chosen, Escape is pressed, the field is reset after a finished choice, or the
Omnibar unmounts. Focus leaving the field (a click on the map, the mic, the
search shortcut) does not cancel it. The guide's placement check pauses
while the tab is hidden.
A place search on its own runs through Location and shares its cancellation
and errors, keeping the separate Location draft intact.

While typing, a short line (six words or fewer, ten with a number in it
as an address has, no `?`, not a command,
coordinates, a hex code or a callsign such as UAL2110 or N123AB) is sent to
Photon for place suggestions (the suggester itself never sends a line of
more than eight words, or ten with a number): at most one request every
500 ms per tab,
and none for a minute after a refusal. Photon is the keyless geocoder the
place search already uses; a submitted search is not part of this spacing.
A line that may be one name ("Satellite Beach") is looked up whole. While
its suggestions show, or a recent-place chip that came from them, the
OpenStreetMap credit shows too; recent chips from the bundled packs credit
Wikidata. A suggested house is named by its number and its street (or,
without a street, its locality, district or city) in the order its country
writes them: "10 Downing Street", "Hauptstraße 12". A picked suggestion is
flown to at its own scale, the same whatever the map draws
(`pickedPlaceFraming` in `src/locations.js`, from the kind and extent Photon
gives it): a city or region frames its extent, checked as a searched one is
(`placeFramingViewport`); a natural feature (a strait, a lake) frames its
extent, or a swath when it is region-sized; an airport is seen from a 3 km
range (about 1.7 km up), a park or neighbourhood from 1.4 km, a street from
900 m, and a house or shop from 250 m, as typed coordinates are. A city or
region with no extent is seen from 12 km or 400 km. Nothing typed is held
back as private: what is typed goes to place suggestions, the place search
and Ask GEV as any other line does. A place's name is six words at most, or ten
when it has a number in it (an address: "1600 Pennsylvania Ave NW
Washington DC 20500"). The places picked from the Omnibar's rows and chips that carry a position
(a typed name searched as a place, or a plan's place, is not kept; the last 20:
name, position, a suggestion's kind and extent, and where the name came from) are kept in this browser's
`localStorage` under `gev:omnibar:recent-places` for the strip; nothing
clears them but the browser's own site data. Setting `PHOTON_URL`
empty turns the suggestions off along with it. Small places come from the
bundled Wikidata packs and are never looked up online; a small place with
the name of a city within 3 km in the same country is that city, and only
the city is listed. A place named in "villages near …" is the nearest of
that name within 150 km of the view, small places included, so a village in
view comes before a bigger namesake far away; with none near, the largest
city of the name. Small places are looked for within 500 km at most, so a
lookup asked for a wider radius reads only the detail tiles around its
centre (the search box asks for 150 km at most). At most 64 detail tiles are kept in memory, the least
recently used dropped first.

### Place-search providers

Coordinate input requires exactly two nonempty components; extra comma or semicolon separators decline to geocoding rather than silently choosing a location.

Coordinate search accepts whitespace-separated decimal degrees with prefix or
suffix hemisphere letters, including `40.7128 N 74.0060 W`. Components require
an actual separator and an unambiguous hemisphere assignment; malformed numeric
fragments and scientific notation fall through to geocoders instead of becoming
exact coordinate results.

Location search/fly-to, annotations and Radio location lookup receive one
`placeSearch.geocode(query, { bias, signal })` service. `src/standalone` composes
two offline providers first — a strict decimal-degree/geo-URI coordinate reader and an
exact-match reader over the bundled city and landmark names — then Google when
configured and Photon/OpenStreetMap as fallback, including Google transport
failures or declined requests. The offline pair answer with no request and no
key, and decline everything they are not certain of: a coordinate must be a
decimal-degree pair (either order when N/S/E/W fix the axes), or a two-dimensional
WGS84 `geo:latitude,longitude` URI with an optional `;crs=wgs84`. URI scheme and
CRS names are case-insensitive; internal whitespace, altitude, uncertainty, other
parameters, query strings and fragments decline rather than silently dropping
information. For example, `geo:39.7392,-104.9903` resolves offline to the same exact
point, decimal label and framing box as `39.7392, -104.9903`. A bundled name
must match exactly, so `12junk, 34oops` and `austin, tx` both reach the
geocoders instead of being answered from the bundle. Degrees/minutes/seconds and
grid references are not parsed. An answer either provider gives is exact, so
nearby-landmark recovery stands aside for it — otherwise a typed coordinate
could be replaced by whatever Places finds near the current view. The portable `./search` export uses
Google first when configured, Photon/OpenStreetMap as fallback (including Google
transport failures or declined requests), and the local `/api/geocode` route
over Nominatim as a last resort when neither answers and an operator explicitly
configures `NOMINATIM_URL`. Unset, empty and invalid values disable Nominatim.
`GET /api/geocode/status` answers `{configured}`; the browser asks once per
page, and when Nominatim is not configured neither the last-resort search nor
the voice outline client asks `/api/geocode`, so a default install sends no
lookup it would refuse. A missing or failed probe leaves the capability unknown
and lookups proceed.
Explicit public-service configuration retains an identifying `User-Agent` and `Referer`, at
least 1.1 seconds between public search and outline starts, a shared durable
per-install daily allowance and pause state that fail closed when unusable.
The shared state lock covers actual fetch invocation and recording the next
start. An unfinished dispatch marker (`state.json.dispatch.since-<ms>.*`, left
by a crash or a persistence failure) disables further public requests for ten
minutes after the start it names, far beyond any request's 9-second timeout.
A marker exists only inside the lock, so the next lock owner after that window
removes it and restarts spacing from its own clock; the count was persisted
before the interrupted invocation. A marker naming no start keeps refusing
until removed by hand. These controls do not establish an application-wide
public-service allowance or authorize its use. For manual recovery, stop every
process sharing the state file before removing only a confirmed orphan marker,
and preserve the state file's count, pause and next start.
`stats().persistence.dispatchPending` exposes the marker; an unlocked status
read can also briefly see a live dispatch. Do not reset usage state to restore
access.
Answers are cached
for 30 days (search), 90 days (outline) or 24 hours (genuine no result),
one upstream call shared between identical searches
already in flight, a queue bounded at four waiting searches (a burst past it is
refused with 429 and `Retry-After`, never held), and a queued search dropped
once its caller has given up rather than spending a slot on an answer nobody
will read. A hit whose coordinates or bounding box are missing or out of range
is discarded rather than coerced. The portable `./search` export
provides the service and adapters; it reads no environment or application state.

Providers normalize coordinates, canonical name, label, place types and optional
bounds. Camera framing, nearby landmark recovery and footprint selection remain
in their consumers, including the Capitol identity/containment safeguards.
Radio keeps localized country names in labels rather than station filters.
Nearby/text-search cache and error rules are listed under Proxy/Security
Baseline below.

Geospatial lookups are composed through `src/search`: forward/reverse geocoding,
text/nearby search and routing use configurable providers/endpoints, and
annotation, HUD and voice consumers share the configured service. Place search
accepts an explicit Nominatim provider with independently configured search and
reverse endpoints. Provider adapters share viewport framing and reverse labels;
roads and boundary geometry remain separate services. Node Google, OSRM and
Nominatim adapters accept trusted construction-time configuration; request
parameters cannot choose arbitrary upstream URLs. Portable capped-response and
Overpass lexical helpers are exported independently of the Node server. See
APPLICATION.md.

**Google geocoding is a server route, not a browser call**. Forward and
reverse lookups go to `/api/google/geocode` and `/api/google/reverse-geocode`,
which carry `GOOGLE_MAPS_SERVER_API_KEY` (falling back to `GOOGLE_MAPS_API_KEY`)
and share the Places routes' opt-in `GEV_RATELIMIT_GOOGLE_PER_MIN` throttle.
Google's Geocoding **web service** refuses referrer-restricted keys, so the
bundled browser key — visible in devtools by design — never calls it and needs
only the Map Tiles API and the Maps JavaScript API (Street View). Both routes answer in Google's own
`status`/`results` shape rather than the Places routes' `places: []` contract,
because the browser adapters normalize that shape directly. The browser key still gates the provider client-side, so a keyless
session spends no request to learn it has no Google: the route's own keyless
answer reads as an unanswered provider, which would stop the chain caching the
negative Photon or Nominatim then produces. Its query is capped at 200
characters, its reverse coordinates are validated against WGS84 bounds before
the request is paid for, and a malformed viewport bias is dropped rather than
refused, since a bias only ranks results.

Only valid answers and definitive misses enter bounded caches; malformed replies,
HTTP refusals and outages remain retryable. Searches share a 12-second total
deadline, with Photon requests capped at six seconds each. Caller/application
cancellation stops retries and late cache writes. Replacing a location search
cancels the previous lookup; disposing its controls cancels the active lookup. Photon uses a soft proximity bias, up to five
candidates, and an unbiased retry for name mismatches. Name comparison folds
Latin accents while preserving letters and marks in other scripts, so a
non-Latin name spelled exactly, marks included, keeps its proximity ranking. A
leading "the" counts: "The Hague" does not take a nearby "Hague". A "place, region" query prefers a
candidate named exactly for the place whose city, county, state,
country or country code (or USA/UK) contains every word of the region, and a
settlement or administrative area over a POI when both fit. Nearby results that
fail that check are retried unbiased. After the region checks of both passes, a
nearby place whose whole name is the query (one with a comma in it) comes next,
then the unbiased name match. Invalid or wrapped bounds returned by providers
are omitted rather than framing the wrong part of the globe.

A location search that finds nothing, or fails, leaves the field open with the
query still in it, focused and selected, so it can be corrected and resubmitted
without reopening search. The miss is shown under the field as a persistent
`role="alert"` message ("Location not found." or "Search failed." with what to
do next) referenced by the input's `aria-describedby`, with `aria-invalid` set;
it is not a toast. Typing, a new search, or closing the emptied field clears it.
A search that arrives still clears and closes the field.

For request viewport bias, Photon unwraps antimeridian-crossing longitude bounds
before computing their midpoint, then wraps that midpoint back into ±180 degrees.
Malformed viewport bounds add no proximity bias. Nominatim omits a crossing
request viewbox and continues searching without that geographic preference.

### Map Stack Switcher

- The map controller switches between Google Photorealistic 3D (`photoreal`, the default when a Google or ion key is present), keyless Esri World Imagery (the zero-key default landing, with keyless terrain) and MapTiler Streets. Bing, OSM and TomTom basemaps are retired; legacy selections cannot construct their providers.
- The Visual panel presents a **three-source Map source row** (`VisualPresets.vue`, `src/mapStackChips.js`): Google 3D, Esri Satellite and MapTiler Streets. The chips wrap on narrow screens, carry `aria-pressed` on the active source, and remain keyboard-reachable with a visible focus outline.
- The lit tile follows controller state, not the click: a rejected switch (no ion token) or a superseded one (rapid A→B) leaves the genuinely active source lit.
- Unavailable stacks remain visible and keyboard-focusable, but expose `aria-disabled="true"` and do not switch. Their accessible label and tooltip quote `getStacks().unavailableReason` — the same string `setStack()` puts in the toast. Esri works keyless. The `ION` badge is gated on the stack's own `requiresIon`, so a `photoreal` chip unavailable because the Google tileset failed says so instead of falsely demanding an ion token.
- Stack choice participates in share links. Keyless boots land on Esri; repeated Esri tile failures surface an error without switching maps. Failed construction retains the preceding map or uses configured Google 3D recovery. Share-link restore, the `set_map_stack` voice tool, and the chip row all land on the same `_setMapStack()` path. OSM's compact share code remains reserved so retained map codes never shift.

### Voice Map Whiteboard / Annotations

- Runtime entry: `src/main.js` calls `initAnnotations({ viewer, tileset })`, exposes `window.__gevAnnotations`, and passes the engine into the voice action runner.
- Engine contract: `src/annotations/annotationEngine.js` owns annotation state, TTL/fade lifecycle, concurrent anchor resolution, duplicate detection keyed on geometry, cancellation on clear/newer generations, and a hard cap of 120 live marks. Deferred outline upgrades drain FIFO at concurrency 2; queued work retains the owning abort controller and is discarded on a generation change before it can fetch.
- Resolver contract: `src/annotations/resolver.js` converts names, coordinates and screen pixels into world anchors and optional geometry. Google Geocode/Places supplies a centroid and scope; route requests use `/api/route`; ambiguous or distant results are rejected or recovered near the current view instead of drawing misleading blobs. Outline resolution keeps this order: bundled admin/place/neighborhood/Natural Earth geometry; OpenFreeMap street or pointed-building geometry where applicable; the configured OSM/Overpass admin/place/footprint/street/enclosing-area ladder; guarded Nominatim for eligible named cities, admin units, landmarks, buildings and grounds; then an OpenFreeMap building fallback that accepts a named building only when its resolved anchor lies in the selected filled footprint. Pointed-at building requests retain nearby selection within 40 m. Tile building and grounds answers also need the tile holding the anchor: when that tile fails to load and only neighbours arrive, no neighbouring building or area stands in. Tile grounds answer a named grounds ask only from an area of the same name, or, when the ask's head noun names a kind of grounds (school, university/college, hospital, cemetery, stadium, zoo; "campus" alone names none), from the part of the smallest unnamed area of that class that holds the anchor (a class word elsewhere in a name, as in "University Avenue Park", does not count); a differently named area never answers. If no rung can supply honest geometry, the mark remains a point or reports the capability unavailable. A real polygon, definitive miss, configured-ladder approximation, rate limit or transient result keeps its existing finality; Nominatim is only tried after higher-priority configured sources cannot answer. Building tile selection returns the selected component and its holes; a shared vector feature ID does not establish that unrelated components are one building. Other trusted multi-part outlines and holes are retained in `anno.polygons`, with `ring` anchored to the part whose filled area contains the resolved point, outside its holes, when possible. Guarded Nominatim keeps every accepted result for an ask, ranks an exact name first, then a name holding every asked word, then a partial match; a partial landmark match whose name lacks the ask's last word is refused unless that word appears in the result's address or type (the place around a feature, such as a park around its zoo, is not the feature, while "Space Needle Seattle" still finds the Space Needle). A building word ("Burj Khalifa Tower") also passes on a single-structure result (one a building ask would accept), never on a campus, zoo or district. Each ask is answered with the cached result among the best-named ones whose filled area holds the resolved anchor (read across the antimeridian), else the first; a worse name never wins by containment alone. Nominatim name checks use the bundled packs' place-name key, so "St. Paul" and "Saint Paul" agree there. A street ribbon that holds neither its ring mean nor the anchor is centred on the street's nearest point to the anchor when the street runs within 100 m of it. In tile street names a lone letter is a direction only beside another name word ("N Lamar Blvd"), so "E Street" is not "East Street", and a quadrant ("E St NW", "SE Main St") may go unsaid in the ask, which then takes only the quadrant of the matching street nearest the point. A building or area cut at the tile edge is not complete (past a tile buffer any vertex on the cut line marks it; on an unbuffered edge, an edge running along the boundary does, not a corner that merely touches it): a cut building nearer the point than any whole one leaves the point, and a cut area does not answer grounds. Missing capability never invents a radius outline. Only explicitly country/state/county-scoped asks bypass near-view recovery and proximity gating; state scope requires a leading `state of …`/`the state of …` phrase, while bare names, proper names ending in “State,” and administrative geocode result types alone remain guarded. Overpass throttles remain distinct from normal transients: `Retry-After` is honored for one retry, and a repeated throttle ends only that mark's outline upgrade.
- With no detailed-feature capability, annotations retain their pins and say
  "Detailed outline unavailable"; location focus reports the same result without
  retrying. Missing capability never synthesizes an outline from a radius.
  Manual geometry, bundled neighborhoods, Natural Earth regions and bundled
  state/province/county outlines remain.
- The shared default place search resolves unqualified `Alps`, `the Alps`
  and the `Alps mountains` forms from the bundled European Natural Earth
  range before network geocoders. Navigation uses its contained anchor and
  region viewport; annotations still require the existing proximity and
  outline-containment checks. Coordinates and supplied presets keep priority;
  geographic qualifiers, local POI names, other ranges and custom geocoder
  arrays retain their existing resolution. A failed Alps pack load reports a
  search failure rather than caching an unrelated peak as the range, and the
  bundled loader retains its normal retry cooldown.
- County queries rank eligible US counties and international admin-1 units together, retaining exact aliases and country/state qualifiers.
- Bundled administrative outlines (`src/data/adminBoundaries.js`): states and
  provinces worldwide (Natural Earth admin-1,
  `src/data/local_data/natural_earth/states_provinces.json`) and US counties
  and county equivalents (US Census Bureau,
  `src/data/local_data/us_census_counties/counties.json`), both public domain
  and rebuilt by `scripts/build-admin-packs.mjs`. An area ask whose words name
  a unit ("Texas", "TX", "State of Texas", "Bavaria", "Travis County, Texas",
  "Orleans Parish") is drawn from the pack before any geocode: no network
  request, no proximity gate, no outline pending. Same-named units go to the
  state/country qualifier, then the one under or nearest the camera
  ("Washington County"); every qualifier must place the unit ("Travis County
  Courthouse, Texas" is not the county). A bare name answers alone only for a
  prominent unit (a US state, a Canadian province, Bavaria) or a city-state
  (Berlin, Vienna), and never when it is also a country or a city
  ("Georgia", "New York", "Santa Fe", "Victoria") or a generic word
  ("North"); those, and smaller units ("Kent", "Long Island"), are left to
  the geocoder. When the geocoder types the place as a state or county, the
  unit carrying the name and containing the geocoded point is drawn from the
  pack before any Overpass query (a US county first, so "New York County" is
  Manhattan). Outlines keep every part and hole (`anno.polygons`: Hawaii's islands,
  Berlin inside Brandenburg). Each pack loads on the first ask that needs it,
  never at start-up; the analyst region lookup uses the same packs. Gate:
  `scripts/qa-admin-outlines.mjs`.
- Bundled place and neighborhood outlines (`src/data/placeBoundaries.js`):
  US Census places (`src/data/local_data/us_census_places/`, one file per
  state, public domain, `scripts/build-census-places.mjs`) and Who's On First
  neighborhoods (`src/data/local_data/wof_neighborhoods/`, quadtree tiles,
  per-source licences, `scripts/build-wof-neighborhoods.py`). After the admin
  packs, an area ask named at or near the view is drawn from, in order, a
  Census place ("Austin"; a state qualifier narrows the search to that state
  wherever the camera is: "Springfield, Illinois"), the San Francisco DataSF
  pack, then WOF ("Notting Hill", "Le Marais"). "Near" reaches half the view
  radius. A district ask takes a neighborhood first and a place only when the
  view is inside it; without an entity kind, the candidate holding the view
  wins, else the nearer. "City of X" asks for an incorporated place; when
  several places still fit and nothing decides, the geocoder answers.
  Compound, grounds, monument and "around" asks skip these, as do names that
  end like a landmark ("Central Park") unless asked as a district, and a
  qualified neighborhood ("Williamsburg, Virginia") goes to the geocoder. A
  geocoded city or neighborhood is drawn from the same packs when one carries
  the name and holds the point, before any boundary lookup. Only the index and
  the state files or tiles around the point are fetched (files under 4 KB are
  inlined into the bundle), and the recently used ones are kept (12 state
  files, 24 tiles). Gate:
  `node scripts/qa-voice-routing.mjs --layer behavior --behavior outlines`.
- Renderer contract: `src/annotations/hybridAnnotationRenderer.js` routes draped `area`/`route` geometry to world-space Cesium rendering and reticles/pins/arrows/callouts to the screen-space SVG renderer. Area labels are screen-space callouts so all captions share one visual language; progressive outline upgrades convert the existing screen group in place when the anchor snaps to the resolved centroid.
- Tooling: voice has `annotate_map` and `clear_annotations` tools. Annotations accumulate and persist by default; clearing is explicit only. Partial failures, approximate synthesized zones, and route fallbacks are returned as structured tool results so the voice layer can be honest.
- Console/dev API: `window.__gevAnnotations.tour()`, `.demo()`, `.annotate()`, `.clear()`, `.count()`, and `.list()` are the deterministic no-mic test surface.
- Current known resolver gap: mall/lifestyle districts such as "The Domain, Austin" can prefer a named building over the broader retail envelope. Districts are meant to resolve as envelope + key buildings; that scoring change is not made, as it needs a multi-case validation pass.

### Manual Whiteboard Drawing

- UTILITIES ▸ **Draw** turns the globe into a whiteboard drawn by hand. Pick a shape (icon buttons for Area, Line and Pin) and a colour swatch for the next shape, click the vertices on the real world, and finish. **Keyboard contract, live only while Draw is on and never while you are typing in another field:** Enter finishes the shape (as does a double-click, and the two cannot both submit it — the session is replaced before the annotate call is awaited); Backspace removes the last vertex; Esc cancels the shape in progress, and a second Esc — Esc on an empty session — leaves draw mode. **Clear** wipes the board (the shape in progress and every placed mark), so removing marks does not require the console or the microphone.
- **Drawn shapes are listed under Draw like Import's files** (`src/ui/views/panels/DrawMarkList.vue`, rows worded by `presentDrawMarks` in `src/annotations/drawMarks.js`): one row per hand-drawn mark (`manual: true`; voice marks are not listed) with its colour swatch, its name, and show/hide, fly-to and remove. The draw tool publishes the rows with the rest of its controls and answers the row actions (`renameDrawMark`, `recolorDrawMark`, `toggleDrawMark`, `flyToDrawMark`, `removeDrawMark`) through the display store; it republishes on the engine's `onChange`, so a voice clear or an expiry updates the list. Rows are keyed and updated in place: a board change never takes a name being typed (the field keeps its draft while focused) or the button under a click. The name is saved on Enter or on leaving the field, once; Esc restores it, before anything else and with the row's colours open too. Both keep focus in the field, so neither drops it to the page or leaves Draw. The swatch opens the five colours right after it (shown at the end of the row), with the current colour focused; the arrows, Home and End try another, and a click or Esc closes them and returns focus to the swatch. Both colour groups (the next shape's and a row's) are one `DrawSwatches` radio group with a single tab stop, coloured from `DRAW_COLOR_CSS`; on touch screens each dot answers a 24 px target. An unnamed shape shows its kind, and an unnamed line its length; a renamed line keeps its length (`Ridge walk — 950 m`). **Hidden** keeps a mark on the board at alpha 0, and the world renderer takes every one of its entities out (`show = false`), so no material that keeps its own colour (the line's flowing stroke) still paints it; the screen renderer does not project a hidden callout, so it cannot push a visible label aside; `fly_route` skips a hidden route; and with every mark hidden the annotations render hold is released. **Fly to** is an immediate navigation (`runImmediateNavigation('drawing', …)`), like Import's: a running camera motion or train follow lets go first. A line is framed by its whole path, across the antimeridian too.
- Runtime entry: `createApplicationTools` (`src/app/tools.js`, behind the `src/standalone/tools.js` shim) calls `initDrawTool({ viewer, annotations, navigation, publish, connect, markActions })` after `initAnnotations` and defers its `destroy()`, so disposing the shell returns every DOM listener, the pointer subscriptions, the preview draw sets, the borrowed click actions and the `window.__gevDrawTool` handle. The live preview (a dashed rubber band, dashed behind the surface too through the line's `depthFail` style, and a dot per vertex) is two sets on the renderer's draw port, so the tool does not reach Cesium; the rubber band follows each move's `pickPosition`, the dispatcher's sensor-corrected pick-buffer point, as clicks do. Its controls are Vue views in the UTILITIES panel (`DrawControls.vue`, `DrawMarkList.vue`) that render what the tool publishes to the display store and call its actions. That handle (`setActive`, `setShape`, `addVertex(lon, lat)`, `finish`, `cancel`, `clearAll`, `marks`, `setColor`, `diagnostics`) is the no-mouse test seam.
- **The pointer, for any other tool.** `createApplicationTools` also returns `pointer` (`data/inputOwnership.js`): `claim(owner, { onLost })` takes the pointer as Draw does, from any tool holding it, and returns its lease; `onLost` is called once when a newer claim takes it, and the tool turns itself off there; `release(lease)` gives it back; `isFree()` lets the application's own click handlers yield, as the layers' do.
- **Row actions are an application's own.** `createApplicationTools({ drawMarkActions })` hands `initDrawTool` buttons for drawn areas' and lines' rows; the standalone shell passes none, so the open-source build shows no new button and makes no new request. Each action (`drawMarkActions` in `src/annotations/drawMarks.js`) is `{ id, icon, label(name), shapes: ['area', 'line'], accepts?(geometry, shape), run({ id, shape, name, title, geometry }) }`: the icon a Material Symbols name, the label worded by the application, `name` the person's own and `title` the row's (the name, else `Area` or `Line · 950 m`), the geometry `drawMarkGeometry`'s `[lon, lat]` `Polygon` (closed; a `MultiPolygon` for an area handle with several parts) or `LineString`, longitudes wrapped into [-180, 180]. A pin, and a shape that crosses the antimeridian or has a part that cannot be given whole, has no geometry and is offered nothing. Malformed actions and repeated ids are dropped once, at construction. What `run` returns or resolves to is a note under the row (`role=status`; past 200 characters it is cut at a word with an ellipsis); the row is busy (`aria-disabled`, no second press) until it settles, a rejection or a throw clears the note and is logged (so an action words its own refusals and resolves with them), and a shape's note goes with the shape, so a late answer never lands on a removed one.
- Contract: a finished shape is submitted through the SAME `annotationEngine.annotate()` the voice agent uses, with geometry supplied and `manual: true` (`type: area` + `ring`, `type: route` + `path`, `type: pin` + coordinates). `resolveSpec` short-circuits manual specs (`resolveManualSpec`) so no geocoder, Places or Overpass call is made. A drawn area is a real (not synthesized) outline and drapes solid; a drawn line is a `route` with `mode: 'manual'`, labelled with its length and never a travel time; a pin is a point. Drawn marks therefore render with the whiteboard look, persist, appear in `.list()`, and clear with `clear_annotations` / `.clear()`. A drawn shape is never merged with another as a duplicate: every one is drawn on purpose, and every one is unnamed until its row names it, so two pins dropped close together are two pins.
- **A vertex is a lon/lat, and the mark is DRAPED.** Clicks are picked through `pickWorldFromScreen` — one of two scene helpers the annotation resolver factory (`src/annotations/resolver.js`) exposes alongside `sampleGroundHeight`, so the app has ONE depth-aware pick cascade rather than a second written beside it — which returns the height the pick landed on as well as the coordinate, so the live preview hangs on the roof or hillside under the pointer instead of sinking to sea level. The world renderer draws areas and routes with `clampToGround`, so the height is dropped at finish in one place (`finishSpec`) rather than being carried downstream and discarded silently: what you get is the outline you drew, lying on the surface beneath it.
- **Draped marks classify onto `ClassificationType.BOTH`** — terrain AND 3D tiles — not onto 3D tiles alone. With `CESIUM_3D_TILE` alone, every area fill, area outline, route and arrow renders nothing on a keyless boot, where Cesium's own globe carries Esri imagery and there are no tiles to classify against: the labels appear and the geometry does not, for spoken and hand-drawn annotations alike. `scripts/qa-draw-tool.mjs` counts the mark's own colour in the rendered frame before and after a shape is finished, on a keyed AND a keyless server, so "the board says there is a mark" cannot pass for "the mark is on screen".
- **A finished area is a CLOSED ring.** The fill polygon closes itself but the outline beside it is a polyline, so an open ring would draw every edge except the one back to the first vertex — a triangle with two sides. `finishSpec` repeats the first position at the end. A line is never closed: joining its ends would invent a segment nobody drew.
- Drawn-line distance labels select metres or kilometres after rounding to the nearest metre, so a 999.5-metre line displays as `1.0 km` rather than `1000 m`, and drop the kilometre decimal from 9.95 km. The placed mark's label (shared with spoken routes and arrows) rounds before each unit cut, so a 996-metre line is labelled `1.0 km`, not `1000 m`, and a 9,960-metre one `10 km`, not `10.0 km`.
- **Measurements and centres are computed on unwrapped longitudes** (`unwrapLongitudes` / `wrapLongitude` in `drawMode.js`, used by `ringAreaM2`, `ringCentroid` and the engine's manual-area anchor). Under raw arithmetic a ~50,000 m² rectangle straddling the antimeridian reads its 0.002° width as 359.998°, measures thousands of square kilometres and anchors on the Greenwich meridian, half a world from the shape. Path length needs no unwrapping — haversine is periodic in the longitude delta — and a test pins that so a "fix" cannot break it.
- **Bounds.** One shape holds at most `MAX_VERTICES` = 512 points; two clicks within 0.5 m are one vertex (that is what makes a double-click finish without leaving a stray point); a vertex that is not a finite on-globe coordinate is refused. A shape that encloses nothing is refused rather than placed: three collinear points are not an area and a line under a metre long is not a line, and the hint says which.
- Drawn-area measures round before choosing m², ha or km², so 9,999.6 m² displays as `1.0 ha`, not `10000 m²`, and 999,960 m² as `1.00 km²`, not `100.0 ha`.
- Pointer ownership: while a session is open the tool holds the single pointer claim (`claimPointer('draw')`, `src/data/inputOwnership.js`), and the scene's input dispatcher (`src/input/dispatcher.js`) hands its clicks, moves and double clicks to the draw tool's leased subscriptions only: **every** ambient subscriber — fires, installations, radio, submarine cables and bundled GeoJSON layers — is skipped for that event before anything is picked. A vertex over a transit marker is a vertex, not a selection.
- The input dispatcher does not reach Cesium. It takes its pointer events from the renderer's input port (`findInput`, `src/render/rendererOf.js`) and its picks, drills and ground points from the query port, with positions as plain `{x, y}`. A click's hits are the contract's `Hit`; something drawn outside the draw port is a `Hit` with `set: ''` that the Cesium adapter names (`src/render/cesium/nativeClick.js`), which also hangs the engine's own picks on `event.native` (`pick`, `pickWindow`, `drill`, through the follow helper) for layers that are bound to them. The adapter's pick reuses the query port's pass for the same pixel, window and frame, so an empty click still costs one pick pass; a sky click makes no depth pass unless a globe tile is on its ray. A touch tap's contact search drills Cesium's own picks, eight deep, so something drawn outside the draw port still stops it or is found by it.
- **The claim is a LEASE, and the newest claim takes over.** `claimPointer(owner, { onLost })` returns an opaque token; `releasePointer(lease)` takes that token. A second claim, even under the same owner name, ends the lease out, and its holder's `onLost` is called once, after the new lease holds the pointer: Draw turns off as if toggled off (the half-drawn shape and preview go, the stock clicks come back), the imagery box cancels, and Directions disarms. Two live instances of one tool — an old one mid-teardown and its replacement — are two owners, so the replacement wins; if release went by name, the old instance would free the claim its successor holds and every layer would select through the live session's vertices. A superseded lease releases nothing. This is the renderer contract's rule (`input.claimPointer`), and the two are one: each scene's input dispatcher bridges its renderer's input port (`bridgePointer`), so the port holds a lease while a tool holds the pointer (the port is not free), and a claim made on the port itself takes over from the tool like any newer claim. That lease takes no press itself: the dispatcher decides who hears each event when it arrives (a click reaches ambient selection only if no tool holds the pointer then, and a tool's subscribers only while its lease is current), and Cesium's own select and double-click follow run unless the tool holds them off (`suppressStockClicks`: Draw and the imagery box do, Directions does not).
- **Cesium's own click actions are suppressed too.** The Viewer binds a selecting LEFT_CLICK and a tracking LEFT_DOUBLE_CLICK on its own handler, outside every layer and therefore outside the shared claim — guarding the layers alone would leave a drawn vertex selecting the entity under it. The tool takes the dispatcher's `suppressStockClicks()` hold for the session; both actions come back, as the same function objects, when the last hold is released (the imagery box takes the same hold).
- **Enter belongs to whatever has the keyboard.** The finish key is taken only from the canvas and the page body. With a control focused — Clear, a shape button — Enter activates that control, as a keyboard user expects; it does not quietly finish the shape.
- Pure half: `src/annotations/drawMode.js` (session, minimum vertices, double-click de-dup at 0.5 m, vertex ceiling, degenerate-geometry refusal, ring closing, dateline-safe length/area/centroid, hint text). Regression surface: `src/annotations/drawMode.test.mjs` and `src/data/inputOwnership.test.mjs` (pure), `src/annotations/drawToolBehaviour.test.mjs` (the tool driven against DOM and viewer doubles — leases, borrowed input actions, teardown, the Enter key, preview heights), `src/annotations/drawTool.test.mjs` (structural: where files live and which ids the markup carries), and the rendered harness `scripts/qa-draw-tool.mjs`.
- The annotation tree is a declared ownership group: `./annotations` → `src/annotations/index.js` in `package.json`, with its module graph listed in `scripts/package-boundaries.json`, so an annotation module reaching outside that graph is a gate failure rather than a surprise in a layer's bundle. `drawMode.js`, `drawTool.js` and their tests are in `scripts/format-scope.json`.

### News

- **What it shows.** Events ▸ **News**: the last 24 hours only, or the fewer hours a server names. Zoomed out, one beacon per hotspot with its count for the window and its trend, and a breathing beacon per developing situation (still under reduced motion). Below 2,500 km (7,500 km with a hotspot chosen), the hotspot outlines with disputed areas dotted and named, and every placed report as a ground-clamped marker: fill is severity (0 grey no physical event, 1 yellow minor, 2 orange significant, 3 red major), the icon is the category, the rim is attestation (solid confirmed, dashed claim, thin single), size grows with sources and the marker fades over the day. Colour never marks a side. Up to ten picture cards (physical events with two or more sources, major or pressing) stand over their markers without overlapping. An app built on Core may draw the picture cards itself: `createApplicationCatalog({ newsOptions: { pictureCards } })` calls `pictureCards(cards, { selectedId })` on each redraw with one card per event on the map that has a picture, single source or not, at every height (zoomed out, where a hotspot stands as one beacon, its reports' pictures still come), most severe then newest first (`{ id, title, lat, lon, publishedAt, severity, color, image, video, credit }`, at the marker), and the selected report's id or null (its own card still stands at its marker); with no cards when the layer turns off; the layer then paints none of its own, and a click on one is `setParams({ reportId, focus: true })`. A selected report's card reads "Source: host ↗" and opens the article.
- **Time.** The layer reads its time from the world clock (`worldClock.timeFor('news')`, passed as `now` in `src/app/constructCatalog.js`): report ages, the 24-hour window, "today", fading and the pressing and card rules all count from it. Core does not follow the clock for the layer, so this is the wall clock. A host whose news source can answer a past time may follow it for `news`; the layer then shows that time's news as it was then, with ages counted from the timeline.
- **Panel.** The right-rail NEWS panel (`src/ui/newsPanel.js`, `src/ui/news/`) has a time window at the top (the server's 24 h, or 12, 6, 3 or 1 h; the hotspot counts are read for the chosen window) and two sections. **Conflicts**: hotspot chips with counts, a severity floor (significant and above by default), a category filter, the chosen event, and a continuous feed, newest first. **Local**, while the camera is below 3,000 km: every report in the area at the view centre, newest first, named at the top ("News from …") and outlined on the globe, which then shows those reports instead of the hotspots' news; at sea, reports within 500 km. A disputed area of the bundled list (11, see `src/data/local_data/natural_earth/README.md`), or a territory Natural Earth gives no country code (Somaliland, Northern Cyprus and others), is named as itself and read from no country's outlets; elsewhere Natural Earth's default country lines apply. Each card shows the publisher's picture when the event has one (hotlinked, no referrer, publisher credited), the headline (a model's English headline marked as such), a mono meta line (severity marker, category, place, sources, age), who reported it, attestation and media chips, and the service it came through ("via GDELT Project"). Open, a card plays the post's clip on request. A click flies the camera straight down from 150 km and selects the report.
- **Notices.** A section whose key the server lacks says "{provider} key required" and names the variable; a refused key says "{provider} refused its key"; a spent daily allowance says "{provider} limit reached for today". The other section keeps working.
- **Source.** `sources.news` (`createNewsSource`, export `./layers/news/source`) reads same-origin `/api/news/*` with a 15 s timeout, a 4 MiB cap and record-by-record validation; `newsQueryAllowed` lets a host admit exactly the client's requests. Core's local server (`server/providers/news.js`) forwards only those GET requests to `GEV_NEWS_ORIGIN` when it is set.
- **Built-in backend.** With `GEV_NEWS_ORIGIN` unset, Core answers the same routes itself (`server/providers/news/keyed.js`). **Conflicts** needs no key: the last 24 h of GDELT 2.0 event exports (15-minute files on `data.gdeltproject.org`, about 100 KB each), physical violence only (CAMEO roots 18–20), one report per story with copies of one agency story merged, placed at GDELT's location for it (a town the article's words name beats a bare country). Titles are the article's page title from GDELT's GKG export of the same quarter hour (about 6 MB each) for the newest 3 h, else the words of the article's address; GDELT's actor coding is never shown. With `LIVEUAMAP_API_KEY`, Liveuamap's mapped items stand beside GDELT's. **Local** reads World News API (`WORLDNEWSAPI_KEY`) by the source country at the view centre, once per country every 30 minutes (about 1.5 points a read, at most `WORLDNEWSAPI_DAILY_READS` reads a day, default 30), plus the Conflicts reports placed inside the area. A country's own stories keep World News API's category (politics, business, else other) and no severity: the rules read fighting and crises, and everyday headlines mislead them. Areas come from the bundled Natural Earth countries and disputed areas (`server/providers/news/areas.js`). Conflicts' categories, relevance and severity are bundled rules (`categorize.js`); a news server may replace them. A read with nothing current to serve (GDELT's, Liveuamap's or a country's) is waited for at most 10 s, under the client's 15 s timeout, and goes on past that for the next refresh. Meanwhile GDELT serves the exports read so far and Conflicts serves GDELT without Liveuamap; Local in a country answers unavailable (502) until its outlets' read lands, and serves them without the Conflicts reports while those are missing. A section left with nothing answers unavailable, and a refused key stays refused. A country's World News API news is kept for at most 1 hour and then deleted; a request that never reached World News API is not counted against the day's reads. A story with neither a page title nor words in its address is minor (GDELT's code alone), so it is not listed under Conflicts, and the hotspot counts leave minor reports out. The routes sit behind the cross-site gate for key-spending routes (`sameSiteGated`), a request line that is no URL answers 400, and a news server's 503 key states (`no_key`, `key_rejected`, `key_quota`) and `news_not_configured` are relayed as they are.
- **State.** Share/restore token `00`, enabled-only. Voice is off for this layer (`VOICE_OFF_LAYERS`).

### S2 GhostMaps

- **What it shows.** Events ▸ **S2 GhostMaps** draws the current edition of S2 Underground's KMZ intel products from `github.com/s2underground/GhostMaps`. The products are the Common Intelligence Picture and the 30-day kinetic pull (both on by default), the Border Crisis Map, the Iran Common Intelligence Picture, Iran Kinetic Events, Yemen FLOT, and **Latest Drop**: the newest dated incident file outside those series, `0_Archive`, `Basedata` and `Reference Material`. Each product has a chip in the row. The chip choice is kept in `localStorage` (`gev.ghostmaps.products`) and falls back to the defaults when storage is blocked.
- **Editions.** `src/layers/ghostMaps/catalog.js` (pure) matches whole repository paths per product. The newest edition wins by the date written in the file name, then by `Export_N`/`vN`. Undated names, such as the fixed 30-day file, are identified by blob sha. Files over 50 MiB are left out (the 62 MB census KMZ, for example). A renamed folder drops the product rather than matching elsewhere.
- **Event age filter.** One **Event age** switch in the S2 GhostMaps row applies to every selected product: 1, 3, 7 (default), 14 or 30 days, or **All** (every marker). The choice is saved separately from product selection in `localStorage` (`gev.ghostmaps.ageDays`); missing, invalid or blocked storage falls back to seven days. Age comes only from the placemark's `Date of Event` (or `EventDate`/`Date`), never from report, prose or KMZ edition dates. Undated, unparseable and future dates stay visible. ArcGIS `M/D/YYYY` dates with optional AM/PM times and ISO dates are read as UTC when no zone is given; a date without a time covers its whole UTC day, so **1d** still shows yesterday's reports. Events age out every minute while the layer is on. Narrowing the window only removes markers; widening restores them from the cached KMZ. An open card stays while its marker is shown.
- **Updates.** The repository is not ours, so there is no webhook. `server/providers/ghostMaps.js` starts with the first `/api/ghostmaps` request, so an install that never enables the layer never contacts GitHub.
  - It reads the branch head from git's smart-HTTP ref advertisement (`/info/refs?service=git-upload-pack`, about 0.5 KB, outside the REST rate limit) every `GHOSTMAPS_POLL_SECONDS` (15 s by default, 5 s minimum). Failures back off from 15 s to 5 min.
  - Only a new head costs REST calls: one recursive tree and one commit. An optional `GITHUB_TOKEN` raises the REST limit.
  - After an upstream outage, a successful branch-head check clears the error and pushes a recovered catalog even when the commit is unchanged. Cached products stay in place; subsequent healthy unchanged checks stay silent.
  - The new catalog goes to `.gev-cache/ghostmaps/catalog.json` and to every open page over server-sent events (`/api/ghostmaps/events`, 25 s heartbeat, at most 64 subscribers). Default products are downloaded at once.
  - The layer reloads only products whose blob changed. The new edition's draw sets are added before the old ones are removed. A product that leaves the catalog leaves the globe.
  - The row reads `LIVE` while the stream is open. A five-minute catalog read is the backstop.
- **Files.** `/api/ghostmaps/file/{product}` serves only catalog products. Files are downloaded by commit-pinned raw URLs, so a CDN cannot return an older edition. They are cached on disk by blob sha, and blobs no current product uses are pruned. A request whose `?v=` names the current blob is `immutable`. Repository paths never reach the page.
- **Source ownership.** The application catalog receives `sources['s2-ghostmaps']` through the shared source contracts; an omitted or null source stays unavailable without opening a stream or fetching. The standalone source factory supplies the same-origin implementation and accepts replacements. Packed-image URLs are released on cancelled or failed product construction, and remain owned by a successfully loaded product until it is removed.
- **Voice and locales.** S2 can be toggled through its registered id and aliases. The model sees the S2 GhostMaps brand in the id, and compact alias-hint separators keep the complete voice prompt within its 52,000-character limit. The row and reports are translated in Spanish, Russian and Simplified Chinese.
- **Rendering.** The page parses the KMZ with the import module's zip, KMZ and XML helpers into renderer draw sets (icons, lines and shapes) per product edition. The layer does not reach Cesium, so a caller handing it a Cesium viewer, with no renderer bound, loads the `./render/cesium/unbound` export once first.
  - Points become ground-clamped icons with the depth test off, so they never sink into terrain or 3D tiles. Because the Google 3D map hides the globe, nothing else would stop far-side pins drawing through the planet. Pins are therefore horizon-culled with `createHorizonCull` (`src/render/horizonCull.js`) before their first frame and again whenever the camera moves.
  - Lines and polygon outlines are ground-clamped lines; polygon fills are ground-clamped shapes.
  - Styles, StyleMaps and inline styles are honoured. Icons come only from images packed in the same KMZ and at most 512 KB. Anything else uses a per-product round marker.
  - Network links, overlays, models and remote hrefs are never followed. Hidden placemarks are skipped. Bounds are 20,000 placemarks and 250,000 positions per product.
- **Reports.** Clicking a marker opens a card with the product, folder, edition date and the placemark's report fields. `src/layers/ghostMaps/records.js` reads ArcGIS popup tables as text only: `<Null>` and internal fields are dropped and values are capped. Description markup is never inserted into the page. The first `http(s)` research link opens from the card. The card is `stateless`, so it comes and goes with the click. It is also `horizonCull`ed, so it hides when its marker turns behind the planet. Picks are registered under `s2-ghostmaps`.
- **Validation.** Unit tests: `src/layers/ghostMaps/*.test.mjs` cover editions, the catalog, ref parsing, description tables and wrapping; `server/providers/ghostMaps.test.mjs` covers commit detection, events, pinned downloads, cache pruning, restart and routing. `node scripts/qa-ghostmaps.mjs --url http://localhost:4173` covers the live load, the open stream, picks and cards (asserted on the overlay host's diagnostics, since the `desynchronized` overlay canvas can read back a stale buffer headless), far-side culling, a synthetic push, chip persistence, disable and phone width.

### Import Your Own Files

- UTILITIES ▸ **Import** reads GeoJSON (`.geojson`/`.json`), KML, KMZ and GPX from the picker or a file drop anywhere in the app. Each file gets show/hide, Fly-to and Remove controls. GeoJSON and GPX use the row's color; KML/KMZ retain their styles and show a hatched swatch. The file bytes remain on the device for the page session. Rendered overlays can appear in map screenshots sent through voice or other existing screenshot tools.
- **Ground and height.** GeoJSON XYZ coordinates become ground footprints. KML ground lines/rings are tessellated; static recorded tracks preserve their original vertices, segment gaps and explicit altitude modes. KML with absolute/relative altitude keeps that meaning. Ground pins resolve in batches of 256 through the height service: the loaded terrain's height (0 on the bare ellipsoid, whose coarse tiles can sag far below it) and, in the nearby camera footprint on photoreal maps, the mesh height (`clampBatch`). They then draw as static icons in the file's own draw sets (pins, lines and shapes), with no per-frame clamping callbacks. GeoJSON lines and polygon edges follow rhumb lines, split into steps of at most half a degree. Each file's sets mount only after admission, follow its show/hide, and are removed with it. Settled camera/map-source changes and completed terrain loads refresh visible files through the same serial queue; distant points retain their latest available height. No detailed worldwide terrain sweep is started. Nearby mesh sampling can add requests/time; configured photoreal providers require separate validation. The depth test is disabled for ground pins, matching Draw's marker visibility policy.
- **Navigation.** Row Fly-to uses `runImmediateNavigation('file', …)`; existing camera ownership is released first. Automatic Fly-to is stamped when a batch is submitted and reasserted before flying. Pointer/wheel gestures and newer navigation supersede it, including time spent in the queue. Framing uses every finite visible point/path/polygon-hole/wall vertex plus rotated overlay bounds, with viewport-aware range and a nadir view. The target uses available terrain/cached ground height and the ground guard on arrival. Empty footprints never fall back to deferred `viewer.flyTo`.
- **Clock.** Imports keep no clock and no time ranges: everything in a file draws at all times. KML times/view metadata are removed before loading; recorded tracks become static lines. GPX segments remain separate and GPX times are ignored. The shared clock stays unchanged.
- **Input handling.** Coordinates and GeoJSON geometry types are checked before anything is drawn. Only short plain names reach GeoJSON property bags; file IDs, custom CRS and styling properties are removed. KML feature/geometry IDs are removed while Style/StyleMap references remain. Local style references are trimmed, incomplete style pairs removed, hidden-folder flags normalized to the import's show control, and unsupported prototype-named elements removed. UTF-16 BOMs and common KML namespace export defects are handled. Empty drawable content is refused. A loader failure or timeout does not hold the next file indefinitely; teardown aborts pending waits.
- **References and images.** File-authored remote links/icons/styles, network links, models and screen/photo overlays are removed. Packed KMZ and embedded PNG/JPEG/GIF/WebP/BMP images remain local; decoded dimensions are checked before image decoding against a total 16-megapixel and 8,192-pixel-side budget per file. Blocked IconStyle images fall back to local pins; authored empty icons remain empty. Colored overlays without an Icon survive; overlays with a removed external image are dropped. Metadata, labels and descriptions are removed; only a short plain name reaches a drawn item. The default pins are shared SVG images.
- **Bounds.** File size ≤50 MiB; inflated KMZ ≤120 MiB; ≤20,000 entities (including multipart children and Folder containers); ≤250,000 positions; ≤2,000 normalized style definitions and distinct image links; ≤12 files per session. Exact repeated styles share definitions without changing inheritance or inline overrides. Files of 20–30 MB fit the byte budget, subject to geometry/image limits. Refusals name a reason and batches continue; with multiple failures the hint shows the first reason.
- **Code layout.** `src/data/geoFileImport.js` reads, bounds and sanitizes the files. `src/data/geoImportFeatures.js` turns the sanitized KML or GeoJSON into plain features (pins, lines, walls, polygons and ground overlays) with the styles Cesium's KML and GeoJSON loaders gave them: icon, scale, colour, heading and hot spot; line and polygon colours and widths; extruded or clamped geometry. `src/data/geoImportPins.js` draws those features through the renderer's draw port (`drawOf`), settles ground pins through the height service and frames the file for Fly-to. None of the three reaches Cesium, so the Cesium allow-list is empty. `src/data/geoImportShared.js` holds the error, limits, deadline and feature names they use.
- **Lifecycle and keyboard.** `createApplicationTools` wires `initGeoFileImport` with viewer, navigation, ground services and map-source subscription. Destroy aborts pending work, unsubscribes, removes each file's draw sets, revokes blob URLs, removes document/canvas listeners and releases `window.__gevGeoImport`. List rebuilds retain keyboard focus; removing a row hands focus to the next row, else the previous row, else Import.
- **Validation.** `node scripts/qa-geo-import.mjs` covers all four formats and real painted show/hide. Run `node scripts/qa-geo-import-regressions.mjs` against both dev and preview for XYZ/track heights, failure recovery, namespace/BOM support, portrait framing and panel drops. `node scripts/qa-geo-import-large.mjs [--file /absolute/path/sample.kml] [--expect-local-pins]` checks a 27.6 MB repeated-style file, that what the import draws matches Cesium's own `KmlDataSource` reading of the same file (positions, scale, heading, colours, widths, fills), large-file painted output and frame times. The QA scripts read what a file drew through `window.__gevGeoImport.drawn(id)`. It records the WebGL renderer; software-rendered runs do not establish GPU performance. Unit tests live beside the data/controller/framing modules.

### Recent Imagery

CMR pagination counts raw rows when checking page completion and the record budget. A catalog is truncated when upstream hits exceed the rows examined or the record cap drops valid granules from the last page; discarded malformed rows do not imply unseen imagery.

Programmatic boxes passed to the exported `setBox` and `searchHls` operations
reject missing, blank or boolean edges instead of interpreting them as zero
coordinates. Valid finite numeric edges are accepted; the app’s drag tool, pins and
share links supply complete boxes.

The Inspector shows a Sentinel-2 or Landsat date when a loaded footprint
covers the view center. A positive VIIRS thumbnail reports imagery in the
chosen area, or its matching half at the date line. The tile marks coverage
at the view center as unknown.

- The layer sits in the Data Layers panel's imagery group alongside retained photographic sources.
- DATA ▸ **Recent Imagery** (`recent-imagery`, `src/layers/recentImagery/`) lists the last 30 UTC days of imagery for a selected box and drapes the days you pick: HLS S30 (Sentinel-2) and L30 (Landsat 8/9) at 30 m, and the VIIRS NOAA-21 daily overview at 250 m. Keyless and browser-direct: NASA CMR for which days have HLS granules in the box (`catalog.js`, both collections concurrently, paged with `CMR-Search-After` up to 2,000 records each, `truncated` against CMR `hits`), GIBS WMTS for tiles, Worldview Snapshots for thumbnails and exports. CMR gets a box across the dateline as one bounding box with west > east and reads it as the short box. Worldview's `Data-Present` header is the only availability signal: GIBS answers an empty tile with HTTP 200, and the JPEG overview would drape black, so a day confirmed empty never drapes.
- **Box.** SELECT BOX (`src/ui/imageryBoxTool.js`) claims the pointer like Draw, borrows the stock click actions and freezes the camera only mid-drag; USE VIEW takes the camera rectangle; `boxFromPinAt` grows a 10 km box. Boxes must be ≤ 1,000 km a side and inside the Web-Mercator limit (`validateBox`). A drag whose corners are more than 180° of longitude apart is the short box across the dateline (west > east), measured on that short arc. The draw port previews the wrapped rectangle and its dashed outline during the drag. Worldview Snapshots rejects a west > east BBOX, so EXPORT (`Select one side of the dateline`) and `get_recent_imagery` (`The area must not cross the antimeridian`) refuse a dateline box without requesting one. A refusal (`boxError`, including the tool's own via `reportBoxRefusal`) stays at the top of the panel until a box succeeds; a view over the cap is refused with its size, never shrunk. An oversized box or view (`Box is … km wide · limit 1,000 km`, `View is … wide · …`) sets the hint to `Zoom in or draw a smaller box` and enables ZOOM IN: `zoomToFit()` flies top-down (1.2 s) to the refused box's centre, or the ground under the canvas centre for a view, at the height whose view is about 400 km wide for the canvas aspect and the camera's vertical FOV (`fitViewHeightM`, clamped 5–400 km), and returns that height.
- **Modes, pins and the preview.** The mode is explicit: `image` (one pinned day, slot `a`), `basemap` (that day on the left of a swipe, the basemap on the right: slot `a` splits LEFT and there is no second layer) and `ab` (day `a` left, day `b` right). `setAssignment(slot, key | null)` / `toggleAssignment(slot, key)` pin and unpin; a day is in one slot at most (pinning it in the other slot moves it) and an empty day cannot be pinned. `setMode()` keeps both pins; `b` only drapes in `ab`. While the mode's first empty slot exists the focused day previews in it: a click at once, arrow keys after 250 ms of quiet (`FOCUS_DEBOUNCE_MS`, one timer, last day wins); an unprobed day is followed and previews when its probe says present, an empty or unknown day never drapes and the previous preview stays. A pin change drops the preview until focus moves again, and unpinning takes that layer off at once. `rankLatest` picks START HERE coverage first (a present HLS day whose footprints cover the box, or have none, beats a newer sliver), then newest with all granules ≤ 20% known cloud, then newest; slivers only as `partial`; else the newest non-empty VIIRS day; it is focused and previewed after each search when nothing is pinned. When that day probes empty the next ranked day takes over, and focus still on the empty day moves with it, so the successor drapes once its probe says present; a day the user picked meanwhile, still being probed or debounced, keeps the slot instead (and the Esri lease while it waits), and if that pick probes empty, fails, loses its source or gives way to an empty card the hand-over goes ahead. Escape clears the preview (`clearPreview()`), then cancels the box tool, then blurs — with SELECT BOX armed too, through the tool's `onEscape` interceptor wired in `createApplicationTools`. Pins, mode, box and split changes made in the panel are published with `adoptLayerParams`, never while a share link is being applied.
- **Rendering.** Each of the two slots owns up to two GIBS layers through the renderer's globe port, one on each side of ±180° for a dateline box. `src/maps/imageryHost.js` resolves the surface: the globe while it shows, the photoreal tileset while the globe is hidden, or none (the panel says so). The port moves layers between surfaces. A new port rebuilds them. `MapSourceController.subscribe()` fires after every settled stack switch (silent switches and fallbacks included) and the layer rebinds on it. Tile requests pass a six-slot semaphore of our own (Cesium's global limits are untouched). Under `requestRenderMode` a deferred tile needs a later frame, but a deferral must never request one itself or a stalled tile keeps the scene rendering every frame: a request that finds the semaphore full asks for nothing (the settling request asks for one frame), and a tile Cesium itself deferred goes through one coalesced 250 ms retry. A dateline probe requests both sides of ±180 concurrently, starting the wider side first. Each has a 15 s header deadline, and caller cancellation reaches both. Either side with data makes the day present. Only two confirmed-empty sides make it empty. A failed or timed-out request leaves that side unproven. Both products omit confirmed-empty sides. VIIRS drapes only confirmed imagery because its JPEG would show an empty side as black. HLS can also drape an unproven side. A re-probe keeps earlier proof, present or empty, for a side it could not reach and reuses the layers when the draped rectangles stay the same. DETAILS shows coverage `partial` when a side is confirmed empty and `unknown` when a side is only unproven. Thumbnails: three days probed at once (two fetches each for a dateline box), sixteen decoded images, least-recently-used where a `get` read is never a use; eviction keeps the probe result. The strip's visible window is probed around the focused card; the pinned and previewed days are probed wherever they sit, at the focused card's priority, so a pin restored or assigned off-screen still drapes. A thumbnail request pass over a non-empty strip ends with `retain()`, which cancels queued and in-flight work for days it no longer wants (focus, visible range, pins, sources, the empty-day filter, a share link); a cancelled day already probed present keeps its status. When an automatic day probes empty, its successor is requested again, since scrolling may have cancelled that probe.
- **Esri surface and the swipe.** While any image is on the map (a preview included) the layer holds the map lease (`acquireImageryComparison`, owner `recent-imagery`, `esri-if-photoreal`): on Google 3D the map switches to Esri, because 30 m pixels over 3D buildings do not read, and Cesium's split only works on the globe. The lease is handed back, and Google 3D restored unless the operator changed maps meanwhile, when the last image leaves the map or the layer is disabled; the notice line says so while it holds. While a day is shown the imagery keeps Esri: a manual switch that lands on Google 3D is answered at once with a new lease under the same policy (`keepEsri`), the notice reads `Imagery stays on Esri · CLEAR to use Google 3D`, and the divider never suspends because of a map switch. It re-leases once per switch generation and only for a manual one (`MapSourceController#getSwitchOrigin()` is `manual` for an outside `setStack`, `automatic` for the controller's own fallback or recovery), never for the lease's own switch and never while releasing, so CLEAR and disable still return to Google 3D; a lease another owner holds stays refused. When Esri fails and the controller falls back to Google 3D on its own, the layer lets the lease go without restoring anything, both days drape on the tileset without a swipe and the guidance reads `Esri map unavailable · no swipe`; only the next manual switch to Google 3D takes Esri again, so a failing Esri map is never retried in a loop. Switching between globe stacks (Esri, MapTiler) only rebinds. On a tileset host both images drape without a swipe. The split control (`createImagerySplit`, labels A / B, or IMAGE / BASEMAP) exists only while a swipe is live, recentres on every new comparison (not while scrubbing the second day), except once for a split restored from a link. There is no keyboard shortcut (Space is the app's push-to-talk): SWAP (`#ri-swap`, in the controls row, its slot reserved and the button disabled while no swipe is live) trades the two sides, A to the right and B to the left, or the image to the right of the basemap, and a second click restores; the hint reads `Drag the divider · SWAP trades sides`. The swap is not in the share link, and every new comparison starts unswapped. One opacity applies to both drapes. Another owner holding the lease is reported and the images still drape.
- **Panel.** `#recent-imagery-panel` is rail markup in the Context view (`src/ui/views/ContextView.vue`) beside `#weather-panel`, registered in `PanelLayoutController`, `PanelChrome` and the share panel state (`ui` token `i`), hidden while the layer is off and opened on first appearance unless a stored or shared collapse choice exists (`dataset.collapsedPreference`). `LayerPanel.attachRecentImagery(factory)` mounts the readout (`createRecentImageryPanel` in `src/ui/recentImagery.js`) into its `data-rail-scroller` body, as the weather readout is mounted. The body is a fixed stack in which no block changes height and no control moves in any state: `#ri-actions` (SELECT BOX · USE VIEW · CLEAR, rail-card actions), `#ri-notice` (one line: `#ri-notice-text` with the refusal, error, CLEAR notice or the Esri note, and `#ri-zoom-in` in a fixed slot at its right end, reserved unless an oversized box or view can be fitted), `#ri-strip` (day cards newest first: thumbnail, date, sensor, cloud, START HERE, PREVIEW, and a SHOW chip or A and B chips; ← → Home End move, S / A / B pin, Enter previews), `#ri-hint` (one line: the next step), `#ri-selection` (`#ri-mode` IMAGE · VS BASEMAP · A / B, then `#ri-slot-a` and `#ri-slot-b` with `#ri-unpin-a` / `#ri-unpin-b` kept in place when empty), `#ri-controls` (`#ri-opacity`, EXPORT / EXPORT A and EXPORT B) and `#ri-details`, a collapsed rail card holding the focused day's acquisition, coverage and granules, catalog notes, the empty-days toggle and the imagery credit. Absent controls are reserved (invisible), never removed. Every render preserves the body's `scrollTop`; opening DETAILS then scrolls its card into view once.
- **Share links.** Layer options (token `1`): box edges as integers at degrees × 100000, pins `a` and `b` as compact days (`S20260918`), `m` mode (0 image, 1 basemap, 2 A / B), `p` split percent (share-link only: never stored locally) and `v` for the daily overview. Row chips: `MORE DETAIL · 30 m` (on) and `DAILY OVERVIEW · 250 m` (off).
- Regression surface: the colocated `*.test.mjs` beside each module (shared doubles in `src/layers/recentImagery/testDoubles.mjs`; `src/ui/recentImagery.test.mjs` includes a DOM-structure guard: every control keeps its place in the tree, nothing is hidden, and every fixed-height block keeps the class the stylesheet fixes its height by; it has no layout, so it cannot see movement), `src/ui/layerPanel.test.mjs` (mount), `src/maps/controller.test.mjs` (`subscribe`), `src/data/layerState.test.mjs` (codec), `src/sharelink.celestial.test.mjs` (panel token), and the live gate `scripts/qa-recent-imagery.mjs`, which also measures every control's rect, relative to the panel, across the transitions within 1 px; that measurement is the real layout-shift check. `QA_RECENT_IMAGERY_SLOW_RENDER=1` gives loaded software renderers a 4 s zoom deadline and an 8-sample stability tail; the default is 2 s and 12 samples.

### Split-flap status chips

- The global-loading and traffic-sync labels flip character by character like a departure board. ShellFeedback publishes through the `gev-status` store and `SplitFlapText.vue` plays the `splitFlap.js` cascade; each label has one writer. When an owner is destroyed it publishes the label `stopped`, which rests it at once. The progress counters (`#*-sync-progress`, `#global-loading-detail`) are deliberately left as plain `textContent` — they tick several times a second, and flapping them reads as a slot machine.
- `#global-loading-label` doubles as the universal top-center status banner, so anything routed through `_showGlobalStatusNotice()` flaps as well — in particular the share-link restore notices. That needs no special case: `planSplitFlap()` compresses the stagger to hold the 620 ms budget (26 ms → 6.9 ms per column at that length), every column is reserved for the whole cascade, and `element.textContent` is the complete notice at every instant, so the `aria-live` region announces the whole sentence rather than a fragment. A notice deferred minutes past boot is equally safe: the long-lived `Text` node is never replaced.
- **DOM text is the truth, and its node NEVER moves — do not "fix" this.** The label is a `.gev-flap-text` span holding one long-lived `Text` node, plus an `aria-hidden` `.gev-flap-cells` sibling; the component's `v-flap-text` directive writes it, because Vue would patch a lone `{{ text }}` child by setting `textContent` and swap the node. The ONLY text operation for the life of the chip is `node.data = next`. Nothing is reparented, so the label is never transiently empty and the `aria-live` region never sees a removal/reinsertion pair it could announce twice. `element.textContent` is the settled string at every instant, because the cells carry no text at all: both glyphs are CSS generated content (`::before` from `data-flap-prev` = outgoing, `::after` from `data-flap-next` = incoming), which never reaches `textContent`. This keeps QA pins honest. Whether the label is on screen is read once the change has rendered, after its chip shows or hides with it; the cells go in before the browser paints.
- **No animation loop, and exactly ONE `setTimeout` per change.** CSS `animation`/`transition` only, triggered once per text change and staggered through a per-cell `--gev-flap-delay`. The single timer is the settle that strips the cells; the width ease ends on a `transitionend`/`transitioncancel` listener, never a second timer. Idle cost is zero, there is no periodic work, and nothing requests a Cesium render or takes a render-governor hold. An unchanged label is not republished, which is required — the chips are recomputed by a 60 ms and a 500 ms ticker.
- **Only what was visible flaps away.** An interrupted cascade (A→B cut short by C) derives each column's outgoing glyph from `visibleGlyphs()` — what that column is actually SHOWING at that instant, which for a column whose stagger has not elapsed is still A, not the pending B. `FLAP_TURN_RATIO` must track the `gev-flap-out`/`gev-flap-in` keyframe crossover in style.css.
- **Columns never renumber mid-cascade — do not "optimise" this away.** For the whole cascade the board keeps one column per index of the LONGER string, each holding its own width; a column the new string does not reach flaps to a BLANK in place (`data-flap-next=" "`) rather than collapsing. Collapsing stacks the absolutely-positioned outgoing glyphs on one x AND lets a later glyph slide into an earlier column, which makes `visibleGlyphs()` lie and the interrupt rule flap the wrong glyph away. Pinned by "a cleared column holds its place instead of letting later glyphs slide left".
- Length changes are eased, never snapped, and the ease is placed so it never fights the flaps (`.gev-flap-sizing`): a GROWING label reserves its columns as the cells go in and eases at the START; a SHRINKING one holds full width for the whole cascade and eases at SETTLEMENT.
- Accessibility: the cells sit in an `aria-hidden` wrapper and the settled string is real text in the a11y tree, so the `aria-live` chips announce the label once per change rather than character fragments. No `aria-label` is used — ARIA prohibits naming a generic `<span>`. Because the text node is permanent and only its data changes, a label update is a single `characterData` mutation and settlement is none — node churn in a live region can double-announce.
- A chip hidden by recording mode or an un-`.visible` (`opacity: 0`) traffic chip swaps instantly instead of animating where nobody can see it; `prefers-reduced-motion: reduce` does the same.
- Regression surface: `src/splitFlap.test.mjs`.

### Detection

- `src/data/detection.js` samples enabled layers through each layer's `getDetectableObjects()` contract (at most 2,600 candidates per layer, `LAYER_CANDIDATE_CAP`) and renders bounding boxes/labels from the shared host's sole Cesium post-render callback so boxes align with the final camera frame.
- Detection diagnostics count fading labels from the arbiter rows that are
  actually rendered. The label QA harness uses time-weighted label exposure for
  churn and requires conclusive solve/frame samples at both its 12,000-object
  pathological field and 5,200-object normal field without relaxing budgets.
- `src/data/detectionDraw.js` performs the batched, DPI-crisp canvas drawing for tier-colored labels, corner brackets, callouts, and distance-scaled tracked boxes. Unit tests cover label measurement and draw geometry.
- **Ambient contact labels:** detection callsign callouts paint
  on the shared normal-blend world-overlay canvas as their own host lane
  (`detection-callouts`) — NOT on the screen-blended sensor surface. `screen`
  can only lighten, so a dark backing plate drawn there is a no-op over sunlit
  ground and the text dissolves into the imagery. Brackets, the scanline wash
  and the mode banner stay on the sensor surface; the callout lane registers
  in the same `detection` slot, so callouts keep their z-position beneath every
  ordinary overlay card and beneath the tracked readout. Plate fills come from
  per-theme `calloutPlate` / `calloutPlateSpace` tokens (~63% / ~73% of the
  tracked card's `CARD_PLATE_ALPHA`), resolved once per style change; space-tier
  contacts take the heavier one. Rows are pooled, and an empty field must clear
  the replay buffer or the final callsigns strand on the canvas. **Do not move
  callouts back onto the sensor surface, and do not merge the plate tokens into
  `labelBg`** — that token is the scanline wash and shifting it retunes the
  sensor texture. Plates are additionally **backdrop-selective**:
  `skyBackdropFactor()` (`src/data/iconOrientation.js`, exact scaled-space
  ellipsoid silhouette) feathers the plate FILL ALPHA to `SKY_PLATE_SCALE`
  (0.18×) for labels above the horizon — sky backdrops read as near-bare text,
  terrain backdrops keep the full plate — across a smoothstep band of
  `HORIZON_FEATHER_RAD` (~1.09°/side). Only the plate alpha feathers; text,
  tier accents, leaders, brackets, and the tracked readout card are untouched.
  **The test is TWO-REGIME, and only the first regime is a ray test.** Above
  the ellipsoid, `1` means the view ray genuinely misses
  the planet and the function is the exact complement of the occluder. **At and
  below the ellipsoid the horizon is EYE LEVEL** — the local geodetic
  horizontal plane through the camera — and that is NOT a ray-miss test: from a
  −18 m camera the ray to a contact 900 m up crosses the ellipsoid and still
  reads sky, deliberately, because the ellipsoid it crosses is not a surface
  anyone can see. It is reached by clamping the tangent cone's half-angle at
  90°, the continuous limit of the same formula (the horizon dip goes to zero
  at the surface), and is the convention Cesium's `EllipsoidalOccluder` already
  uses there, so the two stay sign-consistent. This is not an edge case:
  coastal airports sit at NEGATIVE ellipsoid height (JFK ramp ≈ −30 m, geoid
  ≈ −34 m), so a ground-level camera is genuinely inside the ellipsoid and
  **must not** be treated as degenerate — doing so puts a full plate behind
  every label on an empty sky. Fail-closed covers only unanswerable input
  (null, zero-length ray, non-finite camera, camera at the planet's centre).
  Note the pairing: from such a camera the occluder culls every contact BELOW
  eye level before detection sees it, so ground-backed labels only reappear
  once the camera clears the ellipsoid.
- **Street vehicles behind geometry lose their bracket and callout:** a
  contact a layer marks `depthTested: true` (only Street
  Traffic does) is tested against the depth the scene drew, and is left out
  of the overlay while a building, 3D tile, terrain or any other drawn
  surface stands in front of it by more than a margin: 3 m, or what a 2 m
  rise above the vehicle on its line of sight takes when the camera looks
  down on it, and above 3 m never more than 2% of its range (2% applies
  outright at grazing angles or when the camera looks up). A flat
  2% would let walls, awnings and trees 10 to 20 m in front of a street 1 km
  away pass as the road. That includes vehicles the road data routes through
  tunnels. Every other layer
  is untouched: retained non-depth-tested layers draw their markers over the
  scene on purpose and keep their labels over it. The test runs on the GPU
  (`src/render/cesium/sceneOcclusionProbe.js`): one occlusion query per contact,
  repeated every 100 to 200 ms, answered a frame or two later, with nothing
  read back from the GPU and so no stall. A contact hides as soon as a
  "hidden" answer arrives and returns 600 ms after its last one, which keeps
  a contact on a silhouette edge from blinking; a callout whose contact goes
  behind something is dropped at once rather than faded out on the facade.
  A contact new to the view, or back in it after longer than a retest
  interval, is held back until its first answer (at most 400 ms, longer
  when a crowded view stretches the retest pace), so orbiting a city does
  not flash a bracket for each vehicle that swings into frame behind a
  building. A callout placed beside a visible vehicle can still overlap a
  facade; that is where the callout was placed, not the vehicle being
  behind it. These times run on painted frames,
  so a hidden tab or an idle scene does not expire them.
  Do not swap this for `scene.pickPosition` per contact or for a depth
  read-back: both wait on the GPU process (measured 0.2 to 1.4 ms per pick,
  and 1.5 to 25 ms per `getBufferSubData` even behind a signalled sync
  object). With no pick depth (2D or Columbus view, depth picking off) or
  after a failed self-check, nothing is hidden and
  `getDetectionDiagnostics().surfaceDepthMode` reads `off`; a WebGL 1
  context reads depth back synchronously about 8 times a second and reads
  `sync`. The renderer internals this relies on are listed, with the engine
  version they were checked against, in `readSceneDepthSource`.

### Not Currently in Runtime

- Weather radar (no reliable visible payoff)
- General replay systems beyond retained layer-specific history and the world clock
- LiDAR explorer

## Auth + Launch

Vite's development filesystem deny list excludes local `.gev-logs/` and
`.gev-cache/` contents and the package checkout's root `dist/`, while allowing
dependency `dist/` assets. Checkout glob characters are escaped. This does not
apply to `public/` assets or built-preview serving.

- Recommended launcher: `./scripts/dev-fresh.sh` (also: `dev-secure.sh` for stricter bindings)
- A successful Pinokio install writes the owner-only `pinokio/.installed`
  marker. The nested launcher menu resolves that marker from its own directory:
  an absent marker exposes Install, a present marker exposes Start, and a
  running server with a captured ready URL exposes Open God's Eye View. That
  default item uses Pinokio's `popout` option to open the system browser; the
  Server item keeps the launcher console. The app's framing headers are not
  relaxed for Pinokio. This does not assume all Pinokio desktop versions enforce
  those headers in their embedded view.
- Build gate: `npm run build`
- Network access: local-only by default (`HOST=localhost` in dev-fresh.sh); LAN is an explicit opt-in via `HOST=0.0.0.0` (launcher prints a key-exposure warning + LAN URL; see SECURITY.md)
- Google key expected in Keychain service `google-maps-api` (or `GOOGLE_MAPS_API_KEY`, or `.env`)
- An empty string is not "unset" on either side of the launcher, and both sides are handled. `scripts/read-dotenv-value.mjs` hides the requested key from `process.env` for the duration of the read (Vite's `loadEnv` otherwise lets an inherited empty export win over the parsed files) and restores it after. A key the launcher resolves to nothing is then removed from the dev server's environment outright (`env -u`), not merely omitted — the child inherits this shell's environment, and Vite backfills `.env` only over undefined variables, so an empty export in either place would shadow a configured key.
- `.env` supported via `.env.example` template

### Proxy/Security Baseline

- Proxy error payloads are sanitized (no internal error details returned to clients).
- That holds for the OpenAI paths too: `/api/openai/hud-summary` never relays OpenAI's own `error.message`, `/api/realtime/token` passes successful ephemeral-token responses through but answers with a fixed error when minting fails or upstream rejects the request.
- `OPENAI_API_KEY` remains server-side only and remains the default voice credential. The optional OAuth mode reads the local ChatGPT/Codex access token server-side on loopback only; the browser receives only ephemeral Realtime client secrets from `/api/realtime/token`.
- `/api/google/nearby-places` keeps the Google key out of Places requests issued for voice scene context.
- `/api/google/text-search` keeps the Google key server-side for view-biased Places recovery used by annotation resolution.
- The Places and geocode routes cache only an answer (`private, max-age=300`). For geocode, that means an HTTP success with `OK` or `ZERO_RESULTS`, because Google sends `REQUEST_DENIED` and `OVER_QUERY_LIMIT` as HTTP 200. Every other reply, including an unreadable Places 200 (answered as a 502), is `no-store`.
- `/api/overpass` is bounded by body/response caps, per-client/global rate limits, concurrency limits, operator-configured upstreams, in-flight dedupe, cache bounds, and static validation that every selector is spatially bounded.
- `/api/military-installations` uses an independent limiter with the same 90-per-client/300-global one-minute bounds, so viewport installation refreshes never consume `/api/overpass` annotation capacity.
- `/api/route` proxies bounded OSRM route requests for annotation routes, with profile allowlisting, distance caps, response caps, caching, and sanitized "no route found" errors; routing outages return 502.
- Realtime debug logs redact API keys, bearer tokens, client secrets, and image data URLs before writing to disk; request bodies are size-capped.
- `/api/realtime/debug-log` enforces an always-on 120-per-client/400-global one-minute limiter (not the opt-in `GEV_RATELIMIT_OPENAI_PER_MIN` bucket the cost-bearing OpenAI routes share), appends asynchronously through a serialized queue, and rotates `realtime-conversations.jsonl` at 32 MB keeping one prior generation, so the sink is bounded at twice that regardless of session length. A malformed record answers 400 and a failed write 500, both with a fixed message.

## UI/UX Runtime Defaults

- Trackpad pinch zoom is registered as Cesium's `Ctrl+wheel` camera input.
  Pixel-mode pinch and ordinary scrolling deltas receive bounded amplification
  before reaching the canvas; line/page-mode and native touch-pinch paths are not
  amplified. The application scene owns and removes the relay listener.
- On macOS, Command+drag on the globe tilts and rotates the camera as
  Ctrl+drag does, since Ctrl+click is a right click there; Ctrl+drag still
  works. Pointer and mouse events with Command held (and Ctrl not) report
  Ctrl to Cesium's camera controller (`src/render/cesium/commandDrag.js`).
  Wheel events are never remapped, so Ctrl+wheel stays the trackpad pinch.
  Other platforms do not remap Command.
- Z ladder: panels around 100, voice pill 150, toast 200.
- Panel POSITION keys are versioned `v8` (`godsEyeView.v8.panelPos.<id>`); collapsed-state keys are `v6`. Position keys of earlier versions are ignored, so stale DISPLAY placements that could overlap the Context rail are not restored.
- Map Source lives in the Visual panel. The left accordion contains no MAP STACK panel, and the share registry has no `k` panel token, so a `ui=k...` state takes the ordinary unknown-token skip.
- The voice and chat panels share the left panels' glass surface (`--glass-bg`, `--glass-border`, blur(24px) saturate(1.4); `src/ui/styles/ai-chat.css`). The docked voice control draws its own blur on a layer behind it, so the panels inside it still blur the map.
- The desktop right rail (`#right-context-rail`) owns `DISPLAY` and `GLOBAL CONTEXT` as one fixed responsive stack in that order. Its compact buttons use the same 176 px width as the left accordion and one consistent 50 px height, share the left stack's 52 px edge inset and measured top baseline across HUD variants, then constrain themselves against visible HUD/chrome rectangles and the remaining vertical corridor. `DISPLAY` is not draggable, and saved coordinates from the draggable-panel keys are ignored.
- DISPLAY presents map sources, detection controls and Reset to default.
- Display and Context use matching 330 px expanded widths and matching compact tab dimensions. The parameter panel is part of Display's expanded content. One right-rail panel is open at a time in the fixed Minimal HUD layout (the collapses that rule forces are not persisted) and collapsed launchers are hidden; the panel rail beside the stack switches between them (see Panel rails). The most recently opened right-rail panel owns the lane even when it appears later in DOM order; passive restoration and automatic disclosure do not replace that explicit owner. When the open panel exceeds the measured corridor, it scrolls internally.
- At 720px and below both panel stacks (`#left-panel-stack`, `#right-context-rail`) go edge-to-edge and scroll vertically. Every hosted panel's decorative `.panel-glow` is pinned to its panel box there (`inset: 0` in `src/ui/styles/responsive.css`): on desktop the glow overhangs the panel by 18–20 px as harmless paint, but inside a scroll container an overhang is scrollable overflow on both axes and draws a horizontal scrollbar band plus a vertical scrollbar that scrolls nothing but glow whenever Context, Data Layers or Authoring is expanded. The glow's blur is ink overflow and never scrolls, so the pin does not change the look. Do not fix this by clipping the stacks: `overflow-x: clip` would not remove the vertical scrollbar. Context draws no glow at all (`display: none`), so it is not part of that pin. Pinned by `src/ui/panelRails.test.mjs` against every `(max-width: 720px)` block in the flattened stylesheet.
- Detection mode is configurable and starts at DENSE 75, with ELASTIC allocation, 7% fade and 1% outside opacity.
- Detection runs in the bottom lane of the shared host's single world-overlay `postRender`
  listener (not `preRender`); in `preRender` bounding boxes drift at close zoom.
- **Detection takes NO continuous-render hold (`src/data/detectionRenderDemand.js`).**
  It repaints on CHANGE and asks the governor for exactly one more frame while work that spans
  frames is still outstanding. With detection on by default, an unconditional
  `holdContinuousRender('detection')` would pin every idle first-run tab at 60 fps, defeating the
  render governor. A parked scene with zero layers renders **0 frames per 5 s with detection ON,
  identical to OFF**. Gated by `scripts/qa-perf.mjs` §1b, which also counts the PAINTER's own
  frames so a painter disabled outright cannot score a perfect idle. The invariants:
  - **Every kind of outstanding work must terminate.** A predicate that can stay true forever is
    the hold under another name. Three qualify: the enable fade-in, label fades, and a solve the
    frame could not run.
  - **Label fades count in BOTH directions.** A newly selected label is `selected`; counting only
    the fade-out tail leaves it invisible on a parked scene until an unrelated frame arrives.
  - **Paint and demand share ONE monotonic timestamp** — the host frame's `frame.timestamp`
    (`performance.now()`, sampled once per frame). Re-sampling drops the terminal frame of a fade
    (a paint at 219 ms draws alpha 0.99545; a policy re-reading at 220 ms says "done"), and a wall
    clock that jumps backwards keeps demand alive until it catches up. Nothing in the draw pass may
    use `Date.now()`.
  - **A skipped paint DEFERS, never cancels.** The relief valve's skip and its follow-up request
    come from one predicate (`shouldSkipDetectionPaint`), so it cannot drop the only frame that
    was requested.
  - **A changed detectable set dirties the solve.** Detection PULLS candidates per paint but
    re-solves on a private 125 ms throttle, so a layer tick that swaps contact A for B can be
    spent on a paint that declines to re-solve. `markDetectionSourcesChanged()` is called from the
    manager's layer tick and visibility change, next to the render request each already makes —
    discrete events seconds apart, never per frame — and it deliberately does not request a frame
    itself, because the caller already did.
- The detection MODE BANNER (`DENSE VIS:… SRC:… DENS:…% ELASTIC …ms`) is
  developer telemetry and is HIDDEN by default. It paints only under
  `?detectDebug=1` (the `trafficDebug` convention), resolved once per
  `initDetection`. The same numbers are always available from
  `getDetectionDiagnostics()`. On a zero-object frame the "armed, nothing in
  view" signal is carried by the scanlines and sparse focus ring, not the banner.
- The HUD summary's `NEAR <landmark>` callout is capped at 150 km (metro scale).
  Beyond that it falls through to the `SECTOR <lat> <lon>` readout. The POI
  catalogue covers eight cities, so a looser bound would make the HUD announce
  landmarks on other continents.
- Panoptic mode shows labels on ALL items (no stride skipping). Tracked/selected items keep bounding box but suppress label (skipLabel flag). Tracked items get enlarged bounding boxes (56×44 vs default 22×14).
- **Photoreal horizon blend:** Cesium's sky atmosphere remains enabled behind the hidden base globe, but its light intensity, saturation, and brightness are reduced from the library defaults so the distant Google Photorealistic 3D Tiles boundary blends into the sky instead of producing a bright cyan horizon seam.
- Voice control UI (`#gev-voice-control`) shows status states OFF / CONNECTING / LISTENING / EXECUTING / ERROR.

### Current Global Post Defaults

Presentation is fixed: normal/unfiltered map, visible Minimal HUD, transparent
scope/no mask, atmosphere and stars on, Sun/Moon/Milky Way off, bloom off,
sharpen on at 0.8, hard 60 FPS ceiling. Day & Night remains toggleable.

Detection is configurable and starts at DENSE 75, ELASTIC allocation, fade
7%, outside opacity 1%. ELASTIC shares capacity across available candidates;
WEIGHTED applies family allocation. Selection protection, keyhole fading and
coverage accounting remain detection policy, independent of scope rendering.

Defaults, markup, reset and newly emitted share state must agree. Legacy
long-link parse fallbacks are separate frozen meanings (for example `ko`
defaults to 5 there); compact field defaults are pinned in the codec.
Bare-URL layer startup uses deterministic defaults; explicit shares take
precedence without overwriting recipient preferences.

## Renderer contract

`src/render/contract/` types the renderer contract, version `0`: nine ports
(frame, globe, draw, camera, query, input, effects, credits and quality),
plus the renderer itself. `PORTS` lists every member at run time, and
`contract.test.mjs` keeps that list and the types in step.
`src/render/stub/` is a renderer that draws nothing, with the default
camera's exact maths. `src/render/conformance/` is the suite: logic checks
in Node, plus camera traces recorded from Cesium's own `Camera` into
`goldens/camera.json`. It also holds the reference scenes, whose views are
checked against `goldens/visual/` on the `/dev/conformance/` page.
`npm run qa:conformance` runs the logic checks on the Cesium renderer in
headless Chromium, in CI too. After `destroy()` the Cesium renderer's
handles do nothing, and `renderOnce` and `capture` reject. See
[RENDERER-CONTRACT.md](RENDERER-CONTRACT.md).

A `flyToBounds` sphere's `center` is ECEF (`Sphere.center: Ecef`,
`src/render/contract/common.d.ts`). The Cesium camera port also reads a
`{ lon, lat, height }` centre, but a camera that reads the contract's type
finds no `x`, `y` or `z` in one, flies to a NaN eye, and the next frame stops
the globe drawing. Every caller converts with `fromDegrees` (`src/geo/`): a
drawn mark's Fly to, an installation's focus and
roster preview, and street level's photo framing. The shared test camera
(`bindFakeCesiumCamera`, `src/testSupport/fakeCameraPort.mjs`) throws on a
centre that is not `{x, y, z}`, and
`src/render/contract/flyToBoundsCentre.test.mjs` fails on a call in `src`
whose centre the call site settles as an object literal with `lon` or
`lat` and not all of `x`, `y` and `z`.

### The application and its renderer

The application starts on whichever `RendererPlugin` it is given
(`createStandaloneApplication({ renderer })`), and on Cesium when none is.
`src/app/scene.js` loads the Cesium adapter (`src/render/cesium/application.js`)
only then, with `import()`; the standalone page starts that load as it
starts, beside its own setup. Outside `src/render/` no code reaches a
renderer's own objects: the allow-list of files that may,
`src/render/viewerAccessAllowList.json`, is empty.

- What every layer and tool is handed is the scene object
  (`createSceneHost`), bound to the renderer: its container, and whether it
  is destroyed. Everything else goes through the renderer's ports.
- What a renderer's own plugin adds beside the contract (stale draw-command
  trims, inline panel drawing, the zoom-out guard, its own map engine, the
  detection overlay's occlusion probe, what QA scripts read) it hands through `src/render/applicationHooks.js`; the
  application uses each where given and does without where not.
  Renderer-only startup (Cesium's free-look limit, credit keyboard access)
  runs in that plugin's `create`.
- The map stacks switch through the plugin's map engine, else the globe
  port (`src/maps/globeEngine.js`): Esri as `xyz` imagery, Cesium
  ion imagery as `world` imagery, terrain as `world` terrain, or the
  ellipsoid where no keyless terrain is offered, and photoreal as the port's
  photoreal base. A photoreal base that fails to come back leaves the globe
  shown.
- The renderer follows its container's size (`Renderer.resize`, from a
  `ResizeObserver`).
- The credits: the Cesium renderer's plugin says it shows them in a display
  of its own (`ownCreditDisplay`; `#cesium-credits`), which it keeps. On the
  stub, the application shows what the credits port lists in its own line
  at the bottom left (`#gev-credits`, `src/ui/creditsView.js`): the inline
  credits on the line, the rest (the layers' data credits among them) in
  the "Data attribution" list it opens, a keyboard button with Escape to
  close.

`npm run qa:stub-boot` boots the whole application on the stub with only
the contract's required members (`dev/stub-app/main.js`, served in place of
`src/main.js` on the application's own page), headless. It fails if
the credits line is not shown or its list is empty, if Cesium's code is
requested (the one stylesheet `vite-plugin-cesium` links
into every page is reported), on any page or console error, or if a data
layer (transit, traffic,
weather radar and satellite imagery, wind, FIRMS, wildlife, shipwrecks,
news) fails to turn on or off. A
feed's failed response (no key, no network) is reported, not failed;
`--strict` also fails a layer that drew nothing, and `--all-capabilities`
gives the stub every capability. CI runs it in the browser job.

`src/geo/` (export `./geo`) is the Cesium-free maths: WGS84, ECEF and
geodetic conversions, surface normals and east-north-up frames, as plain
`{x, y, z}` objects. It follows Cesium's formulas step for step, and
`geo.test.mjs` checks it against Cesium. The stub renderer's maths is built
on it.

## Operational Notes

- **Earthquake discs are STATIC geometry.** Every quake is a `CLAMP_TO_GROUND`
  ellipse; a `CallbackProperty` axis would re-tessellate its ground primitive
  every frame (32.4 ms/frame and 30 fps on a 58-event feed). The axes are plain
  numbers, redefined only when a poll brings new data, and the radius does not
  pulse. Because nothing in the layer animates
  per frame, it holds NO continuous-render hold — the governor stays idle with
  earthquakes on, and the manager's `layer-tick` / `layer-visibility` requests
  carry new data to the screen. Pinned in `src/data/earthquakes.test.mjs`.
  The one animation is the selected quake's contour lines
  (`src/app/layers/earthquakeRipples.js`), painted on the world overlay, not
  the ground set: they ask for frames for `RIPPLE_ACTIVE_CYCLES` (3) runs out
  to the disc's edge after a selection (about 14 s), only while the disc is on
  screen, then rest as still contours and ask for none. A parked camera with a
  quake selected therefore returns to idle. A feed refresh updates the
  selected quake in place: it neither runs the contours again nor takes back
  a shared selection made since; only a click or a label's activation does.
  Selecting fades that one disc's flat fill once (an `upsert`, not per frame)
  under the painted gradient.
- **Geocode framing has an off-centre sanity gate.** A viewport that is both
  bigger than any city (>300 km diagonal) and not centred on its own geocoded
  location (anchor >15% of the diagonal from the centroid) is replaced by a
  40 km metro box on that location. This is what stops "Tokyo" — which geocodes
  as the PREFECTURE, islands and all — from framing open Pacific. `country`
  results are EXEMPT by decision (several have the same pathology from overseas
  territories; reframing a country is a product decision, not a bug fix), and an
  explicit `viewMode: 'overview'` ask bypasses the gate entirely so "show me an
  overview of Hawaii" still frames the whole administrative area.
- **Viewport framing is antimeridian-safe.** `flyToViewportBounds` pads from the
  short-way-round longitude span and wraps the padded edges, so a dateline-
  crossing box stays its true width. Raw subtraction would inflate a 0.41° metro
  box to 86.7° and a 60° territory to 132°.
- **Point distances take the short way round 180°.** The annotation
  resolver's `approximateDistanceM` (voice "point out" proximity checks) and
  `places_nearby` distances wrap the longitude difference. Raw subtraction would
  put Savusavu 38,148 km from a camera over the Lau Islands, so the proximity
  check would refuse it, and would sort a place 2 km across 180° last.
- Panel positions have a versioned storage name, `godsEyeView.v8.panelPos.<panel-id>`, but the current rails lay panels out adaptively and write none. Legacy draggable-panel position keys may remain in local storage, but the map-mode right rail ignores them. Collapsed state does persist for every panel at `godsEyeView.v6.panelCollapsed.<panel-id>` (`'0'` open, `'1'` closed, absent means the panel's own default).
- Annotation resolver behavior is pinned by `src/annotations/annotationResolver.test.mjs`; re-run that suite before changing place-resolution scoring.
- Traffic tile cache is capped and traffic layer supports explicit destroy cleanup.
- Traffic feed state is honest about simulation. `getStats().mode` is the
  CONFIGURED source ('live' = a TomTom key is present, 'sim' = keyless), NOT
  this instant's health — health rides on `error`. Keyless reads FALLBACK with
  `SIMULATED — add TomTom key for live` in both the sync chip and the panel
  meta line; an unreachable `/api/tomtom/status` reads
  `SIMULATED — traffic service unreachable`; a total flow-fetch failure in live
  mode sets `error` (DEGRADED · `SIMULATED — <reason>`) and zeroes the stale
  coverage number. `stats.loading` covers outstanding flow work as well as the
  road fetch, so a flow failure landing after the first paint still ends the
  shared loading batch as LOAD FAILED. Harnesses must gate on `!stats.error`,
  never on `mode === 'live'` alone. When the drawn flow came from the proxy's
  cached STALE-BUDGET / STALE-ERROR tiles, `getStats()` reports `stale: true`
  and `oldestTileAt`, the row reads STALE with the oldest tile's age, and the
  sync chip reads
  `STALE · Roads: <source> · Flow: cached TomTom tiles` instead of LIVE.
- Traffic runs in `sim` mode (white dots, hardcoded speeds) unless `TOMTOM_API_KEY`
  is configured (env or Keychain `tomtom-api`/`api-key`), which enables `live` mode:
  TomTom flow vector tiles via the budget-governed `/api/tomtom` proxy
  (`.gev-cache/tomtom/`, 120 s TTL, `TOMTOM_DAILY_TILE_BUDGET` default 6k/day,
  sized so a 31-day month stays inside TomTom's 200K/month free allowance),
  decoded client-side for green/amber/red dot color and speed/density scaling
  (`trafficFlowStyle.js`).
- Road source (`src/layers/traffic/roadModes.js`): the Street Traffic row has
  TomTom / OSM / Hybrid chips (`roadMode` param, stored in the existing layer
  state `lo` field, no new share token); `?trafficRoads=tomtom|osm|hybrid`
  overrides restored state until the user picks a chip. A host may offer
  fewer modes with `createTrafficSource({ roadModes })` (a non-empty subset,
  default all three): only offered modes get chips (none for a single mode),
  and other choices from chips, restores, share links or the query are
  ignored. Without `osm` the layer never simulates: keyless or with the
  status probe unreachable, loads fail with "TomTom roads need a TomTom key"
  or "TomTom roads unavailable while the traffic service is unreachable" and
  no roads are drawn.
- Row toggles (live mode only): after the road-source chips, Lines draws
  every road with flow as a steady draped line in its bucket color (green
  free, amber slow, red jam; jam first, then slow, then free, longest first,
  capped at 1,500; on 3D tiles under photoreal, on terrain or tiles
  otherwise), and Dots shows or hides the moving dots (hidden dots are kept,
  are not offered to detection overlays, and hold no render frames).
  Without live flow only a hidden Dots toggle is offered, so dots hidden by a
  live choice, a restore or a share link can always be shown again.
  Defaults: Lines off, Dots on. Both are `lines` / `dots` params stored in the
  layer state `lo` field (`l`, `d`). Toggling either restyles in place, with
  no refetch. With Lines off, the owner `jamViz` heat-line prototype draws as
  it does without the toggle. With no stored choice
  the default is Hybrid with a TomTom key and OSM without one; share links
  without a road-source choice likewise use the
  installation's default (Hybrid when keyed, OpenStreetMap when keyless). Without a key
  every choice draws OSM roads and the status says the choice needs a key.
  TomTom draws only flow-tile lines with their own flow; roads without flow
  are not drawn and the status says so. A `full`-coverage flow line carries
  both travel directions, a `one_side` line the direction it is drawn in.
  When an opposite-direction `one_side` line runs within 5 m of at least two
  of three points a quarter, half and three quarters along a `one_side` line,
  the two are one street's directions and each
  gets a two-way direction's half share of dots, so the street is as dense as
  one `full` line.
  OSM draws OpenFreeMap roads with flow matched onto them (below). Hybrid
  draws eligible TomTom motor-road lines and adds OpenFreeMap roads only where no eligible TomTom line
  runs within 35 m in the same travel direction (30 degrees), tested every
  10 m; only uncovered stretches of at least 40 m are kept, and they are
  simulated. When exactly one side is a motorway/trunk mainline (TomTom
  `Motorway`/`International road`; OSM ramps count as ordinary roads) the
  radius is 15 m, so public frontage roads beside a freeway stay. Flow values are ignored for this test, so an uncertain overlap
  drops the OpenFreeMap copy, never the TomTom line; opposite carriageways
  stay. OpenFreeMap tiles stream first and are drawn plain until flow
  arrives, then one replacing snapshot applies the TomTom lines and dedupe.
  Status examples: `LIVE · Roads: TomTom · Roads without flow hidden`,
  `LIVE · Roads: TomTom + OpenStreetMap · Flow 81%`; Hybrid with no TomTom
  line in view names OpenStreetMap alone. TomTom mode skips the z14 detail
  pass and never requests OpenFreeMap unless it falls back without a key.
  Matching reuses `flowMatch.js`: seven road samples, a 35 m nearest-segment
  radius, 30 degree travel-bearing tolerance, and a bounded
  3x3 probe in a 100 m spatial grid. At least half the samples must match;
  the median flow level supplies speed/color and any matched closure stops
  dots in that travel direction. Two-way roads have independent forward/reverse
  records; one-way direction is enforced. Equal-distance candidates with
  contradictory flow/closure are left simulated. Matching runs only on load/refresh, never per frame.
  Flow stays at z12 with the same 16-tile cap, 120-second cache and server
  daily budget. Lines are clipped to tile cores before caching and to the
  look-at viewport fetch box before road conversion or matching. Unmatched
  roads retain white simulated dots at free-flow speeds (unless the explicit
  uncovered-roads hide option is enabled). Cached OSM road snapshots are
  rematched on every load; TomTom and Hybrid views are recomposed from the
  bounded tile caches each load because their roads carry flow. A snapshot
  is cached only when the load drew plain OpenStreetMap roads, and the cache
  is not read before the TomTom status probe settles (except for an explicit
  OSM choice), so Hybrid fill is never replayed as OSM roads. Failed flow
  refreshes clear old matches and report simulation. `flowCoveragePct` is the
  percentage of shown dots on roads with flow, including all unmatched dots in
  the denominator and excluding dots hidden by closures. It reads 1–99 whenever
  both matched and simulated dots are shown, so rounding never turns a few
  matches into `(no matches)` or a few simulated dots into full coverage. The
  OSM keyed status reads `LIVE · Roads: OpenStreetMap · Flow: TomTom · N% cov`.
  Road fetch coverage follows a 5×5 ellipsoid sample of the central screen square.
  Horizon rays are capped at 10 km from nadir (reduced if necessary to fit
  16 z12 tiles); polygon-intersecting tiles load nearest first. Up to 16 z14
  tiles provide near detail, with z12 roads beyond them. Cached tiles serve
  revisits without requests, and settled coverage, not box overlap, is the gate.
- OSM geometry (OSM mode and Hybrid fill) comes from OpenFreeMap's immutable versioned tiles:
  successful TileJSON metadata prefetched at enable and cached for the source lifetime, z12 wide pass and
  z14 detail below 4.5 km. The nearest 16 intersecting detail tiles cover the
  near field; coarse roads remain outside successfully loaded detail cores.
  Partial coverage retains coarse roads under missing tiles and retries at most
  three times with bounded backoff, reusing successful tiles. A failed detail pass retains major roads and separately
  reports "Detailed roads unavailable". OpenMapTiles admits motorway, trunk,
  primary, secondary, tertiary and minor roads, excluding access restrictions,
  path subclasses, indoor ways and tunnels. Bridges and ramps inherit the motor
  road's eligibility; the ramp flag alone never admits a path. Service ways,
  including untyped ones, parking aisles, driveways, drive-throughs and alleys,
  are excluded: their tiles do not establish public through traffic. TomTom
  admits only its eight named motor-road types, rejecting Non public road,
  Parking road, Walkway road and unknown categories for geometry, flow matching
  and Hybrid deduplication. Eligibility follows provider classification; omitted
  or incorrect upstream restrictions remain a source limitation.
  Only eligible road geometry receives dots;
  reverse one-way lines are reversed. The shared tile source caps each view at
  16 tiles per pass (32 OpenFreeMap tiles total), four concurrent requests and 4 MiB per response. OpenFreeMap retains
  up to 192 decoded tiles/32 MiB in one shared decoded cache (four times body
  bytes as a storage estimate); traffic and installations each keep their own
  slice of those tiles within 12 MiB and outlines within 8 MiB, charged at the
  slice's estimated object size. The charged budgets total 64 MiB;
  they are estimates, not a measured heap bound, and each consumer slice is a
  copy (`structuredClone`) made once per cached tile. Other tile sources retain
  the 64-tile/24 MiB defaults. Identical source-version/XYZ
  requests share one download/decode, with independent caller cancellation. Parsed road views have a separate 24 MiB/64-entry cap; incomplete
  views are not retained as complete snapshots. Buffer geometry is clipped and sub-12 m line slivers dropped; tile
  road fragments are not stitched. Roads preserve bends and insert
  waypoints at most 150 m apart, splitting paths at 80 vertices. A cancellable
  preparation pass paints decoded tiles independently. Explicit enable starts
  acquisition immediately; camera gestures retain the 320 ms settle debounce,
  but moveEnd starts the final view immediately. Detail acquisition runs alongside
  the major preview, using the same bounded tile cache. Once dots exist they stay
  alive until the detail snapshot replaces them, avoiding repeated preview picks.
  Status/flow and roads start
  concurrently; neither TileJSON repeat reads nor flow impose a paint barrier.
  Only dot-budget-admitted roads crossing the canvas (100 px margin), within
  the bounded reticle range, receive surface work. Near and upper-screen roads
  share the height-station budget, with fewer dots on distant roads.
  Roads split into deterministic chunks no longer than 600 m, preserving every
  bend while keeping dot budgets on nearby street sections. Height stations
  are at most 150 m apart along the road, with heights
  interpolated over the preserved intervening bends. On photoreal maps, surface
  preparation first reuses rendered depth. Up to four height/projection iterations
  must converge within 2 m of the road coordinate; foreground hits, invalid heights,
  off-canvas points and translucent-depth picking fall back to the mesh
  sampler. Depth and settled-height certification require a completed render of
  the current camera and surface. This avoids redrawing a pick frustum for every visible station. Preparation yields after a 12 ms slice (an individual synchronous Cesium pick
  cannot be preempted). Validated coordinate heights use a per-scene 40,000-point
  LRU across loads. The LRU belongs to the surface it sampled (the terrain
  provider, or the set of visible 3D tilesets), so a map-provider switch
  drops it. Each height records its detail band (log2 of the camera-to-point
  distance in 100 m steps); a point seen from a closer band is re-sampled
  against the finer mesh, and a failed finer sample keeps the coarser one.
  Revisits at the same or a coarser band sample nothing. Provisional shared-floor estimates remain hidden until a
  local rendered-mesh/terrain sample resolves; a globally loading tileset does
  not block streets whose mesh is already present. Non-finite/out-of-band
  (+/-9000 m) samples defer their road and show a local-surface status, never
  an OpenFreeMap failure. Samples floor on cached ground/visible terrain.
  Samples acquired during refinement are revalidated when the visible mesh settles.
  Shared floor cells are read only; raw mesh samples never enter their cache.
  Roads retain their dot populations by source, geometry and travel direction.
  Partial tiles add roads without clearing the point collection; full source
  snapshots replace the accumulated graph in every road mode; completed
  snapshots retire only roads that disappeared. Density changes apply at most
  768 additions/removals per animation frame, with 180 ms growth/fades. The
  total cap stays 6,000 at street level and scales by (1,000 / altitude)^2
  above 1 km (about 667 at 3 km, minimum 400). Surface admission shares that
  budget, plus a deterministic 1,000-unique-height-station ceiling, nearest roads
  first (`surfaceBudgetOmitted` reports roads outside that ceiling). Below 4.5 km the wide pass prepares a 32-road preview before the
  complete detail pass; previews never wait/retry missing mesh or retire existing
  roads. Full coarse coverage remains available above that band.
  Flow matching is memoized for admitted roads within each camera load. Surviving
  dots keep their identity, road, direction and progress. Flow updates change
  color, speed and closures in place. Dots use normal depth testing, including
  jammed traffic, so buildings occlude roads behind them. Surface preparation is reused within a
  camera load. A local height estimate selects the provisional viewport in
  elevated cities; measured preview heights and rendered center depth refresh
  it before detail selection. It never admits unmeasured dots. Spacing uses
  height above that local surface, retaining street density at high elevations; later heights ease into separate retained waypoint arrays,
  bounded to 12 projected pixels per waypoint per frame near the canvas with reused
  scratch objects. Visible waypoints keep that limit even when a trial step leaves
  the canvas; unsafe near-plane steps shrink before publication. Off-screen corrections use bounded world-space easing and do not
  hold loading open. Road acquisition and body reads have cancellable deadlines. Queued tile paints
  and terrain callbacks share pass cancellation; expired passes cannot publish,
  while completed coarse roads remain available. The traffic status chip polls
  busy work every 100 ms and completes without a split-flap delay; idle and global
  status reads keep their 500 ms cadence. Refinement is one bounded pass, never a
  publish loop. That pass replaces early cached mesh heights even in the same
  distance band: tilesets can briefly report loaded before finer destination
  tiles begin streaming. Ordinary revisits still reuse validated cached heights.
  At a road endpoint the departing dot fades before a new simulated vehicle
  identity enters at the other end, preserving one-way travel. Detection uses
  those stable identities rather than collection slots. `visitMotionDots`
  exposes identity, road identity, primitive and source classification for the motion gate.
  `scripts/qa-traffic-motion.mjs` records timestamped CDP frames and checks
  cold/warm still-camera holds in all three road modes; `--baseline` also
  measures rebuild churn using primitive object identities.
  `--journey` adds the South Congress/downtown/Camp Mabry route, layer toggles,
  Capitol, greenbelt, commercial parking and corridor holds, with a 1.5-second
  steady-state limit including loading and population changes. It checks every
  shown dot against the allowed source classes and records phase timings.
  Positions and segment distances are precomputed, with no new animation-loop
  allocation. Visible-globe roads use cached terrain without offscreen mesh picks. The road-source label names the geometry being drawn, with partial/unavailable states shown plainly.
- Vector tile sources accept tiles only from an allowed origin, which defaults
  to the configured `tileJsonUrl` origin; an explicit `allowedOrigin` overrides
  it. Repointing only `tileJsonUrl` loads tiles from that host or fails with an
  origin error rather than silently falling back to OpenFreeMap.
- TileJSON caches successful metadata. Transient failures retry after a
  five-second cooldown; invalid metadata/origins stay unavailable until the
  source is cleared. Clear resets metadata and cancels pending requests.
  Every failed read cancels its body and aborts its owned request, including
  declared and streaming byte-cap failures.
- Development captures opened with `?trafficDebug=1` mint an interaction anchor
  from the exact camera-port `changed` event that arms each debounced load,
  then emit scheduling-correlated User Timing entries for production
  `response.json`, road
  parse, dot construction, heat-line rebuild, and next-post-render
  boundaries. Every trace is paired with the exact camera-change that scheduled
  its load; mismatches are counted drops. Cesium's `moveEnd` remains a diagnostic
  mark only: it arrives about 500 ms after stillness, typically after fetch has
  begun, and fetch never waits for it. Production builds remove the flag, hooks,
  counters, and timing labels.
- Voice debug log: `tail -f .gev-logs/realtime-conversations.jsonl` (gitignored).

## Tooling Snapshot

- `tools/cesium-render.mjs`: headless Cesium render capture via Puppeteer.
- `tools/streetview-panorama.mjs`: Street View tile panorama stitcher.
- `tools/streetview-headings.mjs`: heading sweep capture; supports neighbor traversal.
- `tools/pano-pinhole.mjs`: equirectangular-to-pinhole reprojection.
- `tools/sat-ortho.mjs`: Map Tiles ortho stitch and centered crop with georef corners.
- `scripts/qa-l9-matrix.mjs`: the L9 release-candidate QA matrix in one command
  (`node scripts/qa-l9-matrix.mjs --url http://localhost:4173`). Orchestrates
  the `qa-*.mjs` fleet plus `track-regression` as subprocesses and adds
  repo/feed/in-browser probes; a check whose key the target lacks is SKIPPED
  with an OWNER-RUN tag rather than failed. Run with `--list` to print the
  manual checks it cannot automate.

CLI tools and development launchers accept `GEV_PROJECT_ROOT` to select the
project environment, dependencies and output directory. Their default is this
checkout; bundled tool resources and source checks stay relative to the script
installation. The setup doctor also accepts an explicit `rootDir`.

## Dependency security baseline

The lockfile uses DOMPurify 3.4.17, protobufjs 8.8.0, PostCSS 8.5.28,
source-map-js 1.2.2 and nanoid 3.3.19. Cesium is on 1.138.0. Browser QA
uses Puppeteer 25.10.0; image-processing tools use Sharp 0.35.5. QA scripts await Puppeteer's asynchronous
executable-path lookup before testing or passing the path to Chrome. Supported Node versions are
Node 24 (24.14.0 or later) and 26.x; the Docker image and CI pin 24.22.2,
the current 24 LTS patch, which carries the Node.js security fixes first
released in 24.22.1 (including CVE-2026-111497). Use
`npm ci` to reproduce the checked-in dependency tree.

### Traffic city navigation

Traffic checks the final camera view on arrival. Retryable road failures get
at most three parked retries with 1.5–30 second backoff; permanent capability
misses stop both the retry timer and enable-time kick. New views can try again.
Leaving the traffic altitude range or disabling cancels outstanding work.
Superseded road/flow responses cannot publish or refill cleared caches.

## Radio components

The radio entry composes one layer from directory ingestion, station queries,
selection, globe rendering and playback modules. Its source supplies directory
metadata and click reporting; scene, ground and overlay services are provided
explicitly. Each constructed layer owns its catalog, audio and lifecycle state.
Audio connects directly to the broadcaster after an explicit
play action; the source does not relay or record streams.

### Radio priority-country coverage

Optional `RADIO_PRIORITY_COUNTRIES` is a server-owned comma-separated list of
up to eight ISO alpha-2 codes (for example `IN,PL`). Restart after changing it.
The `UK` alias is canonicalized to `GB` before deduplication and querying.
It needs no API key and adds no POWER UP entry. With an empty list the
directory is the global/tag-based one. Invalid configuration fails at startup.

Each country adds one Radio Browser search capped at 200 rows, with the
directory's HTTPS/geolocation/codec validation and an additional matching-country check.
Up to 40 unique accepted stations per country are seeded before the specialist
tag queries and global popularity fill, within the 750-station cap.
No country gets exhaustive coverage. A valid, in-limit country response with
zero eligible stations succeeds with zero selected stations.
The response's `coverage.priorityCountries` reports accepted query status and
selected counts when configured. The broad/specialist health policy
applies separately. Country outcomes are advisory: failed, malformed or
oversized country queries report unsuccessful coverage but cannot degrade or
block admission of an otherwise healthy global catalog. Queries share the
three-worker pool, single-flight refresh and 45-minute cache.
Structurally malformed rows are skipped and counted in the upstream
`rejectedStationCount` diagnostic; mixed country responses retain their valid
rows, while an entirely malformed nonempty country response reports unsuccessful
coverage. The diagnostic does not block catalog admission.

For every installation, including those with no priority countries configured,
at most three mirrors are tried per request; fallback mirrors beyond the first
three candidates are not attempted. Failed or partial catalog refreshes retry
after one minute, so a cold-start failure can continue returning 503 for that
minute even if upstream recovers sooner. Healthy catalogs keep the 45-minute
cache. The seven-day last-good expiry and known-station-only click reporting
apply as well.

Validation: `node --test src/data/radioProxy.test.mjs` covers configuration,
country quotas under global popularity pressure, duplicate records, concurrency,
cache reuse, country mismatch/oversize/empty/ineligible responses, failure isolation on cold
and warm refreshes beyond seven days, and retry/backoff recovery both with and
without configured countries. `node scripts/qa-radio.mjs --url http://localhost:4173` covers the
750-station browser presentation and playback contract.

## Local RTL-SDR FM reception

The Radio panel's Local RTL-SDR card opens a supported USB receiver through
WebUSB in desktop Chrome/Edge on localhost or HTTPS, only after CONNECT.
FM demodulation runs in a worker and audio uses an audio worklet. Local FM
and Internet radio share listening ownership: starting either stops the other.
There is no aircraft decoder, local receiver feed API or tracking layer.

- **FM seek.** Seeking wraps across 87.5–108 MHz, covers both band edges and
  skips the starting station. Spectra carry a decoder epoch, so a retune or mode
  change rejects earlier output. A failed scan retune stops seeking. Seeking
  does not guarantee that a final station retune succeeds.
- **Streaming and playback.** Four ordered USB reads keep input available while
  the page handles other work; control changes drain those reads before touching
  the receiver. The worker must finish loading before reads start. Decoder work
  is limited to eight unacknowledged blocks / 512 KiB, with a one-second oldest
  block watchdog. Overload stops the receiver with an explicit error. Stop
  terminates the worker immediately and disables the audio session; stale decoder
  output and audio from retired sessions are refused. FM audio starts after an
  80 ms prebuffer and retains at most 256 ms, dropping the oldest frames on
  overflow. FM signal display updates are coalesced to at most four per second;
  spectra are computed only while seeking.
- **Tuning and gain.** Broadcast FM covers 87.5–108 MHz with tune, seek and
  volume controls. Tuner gain is AUTO or a supported manual R820T step from
  0.0 to 49.6 dB, default AUTO, remembered in `gev:sdr:gain:v1`.
  Changes apply without reconnecting.
- **Devices.** An authorized receiver can reopen without the WebUSB picker;
  CHANGE DEVICE opens it explicitly. Device preferences remain browser-local
  in `gev:sdr:device:v1`. Radio samples and audio stay local.
- **Errors and ownership.** Receiver errors are visible in the Radio card.
  Disconnect, Stop and replacement revoke workers, USB reads and audio;
  output from an obsolete session cannot acquire the replacement's device.

## Bundled geography and submarine cable components

Submarine cables use separate source, geometry, rendering, interaction and
lifecycle modules. The layer factory accepts cable and landing-point GeoJSON
collections from a source with `fetch(signal)` and a display label. The default
source loads the bundled TeleGeography files. Disabling removes all
three Cesium data sources; enabling rebuilds from the accepted parsed cache,
and destroying clears it. Load ownership prevents cancelled work from adding
entities after teardown.

Every Cesium entity from multipart cable or landing-point geometry stays tied
to its source feature, including generated IDs and IDs that collide with
Cesium's multipart suffixes. Each segment gets its own feature's styling, click
destination and horizon-culling reference, and each source feature has one
reference stem. The source collections are not modified.

Natural Earth regions and neighborhood polygon lookup are package exports,
with lazy loaders, retry behavior, bundled datasets and attribution. The cable
dataset is CC BY-NC-SA 3.0 and is not covered by
the project's MIT license; see `DATA_SOURCES.md`.

Country outlines use the lazy Natural Earth admin-0 pack. UK constituent
countries use their own map-unit geometry; parent-country qualifiers stay separate
from target aliases. The pack includes substantial
islands. Names and aliases resolve offline; ambiguous Georgia follows the
camera or an explicit country qualifier. Geocoded country boundaries require
both a matching name and containment of the geocoded point.

## Map source factories and coordination

Map selection is composed from separate imagery, terrain and 3D factories.
The default registry holds Google 3D, Esri Satellite and MapTiler Streets,
with their setup guidance and preset/share IDs. Esri errors are
reported without an OSM fallback; failed switches retain the prior source or use
the configured Google 3D recovery. Credits follow the source actually displayed.
Terrain stays lazy while the
photoreal globe is hidden.

Map-stack subscribers hear each settled activation once. A subscriber removed
during a delivery, or every subscriber once the controller is destroyed, gets
no further callback from it, and a destroyed controller accepts no new ones.
Repeated map-stack requests keep the live imagery layer when its provider is the
same, so scene handoffs keep loaded tiles.

Map credentials are passed to each source constructor rather than changing SDK-wide Google or ion defaults.

Bing Aerial, Bing Labels and the OSM basemap are retired. Their chips, search/voice commands,
source factories and renderer world-imagery path are removed. Cesium ion remains
available for Google 3D fallback and world terrain. Legacy share-link enum slots
are reserved without renumbering retained maps; retired selections follow the
existing unknown-map handling and never construct Bing or OSM imagery.
OpenFreeMap labels, road overlays, OSM-based data layers and required attribution
remain independent of the retired OSM raster basemap.

The catalog, the default registry and the controller are Cesium-free: they
reach the map sources, and the scene operations a switch makes (imagery
layers, terrain, the globe's visibility, the photoreal base), through the
scene's map engine (`mapEngineFor` in `src/maps/engine.js`). Every renderer,
Cesium included, switches through its globe port (`src/maps/globeEngine.js`),
unless its plugin hands the application a map engine of its own
(`src/render/applicationHooks.js`):

- Esri World Imagery as `xyz` imagery to its deepest level (23); Esri's "Map
  data not yet available" picture is answered as a missing tile, so the
  parent's imagery stays, and repeated refused tiles produce an explicit error.
- Photoreal as the port's photoreal base, through the Google key, else
  Google's session tokens, else the ion copy
  (`src/render/cesium/google3d.js`). Turned off, Cesium's globe port keeps the
  tileset hidden, and the same spec shows it again without loading it anew.
  `window.__godsEyeView.tileset` is that Cesium tileset, shown or hidden.
- World terrain through ion, or without an ion token Re:Earth's keyless
  terrain as `quantizedMesh` terrain at its URL (`src/maps/keylessTerrain.js`);
  while the keyless terrain does not answer, the ellipsoid stands in and the
  map stack tries it again behind it. A renderer without the `terrain`
  capability keeps the ellipsoid. A `quantizedMesh` terrain source can supply
  its tiles through `fetchTile`, like `xyz` imagery: Cesium still reads
  `layer.json` at the source's URL, schedules, cancels and decodes the tiles,
  and only each tile's bytes come from `fetchTile`; a `missing` tile draws its
  parent's terrain, a `defer`red one is asked for again shortly
  (`src/render/cesium/terrainTiles.js`).

A viewer with no renderer bound gets the Cesium engine
(`src/render/cesium/mapEngine.js`), with the other unbound ports, from the
package's `./render/cesium/unbound` export.

The controller accepts other source registries without adding provider branches.
Each instance caches source construction, ignores superseded scene changes and
releases imagery layers/listeners on replacement. Destroy invalidates pending
work and releases owned resources, including late factory results. Supplied 3D
tilesets stay owned by the caller; tilesets created through the controller's
factory are added to its viewer and removed on destruction.

## Military installation footprints and names

Military viewport membership checks every merged footprint. Military fragments
stitch by source identity. Different source identities (different mapped
parcels) merge only when their footprints touch or contain one another, never
across a seam tolerance gap; identity aliases are zoom-scoped so coarse
associations cannot join separated detailed parcels.

Installation camera-load keys belong to their scheduled view; an older aborted
request cannot clear a newer view’s pending key.

Name acquisition has a ten-second deadline and retry cooldown. Close views publish
polygons immediately and enrich only the current view when names arrive.
Military names load lazily from the separately licensed Overture/OSM pack when
installation context needs them. Typed OSM ids join polygon fragments before
merging; canonical group identity survives partial views independently of the
largest named member supplying the title. Enrichment reconciles canonical ids
to the named parent across zooms, migrating selection, context and marker ownership
through explicit aliases. Geometry-union evidence stays zoom-scoped. Parent names and other member names
remain available across same-zoom pans. Wide views use a viewport-culled, area-ranked grid of at most 512
point primitives and 24 decluttered titles. Wide-point and polygon titles share
one world-overlay source using the same ambient-card entries, paint lane and persistent
label arbitration as datacenters and dams, with a 24-title source ceiling.
Camera changes reproject existing markers and titles without source loads or
per-frame allocation. Selection promotes the record’s own entry to a selected card;
clicking empty ground restores its ambient title without a second readout. Selected
footprints receive a 22% outline-colored classification fill on Google 3D tiles or
the active terrain, removed on deselect/disable and rebound on map-source changes. Labels follow the host’s Clean-UI behavior; disable/destroy
clears the source and removes marker listeners. Named point ids carry into polygon
views; wide named points remain until their close polygons publish. Unnamed
polygons remain “Military area”.

## OpenStreetMap attribution

OSM-derived layers share one OpenStreetMap data attribution entry. Displayed
OSM data keeps a short inline OpenStreetMap credit, plus OpenMapTiles while
OpenFreeMap tiles are used; its display follows the map-credit rules. Routing, Warendorf cameras,
datacenters, dams and the Nepal locator keep that shared credit while displayed.

## Air quality

Weather → Air quality draws every observation provider together, de-duplicated,
as one station set. The bundled provider is OpenAQ, worldwide; it republishes
national networks (India's CPCB and South Africa's SAAQIS among them), which
are not read separately. The US AQI that GEV computes from concentrations is the one
index: there is no Canada AQHI (ECCC) provider, and Canadian
stations come through OpenAQ like every other country's. A network that
needs its key or is switched off is guidance, not a failure: the layer turns on
with its key lines (OpenAQ's, the worldwide network's, first), its Layers row
says KEY REQUIRED and names the keys it lacks (the layer's key-required stat)
instead of reading UNAVAILABLE, a network this server leaves off is not named as
a source, and an update fails only when every network asked failed and no other
view is on offer. Without the OpenAQ key (the stand-alone default) an install
shows no stations, and the card names the key to add.
A host's own provider returns pollutant
concentrations, one row per station and pollutant. Include `id`, `stationId`,
`provider`, `name`, `lat`, `lon`, `observedMs`, `parameter`, `units`,
`value`, `averagingMinutes` and `kind: 'observation'`. Rows in the index
shape (`scale`, `value` and `band`, without `parameter`) draw no
stations. A host using the reference source needs the `/api/air-quality` routes
or its own providers, or should withhold the layer.
There is no provider picker: the card offers views only, the US AQI (the
default) or one pollutant (PM2.5, PM10, NO2, O3, SO2, CO). Observations retain
original units and channel timestamps; each view rates them on its own scale
(below), and no network's own index is requested or shown. A view with no reporting station in sight is displayed as a coverage gap.
Stations that would overlap on screen draw as one cluster dot at far zoom,
coloured by the mean of its rated members. A click flies to where its stations
come apart or selects its highest station when the flight would zoom out or the
stations never separate. The tiles read
the selected station, else the model at the view centre, else the nearest
station in view, preferring rated stations.
The card shows each provider's status and says when data
is cached, when a key was rejected, and while OpenAQ is still discovering a
view, how many of its stations it has checked. A US AQI above 500 reads "500+"
(the computed value stays in the data), and a station adds at most 500 to its
cluster's mean. Readings older than six hours are not drawn, judged at draw
time, even when no fetch has succeeded since; in the AQI view such a value
leaves the index ("too old"), and the remembered AQI-view values another view's
tiles read obey the same age. A station's originating network and its licence
are named in its row's tooltip and in a line under the selected station's name.
Share links carry only the view; whether stations are shown and the selected
station are session state.
The deterministic real-app gates are `scripts/qa-air-quality.mjs` and
`scripts/qa-openaq.mjs`, each against a dev server; `qa-air-quality.mjs`
answers `/api/air-quality/openaq` (no key) itself, so its keyless checks hold
whatever key the server has.

Air quality (`./layers/air-quality`) draws stations and clusters as one renderer
point set. It reads bounds and movement through the camera port and focus and
horizon visibility through the query port. A caller supplying an unbound Cesium
viewer first loads `./render/cesium/unbound`.

Air quality accepts injected provider definitions through its source
composition. The standalone default is worldwide OpenAQ (with its key).
OpenAQ uses the Provider Settings registry
(`OPENAQ_API_KEY`, server-only) and a fixed local proxy, with bounded
progressive acquisition across all available countries/areas, explicit
incomplete coverage and source attribution.
Camera movement triggers debounced viewport discovery, starting near the
map focus and continuing through the visible bounds (including dateline crossings).
Loading and partial discovery are distinct from completed searches with no recent
observations. Live coverage requires the operator's key.
OpenAQ navigation reuses stable catalog regions and recent station observations.
Each pass fetches at most one new catalog page and checks four nearby stations (hours or `/latest`);
nearby enrichment waits eight seconds and yields capacity to new regions.
A pass that brings no reading within 5° of the view centre doubles the wait
before that view's next pass (8 s up to 2 minutes; `PASS_MS`, `MAX_PASS_MS`),
and one view spends at most a quarter of the hourly budget (`VIEW_SHARE`,
catalog pages included), so a view left open cannot drain it.
Cancelling the last view consumer aborts upstream work. Cached observations survive
view eviction and provider cooldowns. Provider remaining/reset and Retry-After
headers govern automatic recovery; the card says when a network's request
budget is reached. The viewport answer carries counts (checked, eligible,
partial), not the station catalogue, and the browser's few-second discovery
loop waits while the tab is hidden. A key OpenAQ refuses (a 401, or a 403
whose answer names the key or account) is not sent upstream again until it
changes or ten minutes pass; any other 403 fails only that request.
An unresolved camera never launches a global scan. All views share conservative
45/minute and 1,800/hour process limits; a shared key's other clients still count.

The route's `at` (ms) asks a past hour (floored to the hour; within the
current hour it is now, and a time after now is refused). Every pollutant is
read from OpenAQ's hourly means up to that hour (`sensors/{id}/hours` with
`datetime_to` at it): the US AQI view folds PM2.5, PM10, O3 and CO hours with
`aqiStations` as at now, with NO2 and SO2 from their newest hour within six
hours; a pollutant view shows that hour's means. Readings are aged against the
hour, and stations that began reporting after it are skipped. An hour within
three days of now is checked again hourly, as networks file hours late; an
older hour's stations and means are read once. Each hour asked is a view with
its own `VIEW_SHARE` under the same process limits.

OpenAQ's selected pollutant uses explicit sensor hourly averages, with period,
coverage and quality checks. Supported PM2.5, PM10, NO2, O3 and SO2 measurements
receive a clearly labelled GEV comparison against the European Air Quality Index's
(EEA) hourly pollutant bands: Good, Fair, Moderate, Poor, Very poor or Extremely
poor. CO is not in the EEA index: its bands are WHO-based (4, 7, 10, 35 and
100 mg/m³) and its assessment says so. This is a per-pollutant
comparison, not an overall station AQI or a local official index. Unknown periods,
incomplete or flagged hours, unsupported units and unclassified pollutants remain
neutral and explain why. CO2 concentration is never described as emissions.
The Weather card is the slim tile card: an Index group of one tile (the US
AQI) across its row and a Pollutants group of six tiles coloured by band, a
Stations switch, a ramp legend of
the view's scale, a one-line HIGHEST IN VIEW list (rank, band colour, value,
name; the station's method, observation age and provenance are its
tooltip) and, for a selected station, a header with its name,
who measures it and how old the reading is. It has no headline, status badge or
activity guidance; the per-reading `general` and `sensitive` guidance texts
exist only on the assessment in analyst records. Caches are pollutant-scoped. The list
and counts exclude stations beyond the globe's
horizon.
Each view has one scale for colour, ranking and legend. The default US AQI view
computes an index per station (`src/layers/airQuality/usAqi.js`): every
observation provider is asked with `mode: 'aqi'` (OpenAQ from each sensor's
hourly means for PM2.5, PM10, O3 and CO, asked at most once an hour, and each
location's `/latest` for NO2 and SO2, within the same budget, cache and
cancellation; a network with a national snapshot from that snapshot), each
pollutant is put on its table's averaging period (`nowcast.js`: the PM NowCast,
EPA's ozone NowCast, CO's 8-hour mean, NO2 and SO2 1-hour values; too few hours
give no sub-index), a station's plausible values get a sub-index each on
the EPA breakpoints (Technical Assistance Document, Table 6, PM2.5 as revised in
2024; ozone's current hourly mean also on the 1-hour rows from 0.125 ppm, the
higher kept) and the highest one sets its index, category, colour and time.
Pollutant tiles in the AQI view show each pollutant's newest hourly mean on
its EEA band. A low-cost sensor (`monitor: false`) gets no US AQI (OpenAQ asks
nothing of one in that view); pollutant views keep it, its row and header
marked as a sensor. Values more than three hours older than the
station's newest value kept are left out, as are implausible ones (above a
pollutant's ceiling, or PM2.5 more than 1.5 × PM10 + 10 µg/m³: smoke, where PM2.5
nearly equals PM10, still counts); details name each value left out and why.
The pollutant views leave a value above the same ceilings unrated (CO's at
200 mg/m³, so its top band, above 100, stays reachable). Gas
mixing ratios convert at 25 °C (`units.js`) for both the US AQI and the EEA
comparison. A pollutant view rates every network's concentration on the
EEA hourly bands, so every station is coloured, ranked and listed on one
scale.
Scale-specific translations: EEA hourly quality and US AQI categories are
translated independently across legends, tiles, list rows and map labels.
Source category values are English data; Russian quality and US AQI wording
keep their own grammatical forms.

### Merging providers

Of two readings of one site within 150 m from different providers
(`merge.js`), a reference monitor wins over a low-cost sensor, then a rated
reading, a network's own (direct) reading over an aggregator's copy and the
newer one take priority; "rated" is `isRatedReading` in `merge.js`. In the
AQI view, where each reading is a whole station, the kept station takes in
each pollutant's freshest value from the site's monitors
(`mergeStationValues`, its source named in `valueSources` and in the
station's details) and its index is computed from them, so no network's
pollutants are lost to another's.

### Air-quality model field

A host may give the Air quality layer a model field: a forecast of the six
pollutants and the US AQI on regular grids, one global and an optional finer
Europe inset (`fieldSource`, `sources['air-quality-field']`; the contract is in
`src/layers/airQuality/field.js`: `getManifest({ atMs? })` and `getStep(step)`,
16-bit grids with a per-id scale and 65535 for no data). The stand-alone app has
none unless one is configured (below), and then shows stations only.

With a field, every view (the US AQI or a pollutant)
draws that view's field under the stations, in the same bands as the stations:
each band's colour at its middle, opacity `min(0.82, 0.05 + 0.26 · p)` for scale
position `p`. It is one `single-image` imagery layer per image on the globe (the
weather imagery host) and a raised raster shell over photorealistic 3D tiles
(`src/layers/airQuality/fieldDrawing.js`), in its own slot just under wind's
(`WEATHER_IMAGERY_Z`, `WEATHER_SHELL_HEIGHTS`; above Active Fires' heat); a new
step replaces the images without a gap or a moment of both (on the globe the new images load
clear and take the old ones' place in one frame). Its strength follows the
camera: 0.85 of the painted opacity from 600 km up, fading on a log scale to
nothing at 60 km (`FIELD_FADE`); below that the map shows stations only and
the card still reads the model. The Europe inset blends into the global field over `blendDeg`
(default 3°) inside its edge with a smoothstep weight. Where the inset is drawn
both images carry that blended value, the value the tiles read, so the map's
colour is the tiles' value everywhere; over the blend band they cross-fade
(the inset at its share `w` of its opacity, the global image under it at
`(1 − w) / (1 − s · w · a)` with `s` the full strength 0.85), so neither has an
edge to show. At full strength (600 km up) the pair is exactly as opaque as one
image; the images are painted once a step, so while the field fades below
600 km the band is up to 14 % (at 0.44 strength) more opaque than one image. The map shows
only the step and view the card names: while a step loads, the field drawn
stays only if it is of the same run and view, and a step that failed is not
drawn. The forecast is on the timeline: the layer registers the run's first
step to its last with the world clock, follows the clock while the field is on
and draws the step nearest its time; playing, the clock waits for the next
step for at most 20 s. A time outside the run held asks the host for the run
covering it (`atMs`), once per three hours of time (a failed ask again after a
minute); at now a run that no longer covers now is let go. Stations follow
the timeline when the clock follows the layer: an earlier hour than the
current one asks each provider for that hour (`atMs`, the hour's start) and
shows its stations once the provider answered for it, aged against that hour;
ahead of now no station is drawn (their labels, list and count too), and
nothing is asked. The card's time line names the model by the manifest's `sourceShort`, else
`source`: "updated {age}" at now, "forecast for {time}" ahead of it, the time
behind it.
Outside the run, with no run covering the time on its way, one muted line says
"{source}: no forecast for this time". "Model field unavailable" shows only
once a manifest has been read: before that a failure may only mean nobody
configured a field, so the card says nothing.
Switched off, the layer keeps no grids or images. A manifest's `credit`, when
it has one, joins the data credits for the session once a run is read. New wording
from the same source replaces it. CAMS specifies the wording the host supplies.

Development and self-hosting option: `AIR_QUALITY_FIELD_DIR` names a local
folder of baked grids. It holds `manifest.json` and `<region>/<step>/<id>.u16`,
with three digits of forecast hours in the step (for example,
`global/024/pm25.u16`). Each grid stores little-endian uint16 values in rows
from north to south, as its manifest region describes. Bake each run into a
new folder and swap it in. These are the files that
the local server serves under `/api/air-quality/field/manifest` and
`/api/air-quality/field/grid/<global|europe>/<step>/<id>.u16`
(`server/providers/airQualityField.js`); standalone sources read it through
`src/layers/airQuality/fieldSource.js`. Unset (the default), the manifest route
answers `{ unavailable: true, code: 'not_configured' }` and the layer asks once
and shows stations only; before a manifest was ever read, a page (a static host
answering every path with its page), a server error or no answer counts the
same. Only files already in the folder are served; nothing
is downloaded. The browser gate `scripts/qa-air-quality.mjs` serves a small cut
of such grids (`src/layers/airQuality/fixtures/field/`, CAMS, CC BY 4.0) to
check that the field draws, the timeline spans its forecast and a later step
changes the tiles.

## Shared native dropdowns and numeric fields

Radio filter, tuner gain and FM frequency controls use the shared
`gev-field` base with feature-specific skins. Draw colours remain swatches.
Options, values, native keyboard/typeahead, disabled attributes and browser
validity stay native; frequency bounds and tuner commit timing stay with Radio.
Provider settings and scene-authoring dialogs retain their own field surfaces.

Native selects declare a dark colour scheme and explicit option colours so
their browser-painted menus match the panel. The scheme is local to controls,
not the document root, preserving custom scrollbar and text-input skins.

## Docker health reporting

The Docker image probes its local HTTP root with Node every 30 seconds, using
the launcher's parsed `PORT` (default 4173). A successful HTTP response marks
the container healthy. Checks time out after 10 seconds, with a 30-second
startup grace period and three consecutive failures before reporting unhealthy.
This reports app HTTP availability, not individual provider health, and does not
configure automatic restarts.

Docker Compose mounts the checkout with the shared SELinux `:z` label so
containers can read it on enforcing SELinux hosts. Compose keeps a separate
image-owned `node_modules` volume and publishes ports on loopback only.

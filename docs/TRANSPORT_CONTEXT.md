# Transport context sources

Place searches still use **Google Places only**. Specialist datasets enrich a
Google-identified airport, railway station or bus terminal; they are not search
fallbacks. Transport search results automatically start background enrichment
through `get_transport_details`, including paid Google Place Details lookups.
Other place categories do not trigger transport enrichment.

Airport Context now prioritizes **dated flight activity**, rather than runway
dimensions: operating airlines, destinations, scheduled arrivals/departures and
domestic/international scheduled services. Expand the airline/destination lists
to see all returned entries. Summaries preload in parallel; clicking still only
displays cached data.

## Licensed travel inventory

| Provider | Purpose | Requirements and limits |
| --- | --- | --- |
| [Cirium Schedules](https://developer.flightstats.com/api-docs/scheduledFlights/v1) | Airport operating airlines, destinations and dated daily schedules | Licensed account and explicit daily-snapshot opt-in. Identity uses a Google-matched OurAirports IATA code plus Cirium coordinates. Counts exclude marketing codeshares and are **scheduled**, not actual completed flights. Cargo/charter coverage depends on subscription. |
| [Duffel](https://duffel.com/docs/api/v2/offer-requests/create-offer-request) | Dated flight offers, airlines/flight numbers, baggage, conditions, fares and expiry | Server token and connected airline inventory. Live/test mode is returned explicitly. Offers are not tickets or total empty-seat counts; no booking or payment is implemented. |
| [Distribusion](https://docs.distribusion.com/dt/api/basic-integration/searching-for-trips) | Dated rail/bus legs, operators/vehicle numbers, boarding stations, fares and vacancy where supplied | Approved carrier inventory and coordinate-search support. Google verifies endpoints; actual boarding stations may differ within the 500 m search radius. Results can be buses or mixed trips. Coverage is not guaranteed worldwide; Indian reserved rail may require an additional authorized partner. |

Default enrichment sources are `google`, `ourairports`, `cirium` and `gtfs`.
Matched OSM/Wikidata remain available through an explicit `sources` selection.
Cirium defaults to today in the airport's time zone; an optional `date` selects
another local day. One failed hourly query fails the snapshot: a partial day is
never reported as a complete daily count. Default Context summaries omit flight
rows; use `include_flights=true` for up to 100 records. Counts and
carrier/destination lists cover the collected snapshot either way.

Fares are **not** automatically fetched for each pin: ask for travel dates and
passengers first. `search_flight_offers` needs verified IATA codes, departure date,
optional return date, and adults or child ages. `search_ground_journeys` needs
exact Google endpoint IDs, local departure date/time, currency and passenger ages.
The tools return inventory, not a complete multimodal itinerary engine.
Transfers, time zones, check-in/immigration/baggage time and expiry must be checked
before claiming that separate legs form a usable journey or protected connection.

### Server configuration

Add these **server-only** settings to the local `.env` and restart the server:

```dotenv
CIRIUM_APP_ID=
CIRIUM_APP_KEY=
CIRIUM_AIRPORT_SCHEDULES_ENABLED=false
DUFFEL_ACCESS_TOKEN=
DISTRIBUSION_API_KEY=
DISTRIBUSION_ENVIRONMENT=production
```

Do not use `VITE_` prefixes or put keys in browser settings, chat or source control.
Missing credentials and unavailable account coverage are reported explicitly;
installing the adapters does not activate a licensed subscription.

**Paid fan-out:** Cirium's documented Schedules API covers one hour per request.
Enabling daily snapshots requires **48 hourly queries per uncached airport/day**
(24 arrivals plus 24 departures), plus airport metadata. Successful snapshots
are cached in memory for one hour, with a maximum of 100 cached airport/days.
Each snapshot runs four hourly requests at a time. Concurrent snapshots are not
coalesced. Local limits are 300 requests/provider/minute and 600 aggregate, not
billing limits: configure provider-side spend/quota controls before opting in.
Large airport searches can hit the local limit and show explicit source failures.

Duffel token mode controls whether fares are real or test data.
`DISTRIBUSION_ENVIRONMENT=demo` uses the demo host and marks results as test data;
production is the default. Distribusion prices are raw fractional currency units
(JPY/KRW use full units); for example, EUR `100` means EUR `1.00`, not EUR `100`.
Inspect per-fare passenger/segment coverage, seat counts, conditions and expiry.
Missing vacancy or expiry remains unknown; revalidation is necessary before any
future booking capability.

## Public and self-service travel planning

Google remains the **only place-search provider**. The following additional
sources are routing, forecast, flight-status or warning services, not alternative
POI searches. They are callable independently of map layers through the agent:

| Providers | Capability / source IDs | Access and important limits |
| --- | --- | --- |
| [Google Routes](https://developers.google.com/maps/documentation/routes/transit-route) | `travel-transit-google.journeys` / `plan_transit_journey` | Self-service billing and Routes API enablement. UTC departure **or** arrival timestamps, within -7/+100 days. Actual train/bus/subway/walking legs; preferences are not guarantees. Optional fare is Google Money, not a ticket or reserved seat. |
| [Transitland](https://www.transit.land/documentation/routing-platform/transit-otp) | `travel-transit-transitland.journeys` | Self-service Explorer (noncommercial) or Pay As You Go (commercial). **US** static GTFS routing; realtime currently Bay Area only. Origin-local date/time; no fares. Transfers.txt and cross-timezone journeys have known limitations. |
| [Open-Meteo](https://open-meteo.com/en/docs) | `travel-forecast-open-meteo.forecast` | Up to 16 daily forecast days. Keyless hosted evaluation/noncommercial use; subscription key selects the commercial customer endpoint. |
| [Google Weather](https://developers.google.com/maps/documentation/weather/daily-forecast) | `travel-forecast-google-weather.forecast` | Up to 10 daily days; Weather API enablement/billing required. Requests all requested days in one page. Day/night rain quantities are combined only when both exist; maximum day/night probability is not a whole-day event probability. |
| [WeatherAPI](https://www.weatherapi.com/docs/) | `travel-forecast-weatherapi.forecast` | Self-service key; 3–14 daily days depending on plan. Requests beyond account entitlement fail explicitly. |
| [OpenWeather](https://openweathermap.org/api/forecast5) | `travel-forecast-openweather.forecast` | Self-service five-day **3-hourly** API. Interval temperatures are not full-day min/max. Probability is converted from 0–1 to percent; wind from m/s to km/h. |
| [Tomorrow.io](https://docs.tomorrow.io/reference/weather-forecast) | `travel-forecast-tomorrow-io.forecast` | Self-service key; five daily days. Daily intervals are UTC; rain accumulation is rain-only. |
| [Visual Crossing](https://www.visualcrossing.com/resources/documentation/weather-api/free-weather-api-no-key/) | `travel-forecast-visual-crossing.forecast` | Up to 15 daily days. Current anonymous commercial access uses **shared application/IP** fair-use limits, not a separate allowance per end user. Optional subscription key. Statistical climate rows are not accepted as forecasts. |
| [Weatherbit](https://www.weatherbit.io/api/weather-forecast-16-day) | `travel-forecast-weatherbit.forecast` | Self-service key/plan; up to 16 daily days. Wind is the daily average, not the daily maximum. |
| [AirLabs](https://airlabs.co/docs/flight) | `travel-status-airlabs.flight` / `get_flight_status` | Self-service key; closest current/scheduled/landed instance of an exact IATA flight number. Epoch fields are **seconds**. Not future-day inventory, daily airport totals or fares. |
| [Aviationstack](https://docs.apilayer.com/aviationstack/docs/api-documentation) | `travel-status-aviationstack.flight` | Self-service key/plan; current flight records preserve provider date/time-zone strings. HTTPS/field entitlement may depend on plan; never downgrades credential-bearing requests to HTTP. Up to 10 rows, with truncation reported. |
| [NWS](https://www.weather.gov/documentation/services-web-api) | `travel-alerts-nws.active` / `get_travel_alerts` | Public US active-alert API, including provider point-filtered alerts with null geometry. |
| [MeteoAlarm](https://feeds.meteoalarm.org/) | `travel-alerts-meteoalarm.active` | Public supported-country Atom/CAP feeds. Some warnings lack polygons; those remain **unresolved country alerts**, not verified destination matches. Preserve returned rights, original warning wording and authority attribution; additional redistribution conditions apply. |
| [NDMA SACHET](https://sachet.ndma.gov.in/) | `travel-alerts-sachet.active` | Public Indian feed currently returns HTML-rendered RSS as well as linked namespaced CAP. Official linked polygon XML is fetched and identity-checked when needed. |

This adds **14 source registrations and five MCP tools**:
`plan_transit_journey`, `get_destination_forecast`, `get_travel_alerts`,
`get_flight_status`, and `get_travel_provider_status`.
`list_data_sources` exposes exact per-source operation schemas.

Forecasts accept exact `lat`, `lon`, optional `days` and a tool-level `provider`;
defaults request up to seven days within that provider's horizon. Use Google or
`resolve_chat_location` to obtain coordinates. Separate provider calls can
cross-check a forecast without silently creating paid fan-out. Units, wind/rain
basis, dates, time zone, retrieval time and incomplete coverage are returned.
Do not extrapolate beyond the returned horizon.

Transit accepts `from` and `to` with an exact Google `place_id` **or** coordinates.
Google IDs are verified through existing Place Details before routing. Google
timestamps are UTC; Transitland clock values are origin-local. The tool returns
provider geometry and itineraries; it does not automatically draw transit routes.
Existing walking/driving/cycling `plan_route` behavior is unchanged.
Google may return more alternatives than its example documentation suggests;
up to ten are retained, with provider count and truncation reported.

Official alerts require coordinates and the destination's actual ISO `country`.
Automatic selection covers US, India and supported MeteoAlarm countries;
unsupported countries fail explicitly. At most **20 CAP documents** are inspected,
four at a time, plus admitted official polygons. CAP scope/status, expiry and
supersession are checked. Only `official_geometry` / `provider_point_filter`
are verified point matches. Additional same-language info blocks, unresolved
geography, fetch failures and document caps make coverage incomplete. Empty
results **never mean safe travel**, and current warnings are not forecasts for
future trip dates. Existing GDACS/EONET library datasets remain supplementary
events/models, not replacements for authoritative local warnings.

New planning requests use 20-second deadlines, a 4 MiB body cap, refused redirects,
sanitized errors, 60 requests/provider/minute and 240 aggregate/minute. Forecast
responses cache for ten minutes, statuses for one minute and alert documents for
five minutes (64 cached responses total). Retrieval timestamps retain the actual
fetch time. These controls are not provider-side billing limits.

### Local setup and activation status

Optional server credentials are documented in [`.env.example`](../.env.example)
and available through existing **Provider Settings** password fields. Nothing is
added to browser bundles. Existing provider row ordering is preserved.
`get_travel_provider_status` exposes presence and signup links, never values.
Presence is **not** proof of API enablement, plan entitlement or live availability.

Cirium/Duffel/Distribusion activation remains dependent on your locally configured
credentials and carrier/account access. Cirium's costly daily snapshots remain
explicitly disabled until `CIRIUM_AIRPORT_SCHEDULES_ENABLED=true`; the setup panel
does not enable them automatically.

Live checks succeeded for Open-Meteo, anonymous Visual Crossing, NWS, SACHET,
MeteoAlarm, Google Weather and Google transit (six real alternatives). Other keyed APIs have fixture coverage but are
**not live-certified** without credentials and enabled plans. For distributed
local installations, use a Visual Crossing self-service subscription key rather
than separate anonymous allowances per installation.

### Deliberately deferred

No new partner applications, purchases, accounts or subscriptions are created.
Booking Demand, Expedia Rapid, Trainline, Omio, Busbud, 12Go and IRCTC require
partner/licensing work. Navitia hosted documentation currently directs callers
to their PTA for a token; self-service access is not established. FlightAware's
current detailed documentation is login-gated, so it was not implemented from
guessed contracts. Hotellook is discontinued, Amadeus self-service is closed,
and Travelpayouts live-search access/automation rules do not fit unrestricted
agent/background use. No verified self-service **live hotel availability** supplier
was activated; Google hotel discovery/context remains available.

## Facility enrichment sources

| Source                                                                                                  | Context supplied                                                                                                                                                                          | Coverage and limits                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Google Place Details](https://developers.google.com/maps/documentation/places/web-service/data-fields) | Canonical identity, coordinates, contact/website, published hours, accessibility, rating                                                                                                  | Google coverage; requires the existing server Google key and Places API. The fixed field mask can trigger Enterprise billing, and uses the existing Google per-minute cost limiter.                                                                                                                                               |
| [OurAirports](https://ourairports.com/data/)                                                            | ICAO/IATA/local codes, airport category, elevation, scheduled-service flag; runway dimensions, surfaces, lighting, closure and displaced thresholds                                       | Global community dataset, including Asia, Europe, Australia and the Americas. Daily in-memory cache; not an official AIP or complete operational record. Data is [public domain](https://ourairports.com/help/data-dictionary.html).                                                                                              |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) via Overpass                                   | Identity-matched operator/network, identifiers, accessibility/amenity tags and approximate closed mapped site area                                                                        | Global where mapped; ODbL attribution applies. A failing Overpass request is reported explicitly. Nearby unrelated runway/platform features are not attached to the facility. Relations without a usable closed site ring do not receive an area estimate.                                                                        |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing)                                            | ICAO/IATA/UIC identifiers from the matched OSM facility's Wikidata link                                                                                                                   | Global, CC0. Requires a matching facility label and coordinate claim; no free-text entity search or guessed statistics.                                                                                                                                                                                                           |
| Registered operator static [GTFS](https://gtfs.org/documentation/schedule/reference/)                   | Matched station and platform IDs, accessibility codes, operators and published rail/bus routes                                                                                            | Existing enabled, admitted feeds only; operator terms are returned by feed discovery. Current static registry covers parts of North America, Europe, Australia, Japan and Malaysia, not every city or country. Bus context is available where those feeds also contain bus routes. Oversized/missing feeds are explicit failures. |
| [EUROCONTROL worldwide AIS directory](https://www.eurocontrol.int/articles/ais-online)                  | National AIS/AIM authority and AIP provider links                                                                                                                                         | Broad worldwide discovery, including Asia, Europe, Australia, North and South America. Directory membership does **not** guarantee public, machine-readable publications.                                                                                                                                                         |
| Approved official authority HTML/PDF publications                                                       | Short facility-matched evidence around runway dimensions, declared distances, pavement strength, designation, terminals and related fields; page/source links and related AIP/chart links | Public retrievable publications only. Text-layer PDFs are limited to 16 MiB and the first 50 pages; HTML to 3 MiB; evidence to 90 words. No OCR, browser automation, subscription access or authentication bypass. Chart layout and multilingual text can limit extraction: verify source scope and effective date.               |

The official reader also admits known FAA, NAV CANADA, EUROCONTROL, NATS,
Airservices Australia, AAI, DECEA, ANAC Argentina and DGAC Chile hosts. Other
national providers are discovered from the current directory. Each request and
redirect requires HTTPS, an admitted host and DNS-pinned public addresses.

## MCP usage

1. Use `search_places` or `places_nearby` to identify the facility.
2. Call `get_transport_details` with that exact Google `place_id`.
3. Inspect each source's `status`, `error`, coverage and truncation, then cite the
   relevant source. Optional `sources` selects enrichment providers; Google
   identity verification always runs.
4. For authoritative aviation evidence, discover publications, then call
   `read_transport_publication` with an admitted URL, facility name and preferably
   the ICAO code. Inspect `facility_matched`, returned passages and page scope.
   This is bounded evidence retrieval, not an exhaustive crawl.

Additional `read_data_source` operations:

| Source ID                | Operation   | Parameters                                                                    |
| ------------------------ | ----------- | ----------------------------------------------------------------------------- |
| `transport-details`      | `details`   | Required `place_id`; optional `kind`, `date`, `include_flights`, `sources`    |
| `transport-publications` | `directory` | Optional country-name substring `country`; normal `limit`/`offset` pagination |
| `transport-publications` | `document`  | Required `url`, `facility_name`; optional `facility_code`                     |
| `transport-gtfs`         | `feeds`     | None                                                                          |
| `travel-flights` | `offers` | Required IATA `origin`, `destination`, `departure_date`, `passengers`; optional `return_date`, `cabin_class` |
| `travel-ground` | `journeys` | Required `origin_place_id`, `destination_place_id`, `departure_date`, `departure_time`, `currency`, `passenger_ages` |

Use `list_data_sources` with a source ID for exact current parameter schemas.
The dedicated detail tool also updates an existing visible search pin's Context
without clearing pins, drawings or routes, or moving the camera. Details for an
older, no-longer-visible pin remain available to the agent but do not replace the
current map search.

Search groups returned in one chat turn share the map: a stations search followed
by an airports search retains both groups and frames their combined extent.
A new search turn replaces the previous turn's search pins.

As soon as transport search pins are presented, their details load in parallel
without delaying the chat response or requiring a click. Duplicate places reuse
pending requests and cached details. Clicking only opens the stored Context; it
never starts or retries a request. If clicked before retrieval finishes, Context
shows loading and refreshes when details arrive. Retrieval failures remain
explicit; a fresh search starts a new attempt.

This uses the local `/mcp` endpoint, whose existing sharing/loopback restrictions
and provider cost limits still apply. Background completion never opens a card,
changes selection, or moves the camera. Replacing a search or destroying the map
presentation cancels all pending requests for the removed pins.

## Interpretation

- Small/medium/large airport categories are **not physical land area**.
- Google viewports are not surveyed airport boundaries.
- OurAirports' scheduled-service flag is **not** proof of domestic or
  international service. Cirium classifies returned dated schedules using
  endpoint countries; this is not an airport designation or completed-flight total.
- An international designation or customs mention is not proof of current
  international scheduled flights.
- Runway surface length is not automatically usable landing distance.
- Jet acceptance depends on declared distances, pavement strength, aircraft
  performance, obstacles, procedures and operational restrictions. No inferred
  `supports_jets` boolean is returned.
- Mapped platform counts, nearby stops and static schedules are not authoritative
  platform totals, passenger capacity or live departures.
- Retrieval timestamps are not publication effective dates. Unknowns and partial
  failures must remain explicit; these sources are not for operational clearance.

Implementation: [tool definitions](../src/tools/queries/transport.js),
[enrichment](../server/mcp/transportDetails.js),
[licensed adapters](../server/mcp/travelProviders.js),
[operator feeds](../server/mcp/transportGtfs.js),
[official reader](../server/mcp/transportPublications.js),
[source schemas](../src/tools/sourceCatalog.js).

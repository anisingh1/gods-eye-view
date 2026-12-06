import { defineTool, ToolError } from '../catalog.js';
import { validateValue } from '../schema.js';
import { LIMIT_SCHEMA } from '../results.js';
import { DATA_SOURCE_CATALOG, SOURCE_READS } from '../sourceCatalog.js';
import { AREA_SCHEMA, resolveArea } from '../area.js';

export const listDataSources = defineTool({
  name: 'list_data_sources',
  title: 'Discover data sources',
  description:
    'Discover all data sources and their MCP query tools, including imagery and feeds not enabled on the map. Give source to see its read operations and exact parameter schemas. Availability, credentials and coverage are checked when invoked; a listing is not proof that a feed is online.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', enum: DATA_SOURCE_CATALOG.map(({ id }) => id) },
    },
    additionalProperties: false,
  },
  async run({ source }, { tools }) {
    const sources = DATA_SOURCE_CATALOG.filter(
      ({ id }) => !source || id === source,
    ).map((entry) => ({
      ...entry,
      tools: entry.tools.filter((name) => tools.has(name)),
      ...(SOURCE_READS[entry.id]
        ? {
            operations: Object.fromEntries(
              Object.entries(SOURCE_READS[entry.id]).map(([name, value]) => [
                name,
                value.parameters,
              ]),
            ),
          }
        : {}),
      ...(entry.id === 's2-ghostmaps'
        ? {
            limitation:
              'Catalog and product metadata only; KMZ placemarks are not searchable records.',
          }
        : {}),
      ...(entry.id === 'wildlife-sightings'
        ? {
            limitation:
              'Backend only; no map layer. observations queries iNaturalist and requires top-level area. marine-mammals queries Acartia (Salish Sea only). Positions may be approximate; not live animal tracking.',
          }
        : {}),
    }));
    return { summary: `${sources.length} data sources.`, data: { sources } };
  },
});

export const readDataSource = defineTool({
  name: 'read_data_source',
  title: 'Read a data source',
  description:
    'Read source data independently of map layers. First call list_data_sources with source to discover supported operations and exact parameters. Includes Google/Transitland public transit, seven forecast providers, AirLabs/Aviationstack flight status, NWS/MeteoAlarm/SACHET official alerts, Google-identified transport enrichment including Cirium schedules, dated Duffel offers and Distribusion ground journeys, official AIS publications, GTFS discovery, wildlife sightings, air quality, GNSS, GhostMaps, shipwrecks, drone airspace, news, rail, weather history, street photographs, library datasets and raster overlays. Provider caches, credentials, plan rights and geographic coverage apply. Inspect retrieved_at, area matches, coverage_complete, live/test mode, price units, expiry and truncated_paths. Missing/omitted records do not prove absence or travel safety. Raster images are not numerical observations.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', enum: Object.keys(SOURCE_READS) },
      operation: { type: 'string', minLength: 1, maxLength: 40 },
      parameters: { type: 'object', additionalProperties: true },
      limit: LIMIT_SCHEMA,
      offset: { type: 'integer', minimum: 0, maximum: 1000000 },
      area: AREA_SCHEMA,
    },
    required: ['source', 'operation'],
    additionalProperties: false,
  },
  requires: ['sourceData'],
  async run(
    { source, operation, parameters = {}, limit = 25, offset = 0, area },
    { services, signal },
  ) {
    const operations = SOURCE_READS[source];
    const definition = Object.hasOwn(operations, operation)
      ? operations[operation]
      : null;
    if (!definition)
      throw new ToolError(
        'invalid_arguments',
        'Unknown source operation; call list_data_sources first',
      );
    const errors = validateValue(definition.parameters, parameters);
    if (errors.length)
      throw new ToolError('invalid_arguments', errors.join('; '));
    const resolved = area
      ? await resolveArea(area, { services, signal })
      : null;
    return services.sourceData.read({
      source,
      operation,
      parameters,
      limit,
      offset,
      area: resolved,
      signal,
    });
  },
});

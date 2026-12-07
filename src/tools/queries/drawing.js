import { defineTool, ToolError } from '../catalog.js';
import { validateValue } from '../schema.js';

const id = {
  type: 'string',
  minLength: 1,
  maxLength: 100,
  pattern: '^[a-zA-Z0-9_:.-]+$',
};
const point = {
  type: 'object',
  properties: {
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lon: { type: 'number', minimum: -180, maximum: 180 },
    place_id: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description:
        'Exact ID from a prior search_places/places_nearby receipt in typed chat; never referent:n.',
    },
  },
  additionalProperties: false,
};

export const MAP_DRAWING_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['upsert', 'remove', 'clear'] },
    shapes: {
      type: 'array',
      minItems: 1,
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          id,
          type: { type: 'string', enum: ['pin', 'line', 'polygon', 'circle'] },
          label: { type: 'string', maxLength: 100 },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          center: point,
          points: { type: 'array', minItems: 2, maxItems: 64, items: point },
          radius_m: { type: 'number', minimum: 1, maximum: 2000000 },
        },
        required: ['id', 'type'],
        additionalProperties: false,
      },
    },
    ids: { type: 'array', minItems: 1, maxItems: 100, items: id },
    frame: {
      type: 'boolean',
      description:
        'Frame newly drawn geometry without changing tilt; default true.',
    },
  },
  required: ['action'],
  additionalProperties: false,
};

/** Validate both the MCP command and the browser-side delivery before mutation. */
export function validateMapDrawing(command) {
  const errors = validateValue(MAP_DRAWING_SCHEMA, command);
  const fail = (message) => {
    throw new ToolError('invalid_arguments', message);
  };
  if (errors.length) fail(errors.join('; '));
  if (command.action === 'upsert') {
    if (!command.shapes || command.ids)
      fail('upsert requires shapes and does not accept ids');
    if (
      new Set(command.shapes.map((shape) => shape.id)).size !==
      command.shapes.length
    )
      fail('Shape IDs must be unique within a command');
    for (const shape of command.shapes) {
      const centered = ['pin', 'circle'].includes(shape.type);
      if (
        centered ? !shape.center || shape.points : !shape.points || shape.center
      )
        fail('pin/circle require center; line/polygon require points');
      if (
        shape.type === 'circle' ? !shape.radius_m : shape.radius_m !== undefined
      )
        fail(
          'Only circles require and accept radius_m, in metres (200 km = 200000)',
        );
      for (const location of centered ? [shape.center] : shape.points)
        if (
          location.place_id ||
          !Number.isFinite(location.lat) ||
          !Number.isFinite(location.lon)
        )
          fail(
            'Supply lat/lon or a saved search place_id resolved by the typed-chat bridge',
          );
      if (!centered) {
        const distinct = new Set(
          shape.points.map(({ lat, lon }) => `${lat},${lon}`),
        );
        if (distinct.size < (shape.type === 'polygon' ? 3 : 2))
          fail(
            'Lines need two distinct points; polygons need three distinct vertices',
          );
      }
    }
  } else if (command.action === 'remove') {
    if (!command.ids || command.shapes)
      fail('remove requires ids and does not accept shapes');
  } else if (command.shapes || command.ids)
    fail('clear does not accept shapes or ids');
  return command;
}

export const drawMap = defineTool({
  name: 'draw_map',
  kind: 'action',
  title: 'Draw on the map',
  description:
    "Draw pins, lines, polygons and WGS84 geodesic-radius circles on the live typed-chat map. Use stable shape IDs to upsert/update or remove individual drawings; clear removes only this tool's drawings and only when explicitly requested. For a 200 km circle use radius_m:200000. Centers/vertices accept exact lat/lon or place_id from earlier Google Places search receipts, including multiple searches in conversation history; never use referent:n or guess coordinates. Drawings persist across searches for the page lifetime, with at most 100 shapes. Returns a rendering command, not proof it was displayed; the browser applies it and reports rendering failures. External MCP clients must apply the returned command in a compatible map client.",
  inputSchema: MAP_DRAWING_SCHEMA,
  async run(args) {
    validateMapDrawing(args);
    return {
      summary: `Map ${args.action} command prepared; browser rendering is required.`,
      data: { ...args, requires_browser_render: true },
    };
  },
});

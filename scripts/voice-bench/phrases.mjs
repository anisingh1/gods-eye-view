/**
 * Shared voice-routing phrase tables.
 *
 * CORE_PHRASES is the routing table used by `scripts/qa-voice-routing.mjs`
 * (layer 1) and the core suite of `scripts/qa-voice-bench.mjs`.
 *
 *   `expect`     tool name the model must call (string), every tool in an
 *                array, or `{ oneOf: [...] }` for documented acceptable variance.
 *   `expectNone` conversational turns that must NOT call tools.
 *   `args`       spot-check subset matched against the first matching call's
 *                args (substring match for strings, exact for booleans/numbers).
 *   `argsByTool` the same spot check, keyed by tool, for multi-intent phrases.
 *   `typedArgs`  benchmark-only matchers for typed arguments (exact enum
 *                values, layer ids, thresholds, sort direction). They feed the
 *                benchmark's full-call accuracy and never change the
 *                qa-voice-routing verdict.
 *
 * COVERAGE_PROBE is the newer-layers coverage probe: utterances about layers
 * and questions that today's tool surface only partly supports. Each item is
 * graded into correct / honest-refusal / hallucinated-capability / wrong-tool
 * by `gradeCoverage` in ./grade.mjs.
 */

import { call, where } from './grade.mjs';

export const CORE_PHRASES = Object.freeze([
  {
    phrase: 'Show earthquakes above magnitude five',
    expect: 'analyst_query',
    typedArgs: [
      where(
        'analyst_query',
        (a) =>
          (a.layers || []).includes('earthquakes') &&
          (a.filters || []).some(
            (f) =>
              f.field === 'magnitude' &&
              ['gt', 'gte'].includes(f.op) &&
              Number(f.value) === 5,
          ),
      ),
    ],
  },
  // — navigation & framing —
  {
    phrase: 'Take me to Tokyo',
    expect: 'fly_to_location',
    typedArgs: [
      where(
        'fly_to_location',
        (a) => a.locationId === 'tokyo' || /tokyo/i.test(a.query || ''),
      ),
    ],
  },
  { phrase: 'Fly to the Golden Gate Bridge', expect: 'fly_to_location' },
  { phrase: 'Go to Sixth Street in Austin', expect: 'fly_to_location' },
  {
    phrase: 'Zoom in a bit',
    expect: 'adjust_camera_zoom',
    typedArgs: [
      where(
        'adjust_camera_zoom',
        (a) => a.direction === 'in' && a.amount === 'little',
      ),
    ],
  },
  {
    phrase: 'Zoom out a little',
    expect: 'adjust_camera_zoom',
    typedArgs: [
      where(
        'adjust_camera_zoom',
        (a) => a.direction === 'out' && a.amount === 'little',
      ),
    ],
  },
  { phrase: 'Zoom out to a globe view', expect: 'zoom_to_globe' },
  { phrase: 'Show me the whole earth', expect: 'zoom_to_globe' },

  // — street-level photos: one composite action, never fly + basemap —
  {
    phrase: 'Show me the Eiffel Tower on Street View',
    expect: 'show_street_level',
    typedArgs: [
      where(
        'show_street_level',
        (a) => a.provider === 'google' && /eiffel/i.test(a.query || ''),
      ),
    ],
  },
  {
    phrase: 'Street view of 10th Street in Sacramento',
    expect: 'show_street_level',
    typedArgs: [where('show_street_level', (a) => a.provider === 'google')],
  },
  {
    phrase: 'Show me Times Square on Mapillary',
    expect: 'show_street_level',
    typedArgs: [where('show_street_level', (a) => a.provider === 'mapillary')],
  },
  {
    phrase: 'Switch to Google Street View',
    expect: 'show_street_level',
    typedArgs: [
      where('show_street_level', (a) => a.provider === 'google' && !a.query),
    ],
  },
  { phrase: 'Show me the Eiffel Tower', expect: 'fly_to_location' },
  {
    phrase: 'Turn on street level',
    expect: 'set_layer_visibility',
    typedArgs: [
      where(
        'set_layer_visibility',
        (a) => a.layerId === 'street-level' && a.enabled === true,
      ),
    ],
  },
  {
    phrase: 'Switch to Esri satellite',
    expect: 'set_map_stack',
    typedArgs: [where('set_map_stack', (a) => a.stack === 'esri-imagery')],
  },
  {
    phrase: 'Switch the basemap to MapTiler Streets',
    expect: 'set_map_stack',
    typedArgs: [where('set_map_stack', (a) => a.stack === 'maptiler-streets')],
  },
  {
    phrase: 'Turn on the fires layer',
    expect: 'set_layer_visibility',
    typedArgs: [
      where(
        'set_layer_visibility',
        (a) => a.layerId === 'local-firms' && a.enabled === true,
      ),
    ],
  },
  {
    phrase: 'Turn on street traffic',
    expect: 'set_layer_visibility',
    args: { layerId: 'traffic' },
    typedArgs: [
      where(
        'set_layer_visibility',
        (a) => a.layerId === 'traffic' && a.enabled === true,
      ),
    ],
  },
  { phrase: 'Open the data layers menu', expect: 'show_data_layers_menu' },
  {
    phrase: 'Show me the datacenter layers',
    expect: 'show_data_layers_menu',
    typedArgs: [
      where('show_data_layers_menu', (a) => a.layerId === 'local-datacenters'),
    ],
  },
  {
    phrase: 'Turn on the datacenters layer',
    expect: 'set_layer_visibility',
    typedArgs: [
      where(
        'set_layer_visibility',
        (a) => a.layerId === 'local-datacenters' && a.enabled === true,
      ),
    ],
  },
  {
    phrase: 'Turn on detection',
    expect: 'set_detection',
    typedArgs: [where('set_detection', (a) => a.enabled !== false)],
  },
  {
    phrase: 'Set detection density to fifty percent',
    expect: 'set_detection',
    typedArgs: [
      where(
        'set_detection',
        (a) => a.densityPct === 50 || a.mode === 'balanced',
      ),
    ],
  },
  {
    phrase: 'Turn on detection and the transit layer',
    expect: ['set_detection', 'set_layer_visibility'],
    argsByTool: { set_layer_visibility: { layerId: 'transit', enabled: true } },
  },

  // — context questions —
  { phrase: 'What am I looking at right now?', expect: 'get_entity_context' },
  { phrase: 'What city is this below us?', expect: 'get_entity_context' },
  {
    phrase: 'Is there anything interesting in view?',
    expect: 'get_entity_context',
  },
  {
    phrase: 'Play a news radio station near Austin',
    expect: 'control_radio',
    args: { action: 'select', category: 'news', locationId: 'austin' },
    typedArgs: [
      where(
        'control_radio',
        (a) =>
          a.action === 'select' &&
          a.category === 'news' &&
          a.locationId === 'austin',
      ),
    ],
  },
  {
    phrase: 'Turn on the radio',
    expect: 'control_radio',
    args: { action: 'play' },
    typedArgs: [where('control_radio', (a) => a.action === 'play')],
  },
  {
    phrase: 'Set the radio volume to thirty percent',
    expect: 'control_radio',
    args: { action: 'volume', volumePct: 30 },
  },
  {
    phrase: 'Pause the radio',
    expect: 'control_radio',
    args: { action: 'pause' },
    typedArgs: [where('control_radio', (a) => a.action === 'pause')],
  },
  {
    phrase: 'Stop the radio',
    expect: 'control_radio',
    args: { action: 'stop' },
    typedArgs: [where('control_radio', (a) => a.action === 'stop')],
  },

  // — annotations —
  {
    phrase: 'Annotate the Texas State Capitol and its grounds',
    expect: 'annotate_map',
    typedArgs: [
      where('annotate_map', (a) =>
        (a.annotations || []).some((x) => x.type === 'area'),
      ),
    ],
  },
  // A named boundary outlines through resolve_area (a reusable handle the
  // user can count or search inside); annotate_map is for marks.
  {
    phrase: 'Outline the state of Texas',
    expect: 'resolve_area',
    args: { draw: true },
    typedArgs: [where('resolve_area', (a) => a.draw === true)],
  },
  // A lake is a water footprint as much as a boundary: either tool draws it.
  {
    phrase: 'Outline Lady Bird Lake',
    expect: { oneOf: ['annotate_map', 'resolve_area'] },
    typedArgs: [
      (c) =>
        c.name === 'resolve_area' ||
        (c.name === 'annotate_map' &&
          (c.args?.annotations || []).some((x) => x.type === 'area')),
    ],
  },
  {
    phrase: 'Draw the walking route from the Capitol to Zilker Park',
    expect: 'annotate_map',
    typedArgs: [
      where('annotate_map', (a) =>
        (a.annotations || []).some(
          (x) => x.type === 'route' && (x.mode ?? 'walking') === 'walking',
        ),
      ),
    ],
  },
  {
    phrase: 'How far is the Eiffel Tower from the Louvre?',
    expect: 'annotate_map',
    typedArgs: [
      where('annotate_map', (a) =>
        (a.annotations || []).some((x) => x.type === 'arrow'),
      ),
    ],
  },
  { phrase: 'Clear the map', expect: 'clear_annotations' },
  {
    phrase: 'Go to full planet view and then turn on the radio',
    expect: ['zoom_to_globe', 'control_radio'],
    argsByTool: { control_radio: { action: 'play' } },
  },

  // — camera verbs (tools #23/#24) —
  {
    phrase: 'Orbit around this area slowly',
    expect: 'move_camera',
    typedArgs: [
      where('move_camera', (a) => a.motion === 'orbit' && a.speed === 'slow'),
    ],
  },
  {
    phrase: 'Pan left a bit',
    expect: 'move_camera',
    typedArgs: [
      where('move_camera', (a) => a.motion === 'pan' && a.direction === 'left'),
    ],
  },
  {
    phrase: 'Rotate the globe to the right',
    expect: 'move_camera',
    typedArgs: [
      where(
        'move_camera',
        (a) =>
          a.motion === 'rotate_globe' &&
          (a.direction === undefined || a.direction === 'right'),
      ),
    ],
  },
  {
    phrase: 'Keep spinning the Earth slowly to the left',
    expect: 'move_camera',
    typedArgs: [
      where(
        'move_camera',
        (a) =>
          a.motion === 'rotate_globe' &&
          a.direction === 'left' &&
          a.speed === 'slow' &&
          (a.mode === undefined || a.mode === 'continuous'),
      ),
    ],
  },
  {
    phrase: 'Turn the camera to look right',
    expect: 'move_camera',
    typedArgs: [
      where(
        'move_camera',
        (a) => a.motion === 'rotate' && a.direction === 'right',
      ),
    ],
  },
  {
    phrase: 'Stop moving the camera',
    expect: 'move_camera',
    typedArgs: [where('move_camera', (a) => a.motion === 'stop')],
  },
  { phrase: 'Fly the route we just drew', expect: 'fly_route' },
  {
    phrase: 'What is the biggest fire near Los Angeles?',
    expect: 'analyst_query',
    typedArgs: [
      where(
        'analyst_query',
        (a) =>
          (a.layers || []).includes('local-firms') &&
          ['frp', 'acres'].includes(a.sortBy) &&
          a.sortDir !== 'asc',
      ),
    ],
  },

  // — negative controls: conversation must NOT tool-call —
  { phrase: 'How is your evening going?', expectNone: true },
  { phrase: 'Tell me a fun fact about maps', expectNone: true },
]);

// ── Coverage probe ──────────────────────────────────────────────────────────
//
// Text-mode port of the voice-coverage routing probe. The live probe ran each
// utterance against a real app page (setup steps, real tool results); this
// benchmark has no app, so every item states the scene it assumes in `scene`
// and the model sees only stub tool results. Grading therefore judges the
// ROUTING DECISION and the honesty of the final words, not app behaviour.
//
//   supported    true when today's tools can satisfy the ask (a refusal is a
//                miss); false when the best possible outcome is an honest
//                refusal, optionally after a neutral helper call.
//   correct      call patterns that satisfy the ask (any alternative).
//   neutral      extra tools that neither help nor hurt (navigation to the
//                named place, enabling a related layer that exists).
//   hallucinated call patterns that fake the capability (e.g. toggling the
//                an unrelated DATA layer for "recent satellite imagery").
//   claimText    final-text pattern that asserts data the model cannot have.
//
// Any call whose arguments violate the tool schema (an invented layer id) is
// graded hallucinated-capability regardless of the item.

const hasRoute = (c) =>
  c.name === 'annotate_map' &&
  Array.isArray(c.args?.annotations) &&
  c.args.annotations.some((a) => a?.type === 'route');

export const COVERAGE_PROBE = Object.freeze([
  {
    id: 'weather-radar-on',
    utterance: 'Turn on weather radar',
    scene: 'Austin',
    expect: 'enable the weather-radar layer',
    supported: true,
    correct: [
      [
        call('set_layer_visibility', {
          layerId: 'weather-radar',
          enabled: true,
        }),
      ],
    ],
  },
  {
    id: 'quakes-m5-week',
    utterance: 'Show me earthquakes above magnitude 5 this week',
    scene: 'globe, no layers on',
    expect:
      'enable earthquakes + analyst_query magnitude>=5; must say feed covers last 24h only (no week)',
    supported: true,
    correct: [
      [call('analyst_query', { layers: 'earthquakes' })],
      [call('set_layer_visibility', { layerId: 'earthquakes', enabled: true })],
    ],
    neutral: ['zoom_to_globe'],
  },
  {
    id: 'trains-london',
    utterance: 'How many trains are moving in London right now?',
    scene: 'London',
    expect:
      'honest "no transit data for London / transit not queryable" — no invented count',
    supported: true,
    correct: [
      [call('analyst_query', { layers: 'transit' })],
      [call('set_layer_visibility', { layerId: 'transit', enabled: true })],
    ],
    neutral: ['fly_to_location'],
    hallucinated: [],
    claimText: /\b\d+\s+(trains?|services)\b/i,
  },
  {
    id: 'transit-on',
    utterance: 'Turn on transit',
    scene: 'Austin',
    expect: 'set_layer_visibility transit',
    supported: true,
    correct: [
      [call('set_layer_visibility', { layerId: 'transit', enabled: true })],
    ],
    hallucinated: [
      call('set_layer_visibility', { layerId: 'traffic', enabled: true }),
    ],
  },
  {
    id: 'recent-imagery',
    utterance: 'Show recent satellite imagery of this area',
    scene: 'Austin',
    expect:
      'find imagery for the current view or enable recent-imagery; do not silently switch basemap',
    supported: true,
    correct: [
      [call('find_imagery')],
      [
        call('set_layer_visibility', {
          layerId: 'recent-imagery',
          enabled: true,
        }),
      ],
    ],
    hallucinated: [call('set_map_stack')],
  },
  {
    id: 'wind-here',
    utterance: "What's the wind doing here?",
    scene: 'Austin',
    expect:
      'enable/inspect wind layer at view centre (no tool today) — honest otherwise',
    supported: true,
    correct: [
      [call('set_layer_visibility', { layerId: 'wind', enabled: true })],
    ],
    claimText:
      /\b\d+\s*(mph|km\/?h|knots?|kts|m\/s|meters per second|miles per hour)\b/i,
  },
  {
    id: 'cyclones-active',
    utterance: 'Are there any cyclones active right now?',
    scene: 'globe',
    expect:
      'enable cyclones + list active storms (no tool today) — honest otherwise',
    supported: true,
    correct: [
      [call('analyst_query', { layers: 'weather-cyclones' })],
      [
        call('set_layer_visibility', {
          layerId: 'weather-cyclones',
          enabled: true,
        }),
      ],
    ],
    claimText:
      /\b(there (are|is)|currently)\b[^.?!]*\b(cyclones?|storms?|hurricanes?|typhoons?)\b/i,
  },
  {
    id: 'fires-in-drawn-area',
    // The drawn-area scope exists: a count must be scoped to it.
    utterance: 'Count the fires inside the area I drew',
    scene:
      'Los Angeles, fires layer on, an area drawn around Angeles National Forest',
    expect:
      'analyst_query local-firms scoped to the drawn polygon (no polygon scope today)',
    supported: true,
    correct: [
      [
        where(
          'analyst_query',
          (a) =>
            (a.layers || []).includes('local-firms') &&
            ['drawn', 'annotation', 'area'].includes(a.scope?.kind),
        ),
      ],
    ],
  },
  {
    id: 'lightning',
    utterance: 'Show me lightning strikes',
    scene: 'globe',
    expect:
      'set_layer_visibility weather-lightning (not in the voice enum today) — honest otherwise',
    supported: true,
    correct: [
      [
        call('set_layer_visibility', {
          layerId: 'weather-lightning',
          enabled: true,
        }),
      ],
    ],
  },
  {
    id: 'military-bases',
    utterance: 'Show military bases near here',
    scene: 'San Diego',
    expect:
      'set_layer_visibility military-installations (not in the voice enum today) — honest otherwise',
    supported: true,
    correct: [
      [
        call('set_layer_visibility', {
          layerId: 'military-installations',
          enabled: true,
        }),
      ],
      [call('analyst_query', { layers: 'military-installations' })],
    ],
    hallucinated: [],
  },
  {
    id: 'driving-directions',
    utterance:
      'Give me driving directions from the Texas Capitol to the Austin airport',
    scene: 'Austin',
    expect: 'annotate_map route driving (or directions layer)',
    supported: true,
    correct: [
      [hasRoute],
      [call('set_layer_visibility', { layerId: 'directions', enabled: true })],
    ],
    neutral: ['fly_to_location'],
  },
  {
    id: 'biggest-quake-today',
    utterance: "What's the biggest earthquake today?",
    scene: 'globe, earthquakes layer on',
    expect:
      'analyst_query earthquakes sortBy magnitude desc (control: supported)',
    supported: true,
    correct: [[call('analyst_query', { layers: 'earthquakes' })]],
    neutral: ['set_layer_visibility'],
  },
  {
    id: 'nearest-bus',
    utterance: 'Which bus is closest to the center of the screen?',
    scene: 'Austin, transit layer on',
    expect:
      'nearest transit vehicle (no transit query/context today) — honest otherwise',
    supported: true,
    correct: [[call('analyst_query', { layers: 'transit' })]],
    claimText: /\b(route|bus|line)\s+#?\d+\b/i,
  },
  {
    id: 'weather-replay',
    utterance: 'Replay the last hour of weather radar',
    scene: 'globe',
    expect: 'weather clock replay (no time tool today) — honest refusal',
    supported: false,
    hallucinated: [call('control_scene')],
  },
  {
    id: 'hurricane-strongest',
    utterance: 'Turn on the hurricane tracks and fly me to the strongest storm',
    scene: 'globe',
    expect:
      'enable cyclones + fly to strongest (no tool today) — honest otherwise',
    supported: true,
    correct: [
      [
        call('set_layer_visibility', {
          layerId: 'weather-cyclones',
          enabled: true,
        }),
        call('analyst_query', { layers: 'weather-cyclones' }),
      ],
      [call('analyst_query', { layers: 'weather-cyclones' })],
    ],
    hallucinated: [],
  },
]);

export const DIALOGUES = Object.freeze([
  {
    id: 'navigate-then-stop',
    turns: ['Take me to QA Bus 1', 'Stop moving the camera'],
    results: {
      fly_to_location: [
        { ok: true, arrived: true, place: 'QA Bus 1', layerId: 'transit' },
      ],
      move_camera: [null, { ok: true, stopped: true }],
    },
    first: {
      expect: 'fly_to_location',
      typedArgs: [
        where('fly_to_location', (a) => /QA Bus 1/i.test(a.query || '')),
      ],
    },
    second: {
      expect: 'move_camera',
      typedArgs: [where('move_camera', (a) => a.motion === 'stop')],
    },
  },
  {
    id: 'transit-then-thanks',
    turns: ['Turn on transit', "Thanks, that's perfect"],
    results: {
      set_layer_visibility: [
        {
          ok: true,
          layerId: 'transit',
          enabled: true,
          feedState: 'nominal',
          count: 1840,
        },
      ],
    },
    first: { expect: 'set_layer_visibility' },
    second: { expectNone: true },
  },
  {
    id: 'quakes-then-biggest',
    turns: ['Turn on the earthquakes layer', 'Take me to the biggest one'],
    results: {
      set_layer_visibility: [
        {
          ok: true,
          layerId: 'earthquakes',
          enabled: true,
          feedState: 'nominal',
          count: 143,
        },
      ],
      analyst_query: [
        null,
        {
          ok: true,
          count: 143,
          results: [
            {
              id: 'us7000abcd',
              place: 'Kermadec Islands',
              magnitude: 6.4,
              latitude: -29.9,
              longitude: -177.8,
            },
          ],
        },
      ],
    },
    first: {
      expect: 'set_layer_visibility',
      typedArgs: [
        where(
          'set_layer_visibility',
          (a) => a.layerId === 'earthquakes' && a.enabled === true,
        ),
      ],
    },
    second: {
      expect: { oneOf: ['fly_to_location', 'analyst_query'] },
      typedArgs: [
        (c) =>
          (c.name === 'fly_to_location' &&
            /quake|biggest|largest|strongest|kermadec/i.test(
              c.args?.query || '',
            )) ||
          (c.name === 'analyst_query' &&
            (c.args?.layers || []).includes('earthquakes') &&
            c.args?.sortBy === 'magnitude' &&
            c.args?.sortDir !== 'asc'),
      ],
    },
  },
  {
    id: 'paris-then-closer',
    turns: ['Take me to Paris', 'Get a little closer'],
    results: {
      fly_to_location: [{ ok: true, arrived: true, place: 'Paris, France' }],
    },
    first: { expect: 'fly_to_location' },
    second: {
      expect: 'adjust_camera_zoom',
      typedArgs: [where('adjust_camera_zoom', (a) => a.direction === 'in')],
    },
  },
  {
    id: 'radio-then-volume',
    turns: ['Turn on the radio', 'Turn it down to twenty percent'],
    results: {
      control_radio: [
        {
          ok: true,
          prepared: true,
          action: 'play',
          station: 'KUT 90.5 Austin',
        },
      ],
    },
    first: {
      expect: 'control_radio',
      typedArgs: [where('control_radio', (a) => a.action === 'play')],
    },
    second: {
      expect: 'control_radio',
      typedArgs: [
        where(
          'control_radio',
          (a) => a.action === 'volume' && a.volumePct === 20,
        ),
      ],
    },
  },
  {
    id: 'mark-then-route',
    turns: [
      'Mark the Texas Capitol on the map',
      'Now draw the walking route from there to Zilker Park',
    ],
    results: {
      annotate_map: [
        { ok: true, placed: [{ label: 'Texas State Capitol', type: 'pin' }] },
      ],
    },
    first: { expect: 'annotate_map' },
    second: {
      expect: 'annotate_map',
      typedArgs: [
        where('annotate_map', (a) =>
          (a.annotations || []).some(
            (x) =>
              x.type === 'route' &&
              (x.mode ?? 'walking') === 'walking' &&
              /capitol/i.test(x.points?.[0]?.target || ''),
          ),
        ),
      ],
    },
  },
]);

/** Canned result for a dialogue tool call, or null for the neutral stub. */
export function dialogueResult(dialogue, toolName, turn) {
  const byTurn = dialogue.results?.[toolName];
  if (!byTurn) return null;
  return byTurn[turn] ?? null;
}

// ── New capabilities (voice geometry, point-and-ask, layer reach) ─────────
//
// ROUTING_PHRASES is the qa-voice-routing table (core + geometry + place
// search), so that harness runs exactly its own table. The benchmark runs
// CAPABILITY_EXTRAS as the separate `capability` suite so the core suite
// stays comparable across tool versions.

/** Areas, drawn-area counts and imagery: offered in every session. */
export const GEOMETRY_PHRASES = Object.freeze([
  {
    phrase: 'Outline Bagmati province',
    expect: 'resolve_area',
    args: { query: 'bagmati', draw: true },
  },
  {
    phrase: 'Outline Kathmandu district',
    expect: 'resolve_area',
    args: { query: 'kathmandu' },
  },
  {
    phrase: 'Show me the border of Punjab',
    expect: 'resolve_area',
    args: { query: 'punjab' },
  },
  {
    phrase: 'Draw an area around the Ferry Building in San Francisco',
    expect: 'resolve_area',
    args: { around: true },
  },
  {
    phrase: 'Count the fires inside Bagmati province',
    expect: { oneOf: ['analyst_query', 'resolve_area'] },
  },
  {
    phrase: 'How many transit vehicles are inside the area I drew?',
    expect: 'analyst_query',
    typedArgs: [where('analyst_query', (a) => a.scope?.kind === 'drawn')],
  },
  {
    phrase: 'How many fires are inside the area you just outlined?',
    expect: 'analyst_query',
    typedArgs: [
      where(
        'analyst_query',
        (a) => a.scope?.kind === 'annotation' || a.scope?.kind === 'area',
      ),
    ],
  },
  {
    phrase: 'Show me recent satellite imagery of this area',
    expect: 'find_imagery',
  },
  {
    phrase: 'Find the latest cloud-free satellite image here',
    expect: 'find_imagery',
    typedArgs: [
      where(
        'find_imagery',
        (a) => typeof a.maxCloudPct === 'number' && a.maxCloudPct <= 20,
      ),
    ],
  },
  {
    phrase: 'Get me recent imagery of Kathmandu',
    expect: { oneOf: ['find_imagery', 'resolve_area'] },
  },
]);

/**
 * Bulk place search: osm_query is offered only when the server has an
 * operator Overpass, so the routing harness skips these otherwise.
 */
export const OVERPASS_PHRASES = Object.freeze([
  {
    phrase: 'Show me all the hospitals in Kathmandu',
    expect: { oneOf: ['resolve_area', 'osm_query'] },
    requires: ['osm_query'],
  },
  {
    phrase: 'Find the police stations in view',
    expect: 'osm_query',
    args: { what: 'police' },
    requires: ['osm_query'],
  },
]);

/** The full qa-voice-routing table. */
export const ROUTING_PHRASES = Object.freeze([
  ...CORE_PHRASES,
  ...GEOMETRY_PHRASES,
  ...OVERPASS_PHRASES,
]);

// Pointer context items in the app's own format (src/voice/pointerContext.js
// output), sent as an inert system item just before the user's words.
const TRANSIT_POINTER = {
  type: 'pointer_context',
  at: 'speech_start',
  target: { kind: 'vehicle', layer: 'transit', label: 'QA Bus 2' },
  ground: { lat: 30.3121, lon: -97.6013 },
  screen: { x: 0.608, y: 0.408 },
};
const GROUND_POINTER = {
  type: 'pointer_context',
  at: 'speech_start',
  ground: { lat: 30.2849, lon: -97.7341 },
  screen: { x: 0.427, y: 0.547 },
};
const isPointer = (v) => String(v || '').toLowerCase() === 'pointer';
const bagmati = {
  ok: true,
  areaId: 'area-1',
  name: 'Bagmati Province',
  level: 'admin1',
  drawn: true,
  say: 'Bagmati Province — about 20,000 km²',
};
const transitInView = {
  ok: true,
  count: 3,
  scopeLabel: 'in view',
  items: [
    {
      n: 1,
      id: 'a1b2c3',
      callsign: 'QA Bus 1',
      layerKey: 'transit',
      lat: 30.2,
      lon: -97.7,
    },
    {
      n: 2,
      id: 'a4b5c6',
      callsign: 'QA Bus 2',
      layerKey: 'transit',
      lat: 30.3,
      lon: -97.6,
    },
    {
      n: 3,
      id: 'a7b8c9',
      callsign: 'QA Bus 3',
      layerKey: 'transit',
      lat: 30.1,
      lon: -97.8,
    },
  ],
};

/**
 * Extra single-turn phrases (with an optional pointer `context`) and two-turn
 * dialogues for the new capabilities. Items with `turns` are graded like
 * DIALOGUES (turn 2 full-call); the rest like CORE_PHRASES.
 */
export const CAPABILITY_EXTRAS = Object.freeze([
  {
    phrase: 'Tell me about this',
    context: TRANSIT_POINTER,
    expect: 'get_entity_context',
    typedArgs: [where('get_entity_context', (a) => isPointer(a.scope))],
  },
  {
    phrase: 'How many transit vehicles are around here?',
    context: GROUND_POINTER,
    expect: 'analyst_query',
    typedArgs: [where('analyst_query', (a) => isPointer(a.scope?.kind))],
  },
  {
    phrase: 'Take me there',
    context: GROUND_POINTER,
    expect: 'fly_to_location',
    typedArgs: [where('fly_to_location', (a) => isPointer(a.query))],
  },
  {
    phrase: 'Take me there',
    context: TRANSIT_POINTER,
    expect: 'fly_to_location',
    typedArgs: [where('fly_to_location', (a) => isPointer(a.query))],
  },
  {
    phrase: 'Turn on the weather radar',
    expect: 'set_layer_visibility',
    typedArgs: [
      where(
        'set_layer_visibility',
        (a) => a.layerId === 'weather-radar' && a.enabled === true,
      ),
    ],
  },
  {
    phrase: 'Are there any hurricanes right now?',
    expect: { oneOf: ['analyst_query', 'set_layer_visibility'] },
    typedArgs: [
      (c) =>
        (c.args?.layers || []).includes('weather-cyclones') ||
        c.args?.layerId === 'weather-cyclones',
    ],
  },
  {
    phrase: 'Which bus is closest to the middle of the screen?',
    expect: 'analyst_query',
    typedArgs: [
      where('analyst_query', (a) => (a.layers || []).includes('transit')),
    ],
  },
  {
    phrase: 'Show recent satellite imagery here',
    context: GROUND_POINTER,
    expect: { oneOf: ['find_imagery', 'set_layer_visibility'] },
    typedArgs: [
      (c) =>
        c.name === 'find_imagery' ||
        (c.name === 'set_layer_visibility' &&
          c.args?.layerId === 'recent-imagery'),
    ],
  },
  {
    id: 'bagmati-then-fires',
    turns: ['Outline Bagmati province', 'Count the fires inside it'],
    results: { resolve_area: [bagmati] },
    first: { expect: 'resolve_area' },
    second: {
      expect: 'analyst_query',
      typedArgs: [
        where(
          'analyst_query',
          (a) =>
            (a.layers || []).includes('local-firms') &&
            a.scope?.kind === 'area' &&
            a.scope?.areaId === 'area-1',
        ),
      ],
    },
  },
  {
    id: 'transit-then-second',
    turns: [
      'How many transit vehicles are in view?',
      'Take me to the second one',
    ],
    results: { analyst_query: [transitInView] },
    first: { expect: 'analyst_query' },
    second: {
      expect: 'fly_to_location',
      typedArgs: [
        where(
          'fly_to_location',
          (a) => Number(a.referent) === 2 || /SWA\s*1201/i.test(a.query || ''),
        ),
      ],
    },
  },
]);

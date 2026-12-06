import { realtimeInstructions } from '../../server/providers/openai/instructions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { GEV_ACTION_SCHEMAS, createActionTools } from './actionSchemas.js';
import { GEV_REALTIME_TOOLS } from '../../server/providers/openai/tools.js';
import { createAreaStore } from '../data/areaStore.js';
import { createAreaResolver } from '../data/areaResolver.js';
import { findAdminCandidates } from '../data/adminBoundaries.js';
import { validateArgs } from '../../scripts/voice-bench/grade.mjs';

const stable = (value) =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, child]) => [key, stable(child)]),
        )
      : value;

test('the complete Realtime tool payload pins the retained layer release', () => {
  const digest = createHash('sha256')
    .update(JSON.stringify(stable(GEV_REALTIME_TOOLS)))
    .digest('hex');
  assert.equal(
    digest,
    '20d9ba136f8b214a16c95442084ca60aec07e644b5d9c50fca7ed3c879938948',
  );
});

test('map-stack tools reject retired sources while accepting retained maps', () => {
  const tool = createActionTools().find(
    (tool) => tool.name === 'set_map_stack',
  );
  for (const stack of ['bing-aerial', 'bing-labels', 'osm', 'tomtom-map'])
    assert.ok(validateArgs(tool.parameters, { stack }).length > 0);
  for (const stack of ['photoreal', 'esri-imagery', 'maptiler-streets'])
    assert.deepEqual(validateArgs(tool.parameters, { stack }), []);
});

test('descriptions customize wording without changing immutable shared arguments', () => {
  const descriptions = {
    fly_to_location: {
      description: 'Navigate',
      parameters: { properties: { query: { description: 'A place' } } },
    },
  };
  const tools = createActionTools(descriptions);
  const tool = tools.find((tool) => tool.name === 'fly_to_location');
  assert.equal(tool.description, 'Navigate');
  assert.equal(tool.parameters.properties.query.description, 'A place');
  assert.equal(tool.parameters.properties.query.type, 'string');
  tool.parameters.properties.query.type = 'number';
  assert.equal(
    createActionTools()[0].parameters.properties.query.type,
    'string',
  );
  assert.throws(() => {
    GEV_ACTION_SCHEMAS[0].parameters.properties.query.type = 'number';
  }, TypeError);
  assert.equal(
    JSON.stringify(GEV_ACTION_SCHEMAS).includes('"description"'),
    false,
  );
});

test('every emitted area candidate round-trips through the production schema', async () => {
  const candidateSchema = GEV_ACTION_SCHEMAS.find(
    (tool) => tool.name === 'resolve_area',
  ).parameters.properties.candidateId;
  const resolver = createAreaResolver({
    store: createAreaStore(),
    findAdminCandidates,
  });
  const ambiguous = await resolver.resolve({ query: 'Georgia' });
  assert.equal(ambiguous.needsClarification, true);
  for (const choice of ambiguous.candidates) {
    assert.ok(choice.candidateId.length >= candidateSchema.minLength);
    assert.ok(choice.candidateId.length <= candidateSchema.maxLength);
    assert.match(choice.candidateId, new RegExp(candidateSchema.pattern, 'u'));
    assert.equal(
      (await resolver.resolve({ candidateId: choice.candidateId })).ok,
      true,
    );
  }
  assert.equal(ambiguous.candidates[0].candidateId.length, 44);
  const grammar = new RegExp(candidateSchema.pattern, 'u');
  for (const malformed of [
    'ne:state:bad slug',
    'ne:state:../../etc',
    'ne:state:!!!',
    'ne:state:a_b',
  ])
    assert.doesNotMatch(malformed, grammar);
  assert.ok(`ne:state:${'x'.repeat(80)}`.length > candidateSchema.maxLength);
});

test('metadata cannot add tools, fields, types or enum values', () => {
  for (const descriptions of [
    { execute_shell: { description: 'not an action' } },
    {
      fly_to_location: {
        parameters: { properties: { description: 'new field' } },
      },
    },
    { fly_to_location: { $position: -1, description: 'invalid position' } },
    { fly_to_location: { name: 'other' } },
    {
      fly_to_location: {
        parameters: { properties: { arbitrary: { description: 'new field' } } },
      },
    },
    {
      fly_to_location: {
        parameters: { properties: { query: { type: 'number' } } },
      },
    },
    { fly_to_location: { parameters: { required: { 0: 'another' } } } },
    { fly_to_location: { description: { nested: 'invalid' } } },
  ])
    assert.throws(() => createActionTools(descriptions), TypeError);
});

test('retained action arguments and panel targets stay explicit after retirement', () => {
  const property = (name) =>
    GEV_ACTION_SCHEMAS.find((tool) => tool.name === name).parameters.properties;
  assert.deepEqual(property('move_camera').motion.enum, [
    'orbit',
    'pan',
    'tilt',
    'rotate',
    'rotate_globe',
    'stop',
  ]);
  assert.deepEqual(property('set_panel_open').panelId.enum, [
    'data-panel',
    'radio-panel',
    'utilities-panel',
    'global-context-panel',
    'weather-panel',
    'recent-imagery-panel',
    'voice-settings',
    'voice-preview',
    'provider-settings',
  ]);
  assert.ok(
    validateArgs(
      createActionTools().find((tool) => tool.name === 'set_panel_open')
        .parameters,
      { panelId: 'pp-toggles', open: true },
    ).length > 0,
  );
  for (const name of ['fly_to_location', 'get_entity_context'])
    assert.equal(property(name).referent.type, 'integer');
  for (const name of [
    'track_entity',
    'select_nearest_aircraft',
    'frame_overhead',
    'next_satellite_pass',
    'set_context_mode',
    'control_cockpit',
    'open_stories',
    'set_visual_style',
    'set_hud',
    'set_cyber_sonar',
    'set_detection',
  ]) {
    assert.equal(
      GEV_ACTION_SCHEMAS.some((tool) => tool.name === name),
      false,
      name,
    );
    assert.equal(
      GEV_REALTIME_TOOLS.some((tool) => tool.name === name),
      false,
      name,
    );
  }
});

test('globe rotation is an additive camera motion with the existing control arguments', () => {
  const schema = GEV_ACTION_SCHEMAS.find(
    (tool) => tool.name === 'move_camera',
  ).parameters;
  for (const motion of ['rotate_globe', 'rotate', 'orbit', 'pan', 'tilt']) {
    assert.deepEqual(
      validateArgs(schema, {
        motion,
        direction: 'right',
        speed: 'slow',
        mode: 'continuous',
      }),
      [],
    );
  }
  assert.ok(validateArgs(schema, { motion: 'spin_camera' }).length > 0);
});

test('tools sent to the model never carry a top-level schema combinator', () => {
  for (const tool of createActionTools()) {
    assert.equal(tool.parameters.type, 'object', tool.name);
    for (const key of ['anyOf', 'oneOf', 'allOf', 'enum', 'not'])
      assert.equal(tool.parameters[key], undefined, `${tool.name}.${key}`);
  }
});

test('globe reset guidance requires a separate explicit command after refusal', () => {
  const paragraph = realtimeInstructions()
    .split('\n')
    .find((line) => line.includes('globe-view-required'));
  assert.ok(paragraph);
  assert.match(paragraph, /calls only move_camera motion rotate_globe/);
  assert.match(paragraph, /explicit user Reset\/Show Globe View/);
  assert.match(paragraph, /never from your own plan/);
  assert.match(paragraph, /bare yes\/ok/);
  assert.match(paragraph, /Do not ask a question/);
});

test('direct voice timeout schema accepts None and exact integers, rejects malformed duration', () => {
  const tool = GEV_REALTIME_TOOLS.find(
    (tool) => tool.name === 'set_voice_inactivity_timeout',
  );
  for (const minutes of [0, 1, 5, 60])
    assert.equal(validateArgs(tool.parameters, { minutes }).length, 0);
  for (const minutes of [-1, 61, 1.5, '5'])
    assert.ok(validateArgs(tool.parameters, { minutes }).length > 0);
});

test('tilt accepts an angle with no direction', () => {
  const schema = GEV_ACTION_SCHEMAS.find(
    (tool) => tool.name === 'move_camera',
  ).parameters;
  assert.deepEqual(validateArgs(schema, { motion: 'tilt', pitchDeg: -45 }), []);
  assert.deepEqual(validateArgs(schema, { motion: 'tilt' }), []);
  // No range in the schema (prompt budget): the runner clamps to -89..-5.
  assert.ok(
    validateArgs(schema, { motion: 'tilt', pitchDeg: 'steep' }).length > 0,
  );
});

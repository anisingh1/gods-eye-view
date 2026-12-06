import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatPlaces } from './chatPlaces.js';
import { bindRenderer } from '../render/rendererOf.js';
import { describeEntity } from '../data/entityContext.js';
import { getContextStore } from '../data/contextStore.js';
import { findPickOwner } from '../data/pickRegistry.js';
import { createUserMapLayer } from './userMapLayer.js';

function transportHarness(loadTransportDetails, onDrawingChange) {
  const previous = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  const icons = new Map();
  let click,
    shown = null,
    generation = 0,
    flight;
  const viewer = {};
  bindRenderer(viewer, {
    draw: {
      icons: () => ({
        clear: () => icons.clear(),
        upsert: (rows) => rows.forEach((row) => icons.set(row.id, row)),
        dispose() {},
      }),
    },
    frame: { requestRender() {} },
    camera: {
      pose: () => ({ pitch: -1.2, heading: 0.4, fovy: 1 }),
      flyToBounds: (bounds) => {
        flight = bounds;
      },
    },
  });
  const places = createChatPlaces({
    viewer,
    loadTransportDetails,
    onDrawingChange,
    contextCard: {
      generation: () => generation,
      show(identity, { since = null } = {}) {
        if (since !== null && since !== generation) return;
        generation++;
        shown = identity;
      },
      clear() {
        generation++;
        shown = null;
      },
    },
    input: () => ({
      onClick(handler) {
        click = handler;
        return () => {};
      },
    }),
  });
  return {
    places,
    icons,
    shown: () => shown,
    flight: () => flight,
    click: (id) =>
      click({ topHit: { id: `chat-places:${id}` }, gesture: { travelPx: 0 } }),
    close() {
      generation++;
      shown = null;
    },
    destroy() {
      places.destroy();
      globalThis.window = previous;
    },
  };
}

test('place pins use sharp category glyphs instead of numbered low-resolution images', () => {
  const h = transportHarness();
  try {
    h.places.show({
      tool: 'search_places',
      data: { rows: [
        { id: 'airport', name: 'Airport', type: 'airport', lat: 28, lon: 77 },
        { id: 'international', name: 'International Airport', type: 'international_airport', lat: 28.1, lon: 77 },
        { id: 'rail', name: 'Station', type: 'train_station', lat: 28.2, lon: 77 },
        { id: 'hotel', name: 'Hotel', type: 'lodging', lat: 28.3, lon: 77 },
        { id: 'unknown', name: 'Unclassified', type: 'point_of_interest', lat: 28.4, lon: 77 },
        { id: 'missing', name: 'No category', lat: 28.5, lon: 77 },
      ] },
    });
    const image = (id) => h.icons.get(`chat-places:${id}`).image;
    assert.equal(image('airport'), image('international'));
    assert.notEqual(image('airport'), image('rail'));
    assert.notEqual(image('rail'), image('hotel'));
    assert.equal(image('unknown'), image('missing'));
    for (const pin of h.icons.values()) {
      const svg = decodeURIComponent(pin.image.split(',')[1]);
      assert.match(svg, /width="96" height="126" viewBox="0 0 32 42"/);
      assert.doesNotMatch(svg, /<text/);
      assert.deepEqual(pin.size, [32, 42], 'raster detail does not enlarge the pin');
    }
    h.click('airport');
    assert.equal(h.shown().label, 'Airport');
  } finally {
    h.destroy();
  }
});

test('the user map layer clears future registered content alongside search pins without touching data layers', () => {
  let state;
  const h = transportHarness(null, (next) => {
    state = next;
  });
  const radioStations = new Map([['radio-station', { name: 'Radio station' }]]);
  const futureContent = new Map([['future-feature', { type: 'custom' }]]);
  try {
    const content = h.places.userLayer.register('future-feature', {
      clear: () => futureContent.clear(),
    });
    content.publish({ count: futureContent.size });
    h.places.show({
      tool: 'search_places',
      data: {
        rows: [{ id: 'airport', name: 'Delhi Airport', lat: 28.55, lon: 77.1 }],
      },
    });
    assert.equal(state.layerId, 'user-map');
    assert.equal(state.count, 2);
    h.places.clearDrawings();
    assert.equal(h.icons.size, 0);
    assert.equal(futureContent.size, 0);
    assert.equal(state.count, 0);
    assert.equal(radioStations.size, 1);
    h.places.clearDrawings();
    assert.equal(state.count, 0);
  } finally {
    h.destroy();
  }
});

test('a user-layer clear tries every owner and retains failed content for an explicit retry', () => {
  let state,
    fail = true;
  const layer = createUserMapLayer({
    onChange: (next) => {
      state = next;
    },
  });
  const failing = layer.register('failing', {
    clear() {
      if (fail) throw new Error('Renderer unavailable');
    },
  });
  let otherCleared = false;
  const other = layer.register('future', {
    clear() {
      otherCleared = true;
    },
  });
  failing.publish({ count: 1 });
  other.publish({ count: 2 });
  assert.throws(() => layer.clear(), /Renderer unavailable/);
  assert.equal(otherCleared, true);
  assert.equal(state.count, 1);
  assert.match(state.error, /Renderer unavailable/);
  fail = false;
  layer.clear();
  assert.equal(state.count, 0);
  assert.equal(state.error, '');
  layer.destroy();
});

test('one turn retains all station and airport groups, deduplicates IDs and a later search replaces them', () => {
  const h = transportHarness();
  const stations = Array.from({ length: 5 }, (_, i) => ({
    id: `station-${i}`,
    name: `Station ${i}`,
    lat: 28.65 + i / 100,
    lon: 77.2,
    type: 'train_station',
  }));
  const airports = [
    {
      id: 'airport-1',
      name: 'Delhi Airport',
      lat: 28.55,
      lon: 77.1,
      type: 'airport',
    },
    {
      id: 'airport-2',
      name: 'Safdarjung Airport',
      lat: 28.58,
      lon: 77.2,
      type: 'airport',
    },
  ];
  try {
    h.places.show({ tool: 'search_places', data: { rows: stations } });
    const stationRadius = h.flight().radius;
    h.places.show(
      { tool: 'search_places', data: { rows: airports } },
      { appendSearch: true },
    );
    assert.equal(h.icons.size, 7);
    assert.equal(getContextStore().entities.size, 7);
    assert.ok(
      h.flight().radius > stationRadius,
      'combined framing includes the airports and stations',
    );
    h.places.show(
      { tool: 'search_places', data: { rows: airports } },
      { appendSearch: true },
    );
    assert.equal(h.icons.size, 7);
    h.places.show({ tool: 'search_places', data: { rows: [airports[0]] } });
    assert.equal(h.icons.size, 1);
    assert.equal(getContextStore().entities.size, 1);
  } finally {
    h.destroy();
  }
});

test('an international airport is enriched before any click and clicks only display cached details', async () => {
  let resolve,
    calls = 0;
  const h = transportHarness(() => {
    calls++;
    return new Promise((done) => {
      resolve = done;
    });
  });
  const airport = {
    id: 'airport',
    name: 'Delhi Airport',
    lat: 28.55,
    lon: 77.1,
    type: 'international_airport',
  };
  try {
    h.places.show({ tool: 'search_places', data: { rows: [airport] } });
    const flight = h.flight();
    assert.equal(calls, 1, 'search presentation immediately starts enrichment');
    assert.equal(h.shown(), null, 'background loading does not open Context');
    assert.match(
      getContextStore().entities.get('chat-places:airport').properties
        .description,
      /Loading transport details/,
    );
    resolve({
      place: airport,
      kind: 'airport',
      sources: {
        google: { status: 'ok' },
        ourairports: {
          status: 'ok',
          icao: 'VIDP',
          runways: [
            {
              designators: '09/27',
              length_m: 2000,
              width_m: 45,
              surface: 'asphalt',
            },
          ],
        },
      },
    });
    await new Promise((done) => setImmediate(done));
    assert.equal(h.shown(), null);
    assert.equal(
      getContextStore().entities.get('chat-places:airport').properties
        .transport_context.sources.ourairports.icao,
      'VIDP',
    );
    h.click('airport');
    h.click('airport');
    assert.equal(calls, 1, 'a loaded pin does not incur another lookup');
    assert.ok(
      describeEntity(null, h.shown()).facts.some((fact) =>
        /2000 x 45/.test(fact.value),
      ),
    );
    assert.equal(h.flight(), flight);
  } finally {
    h.destroy();
  }
});

test('transport results load in parallel and completion cannot steal selection or reopen a closed card', async () => {
  const pending = new Map();
  let calls = 0;
  const h = transportHarness(
    (id, { signal }) =>
      new Promise((resolve) => {
        calls++;
        pending.set(id, { resolve, signal });
      }),
  );
  const rows = ['first', 'second'].map((id) => ({
    id,
    name: id,
    lat: 28.6,
    lon: 77.2,
    type: id === 'first' ? 'airport' : 'train_station',
  }));
  rows.push({
    id: 'hotel',
    name: 'Hotel',
    lat: 28.6,
    lon: 77.2,
    type: 'hotel',
  });
  try {
    h.places.show({ tool: 'search_places', data: { rows } });
    assert.deepEqual([...pending.keys()], ['first', 'second']);
    assert.equal(h.shown(), null);
    h.places.show(
      { tool: 'search_places', data: { rows } },
      { appendSearch: true },
    );
    assert.equal(calls, 2, 'duplicate groups do not request details again');
    h.click('first');
    h.click('second');
    assert.equal(pending.get('first').signal.aborted, false);
    pending.get('first').resolve({ place: rows[0], sources: {} });
    await new Promise((done) => setImmediate(done));
    assert.equal(h.shown().id, 'chat-places:second');
    h.close();
    pending.get('second').resolve({ place: rows[1], sources: {} });
    await new Promise((done) => setImmediate(done));
    assert.equal(h.shown(), null);
    assert.ok(
      getContextStore().entities.get('chat-places:second').properties
        .transport_context,
    );
  } finally {
    h.destroy();
  }
});

test('airport travel facts and complete airline lists are ready before click, including zero daily flights', async () => {
  let calls = 0;
  const airport = {
    id: 'travel-airport',
    name: 'Example Airport',
    lat: 30,
    lon: 78,
    type: 'airport',
  };
  const activity = {
    status: 'ok',
    date: '2026-12-06',
    time_zone: 'Asia/Kolkata',
    scheduled_departures: 12,
    scheduled_arrivals: 0,
    service: 'international',
    carriers: Array.from({ length: 20 }, (_, index) => ({
      name: `Airline ${index}`,
      code: String(index),
    })),
    destinations: [{ code: 'LHR', name: 'Heathrow' }],
    limitation: 'Scheduled flights, not completed movements.',
  };
  const h = transportHarness(async () => {
    calls++;
    return {
      place: airport,
      kind: 'airport',
      sources: { google: { status: 'ok' }, cirium: activity },
    };
  });
  try {
    h.places.show({ tool: 'search_places', data: { rows: [airport] } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.shown(), null);
    h.click(airport.id);
    const card = describeEntity(null, h.shown());
    assert.equal(
      card.facts.find((fact) => fact.field === 'scheduled_departures').value,
      '12',
    );
    assert.equal(
      card.facts.find((fact) => fact.field === 'scheduled_arrivals').value,
      '0',
    );
    assert.match(
      card.facts.find((fact) => fact.field === 'schedule_date').value,
      /2026-12-06/,
    );
    assert.equal(card.transportContext.sources.cirium.carriers.length, 20);
    assert.equal(calls, 1);
    assert.match(card.description, /not completed/);
  } finally {
    h.destroy();
  }
});

test('replacing a search cancels every background request and rejects late results', async () => {
  const pending = [];
  const rows = ['first', 'second'].map((id) => ({
    id,
    name: id,
    lat: 28.6,
    lon: 77.2,
    type: 'airport',
  }));
  const h = transportHarness(
    (id, { signal }) =>
      new Promise((resolve) => {
        pending.push({ id, signal, resolve });
      }),
  );
  try {
    h.places.show({ tool: 'search_places', data: { rows } });
    h.places.show({ tool: 'search_places', data: { rows: [] } });
    for (const request of pending) {
      assert.equal(request.signal.aborted, true);
      request.resolve({
        place: rows.find((row) => row.id === request.id),
        sources: {},
      });
    }
    await new Promise((done) => setImmediate(done));
    assert.equal(getContextStore().entities.size, 0);
    assert.equal(h.shown(), null);
  } finally {
    h.destroy();
  }
});

test('transport retrieval errors are visible and clear-all cancels pending enrichment without restoring pins', async () => {
  let resolve,
    calls = 0,
    pendingSignal;
  const h = transportHarness(async (id, { signal }) => {
    if (++calls === 1) throw new Error('Google is unavailable');
    pendingSignal = signal;
    return new Promise((done) => {
      resolve = done;
    });
  });
  const airport = {
    id: 'airport',
    name: 'Delhi Airport',
    lat: 28.55,
    lon: 77.1,
    type: 'airport',
  };
  try {
    h.places.show({ tool: 'search_places', data: { rows: [airport] } });
    h.click('airport');
    await new Promise((done) => setImmediate(done));
    assert.match(
      describeEntity(null, h.shown()).description,
      /Transport details unavailable: Google is unavailable/,
    );
    h.click('airport');
    assert.equal(calls, 1, 'clicking an unavailable card does not retry');
    h.places.show({ tool: 'search_places', data: { rows: [airport] } });
    assert.equal(calls, 2, 'a fresh search retries in the background');
    h.places.clearDrawings();
    assert.equal(pendingSignal.aborted, true);
    assert.equal(h.icons.size, 0);
    resolve({ place: airport, sources: {} });
    await new Promise((done) => setImmediate(done));
    assert.equal(getContextStore().entities.size, 0);
    assert.equal(h.shown(), null);
  } finally {
    h.destroy();
  }
});

test('chat pins frame results without changing tilt and open Context with source facts', () => {
  const previous = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  let click;
  let shown;
  let flight;
  let disposed = false;
  let items = [];
  let routeItems = [];
  let drawingFills = [];
  let mapData;
  const viewer = {};
  let chatTop = 850;
  const pose = { pitch: -1.2, heading: 0.4, fovy: 1, aspectRatio: 1.5 };
  const markers = {
    clear: () => {
      items = [];
    },
    upsert: (next) => {
      items = next;
    },
    set() {},
    dispose: () => {
      disposed = true;
    },
  };
  bindRenderer(viewer, {
    canvas: {
      getBoundingClientRect: () => ({ top: 0, height: 1000 }),
      ownerDocument: {
        getElementById: () => ({
          hidden: false,
          getBoundingClientRect: () => ({ top: chatTop }),
        }),
      },
    },
    draw: {
      icons: () => markers,
      lines: () => ({
        set() {},
        clear: () => {
          routeItems = [];
        },
        upsert: (next) => {
          routeItems = next;
        },
        dispose() {},
      }),
      shapes: () => ({
        set: (items) => {
          drawingFills = items;
        },
        dispose() {},
      }),
    },
    frame: { requestRender() {} },
    camera: {
      pose: () => ({ ...pose }),
      setView: ({ orientation }) => Object.assign(pose, orientation),
      flyToBounds: (bounds, options) => {
        flight = { bounds, options };
      },
    },
  });
  const places = createChatPlaces({
    viewer,
    onDrawingChange: (state) => {
      mapData = state;
    },
    contextCard: {
      show: (identity) => {
        shown = identity;
      },
      clear() {},
    },
    input: () => ({
      onClick: (handler) => {
        click = handler;
        return () => {};
      },
    }),
  });
  try {
    places.show({
      tool: 'search_places',
      data: {
        rows: [
          {
            id: 'hotel',
            name: 'Mountain Hotel',
            address: 'Mukteshwar, India',
            type: 'resort_hotel',
            lat: 29.47,
            lon: 79.65,
            distance_m: 200,
          },
          {
            id: 'other',
            name: 'Second Hotel',
            address: 'India',
            lat: 29.48,
            lon: 79.66,
          },
        ],
      },
    });
    assert.equal(items.length, 2);
    assert.equal(
      mapData.count,
      2,
      'search pins enable clearing without draw_map',
    );
    assert.equal(flight.options.offset.pitch, -1.2);
    assert.equal(flight.options.offset.heading, 0.4);
    pose.pitch = -1.2004;
    flight.options.onComplete();
    assert.equal(
      pose.pitch,
      -1.2,
      'arrival corrects target-relative pitch drift',
    );
    assert.ok(flight.bounds.radius > 100);
    const originalRange = flight.options.offset.range;
    chatTop = 650;
    places.show({
      tool: 'search_places',
      data: {
        rows: [
          {
            id: 'hotel',
            name: 'Mountain Hotel',
            address: 'Mukteshwar, India',
            type: 'resort_hotel',
            lat: 29.47,
            lon: 79.65,
          },
          { id: 'other', name: 'Second Hotel', lat: 29.48, lon: 79.66 },
        ],
      },
    });
    assert.ok(flight.options.offset.range > originalRange);
    const angularRadius = Math.asin(
      flight.bounds.radius / flight.options.offset.range,
    );
    const lowestPin =
      500 + (Math.tan(angularRadius) / Math.tan(pose.fovy / 2)) * 500;
    assert.ok(
      lowestPin <= chatTop - 56,
      'pins fit above the visible chat controls',
    );
    assert.equal(findPickOwner(items[0].id), 'chat-places');
    click({ topHit: { id: items[0].id }, gesture: { travelPx: 20 } });
    assert.equal(shown, undefined, 'dragging does not select');
    click({ topHit: { id: items[0].id }, gesture: { travelPx: 0 } });
    const card = describeEntity(null, shown);
    assert.equal(card.title, 'Mountain Hotel');
    assert.equal(card.source, 'Google Places');
    assert.ok(card.facts.some((fact) => fact.value === 'Mukteshwar, India'));
    assert.ok(card.facts.some((fact) => fact.value === 'resort hotel'));
    places.show({
      tool: 'plan_route',
      data: {
        path_lon_lat: [
          [79.64, 29.46],
          [79.645, 29.465],
          [79.65, 29.47],
        ],
      },
    });
    assert.equal(
      routeItems[0].positions.length,
      3,
      'actual route geometry is drawn',
    );
    assert.equal(routeItems[0].mode, 'draped');
    assert.equal(items.length, 2, 'directions retain the original hotel pins');
    assert.equal(mapData.count, 3, 'the route counts alongside search pins');
    assert.equal(flight.options.offset.pitch, -1.2);
    const beforeEnrichmentFlight = flight;
    places.show({
      tool: 'get_transport_details',
      data: {
        place: {
          id: 'hotel',
          name: 'Mountain Hotel',
          lat: 29.47,
          lon: 79.65,
          website: 'https://example.com/',
        },
        sources: {
          google: { status: 'ok' },
          ourairports: {
            status: 'ok',
            icao: 'TEST',
            runways: [
              {
                designators: '09/27',
                length_m: 2000,
                width_m: 45,
                surface: 'asphalt',
              },
            ],
          },
        },
      },
    });
    const enriched = describeEntity(null, shown);
    assert.ok(enriched.facts.some((fact) => /2000 x 45 m/.test(fact.value)));
    assert.ok(enriched.facts.some((fact) => /unverified/.test(fact.value)));
    assert.ok(
      enriched.facts.some((fact) => /ourairports: ok/.test(fact.value)),
    );
    assert.equal(items.length, 2, 'details retain all search pins');
    assert.equal(routeItems.length, 1, 'details retain directions');
    assert.equal(
      flight,
      beforeEnrichmentFlight,
      'details do not reframe the camera',
    );
    assert.equal(pose.pitch, -1.2);
    places.show({
      tool: 'get_transport_details',
      data: { place: { id: 'missing', lat: 30, lon: 78 }, sources: {} },
    });
    assert.equal(
      getContextStore().entities.size,
      2,
      'enriching an older absent pin does not replace the current search',
    );
    assert.throws(
      () =>
        places.show({
          tool: 'plan_route',
          data: {
            path_lon_lat: [
              [0, 0],
              [300, 91],
            ],
          },
        }),
      /Invalid map route/,
    );
    places.show({
      tool: 'draw_map',
      data: {
        action: 'upsert',
        shapes: [
          {
            id: 'isolated',
            type: 'circle',
            center: { lat: 31, lon: 77 },
            radius_m: 200000,
          },
        ],
      },
    });
    assert.equal(
      mapData.count,
      4,
      'drawings, search pins and routes are combined',
    );
    places.clearDrawings();
    assert.equal(drawingFills.length, 0);
    assert.equal(items.length, 0, 'clearing drawings also clears search pins');
    assert.equal(
      routeItems.length,
      0,
      'clearing drawings also clears directions',
    );
    assert.equal(getContextStore().entities.size, 0);
    assert.equal(mapData.count, 0);
    places.show({ tool: 'search_places', data: { rows: [] } });
    assert.equal(routeItems.length, 0, 'a fresh search clears an older route');
    assert.equal(items.length, 0);
    places.show({
      tool: 'draw_map',
      data: {
        action: 'upsert',
        requires_browser_render: true,
        shapes: [
          {
            id: 'buffer',
            type: 'circle',
            center: { lat: 31, lon: 77 },
            radius_m: 200000,
          },
        ],
      },
    });
    assert.equal(drawingFills.length, 1);
    assert.equal(flight.options.offset.pitch, -1.2);
    places.show({ tool: 'search_places', data: { rows: [] } });
    assert.equal(
      drawingFills.length,
      1,
      'a fresh search does not clear MCP drawings',
    );
    assert.equal(mapData.count, 1, 'remaining drawings keep clearing enabled');
    places.show({
      tool: 'draw_map',
      data: { action: 'remove', ids: ['buffer'] },
    });
    assert.equal(
      mapData.count,
      0,
      'removing the last drawing disables clearing',
    );
    places.show({
      tool: 'plan_route',
      data: {
        path_lon_lat: [
          [79.64, 29.46],
          [79.65, 29.47],
        ],
      },
    });
    assert.equal(mapData.count, 1, 'a route without pins enables clearing');
    places.clearDrawings();
    assert.equal(mapData.count, 0);
    assert.equal(routeItems.length, 0);
    assert.equal(getContextStore().entities.size, 0);
    assert.throws(
      () =>
        places.show({
          tool: 'search_places',
          data: { rows: [{ name: 'Invalid', lat: 200, lon: 0 }] },
        }),
      /Invalid map place/,
    );
  } finally {
    places.destroy();
    globalThis.window = previous;
  }
  assert.equal(disposed, true);
  assert.equal(findPickOwner('chat-places:hotel'), null);
});

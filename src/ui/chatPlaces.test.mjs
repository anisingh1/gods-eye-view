import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatPlaces } from './chatPlaces.js';
import { bindRenderer } from '../render/rendererOf.js';
import { describeEntity } from '../data/entityContext.js';
import { getContextStore } from '../data/contextStore.js';
import { findPickOwner } from '../data/pickRegistry.js';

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
    assert.equal(flight.options.offset.pitch, -1.2);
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
    places.clearDrawings();
    assert.equal(drawingFills.length, 0);
    assert.equal(items.length, 2, 'clearing drawings keeps search pins');
    assert.equal(routeItems.length, 1, 'clearing drawings keeps directions');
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

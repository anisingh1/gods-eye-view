import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia } from 'pinia';
import { createContextCardOpener, useEntityCardStore } from './entityCard.js';
import { registerEntityContext } from '../../data/contextStore.js';

test('background updates refresh a stored Context without selecting again or reopening a cleared card', (t) => {
  const previous = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  const pinia = createPinia();
  const store = useEntityCardStore(pinia);
  let opened = 0;
  store.connect({
    openPanel() {
      opened++;
    },
  });
  t.after(() => {
    store.clear();
    globalThis.window = previous;
  });
  const carrier = {};
  const metadata = {
    id: 'chat-places:airport',
    layerId: 'chat-places',
    label: 'Airport',
    latitude: 28.6,
    longitude: 77.2,
    properties: { description: 'Loading' },
  };
  registerEntityContext(carrier, metadata);
  const opener = createContextCardOpener(pinia);
  opener.show({ layerId: 'chat-places', id: metadata.id });
  const generation = opener.generation();
  registerEntityContext(carrier, { ...metadata, properties: { icao: 'VIDP' } });
  opener.refresh();
  assert.ok(
    store.card.facts.some(
      (fact) => fact.field === 'icao' && fact.value === 'VIDP',
    ),
  );
  assert.equal(opener.generation(), generation);
  assert.equal(opened, 1);
  store.clear();
  opener.refresh();
  assert.equal(store.card, null);
  assert.equal(opened, 1);
});

/**
 * A vehicles layer whose one vehicle can leave its feed, and a shell that
 * records what the card asks of it.
 */
function setup({ found = true } = {}) {
  const vehicle = {
    id: 'vehicle-1',
    name: 'Route 1',
    lat: 1,
    lon: 10,
    reference: 'vehicle:vehicle-1',
  };
  let inFeed = true;
  const asked = [];
  const module = {
    getAnalystRecords: () => (inFeed ? [{ ...vehicle }] : []),
    referenceOf: (id) =>
      id === 'vehicle-1' && inFeed ? vehicle.reference : null,
    async locate(id, { reference }) {
      asked.push({ id, reference });
      return found
        ? {
            status: 'found',
            lat: 5,
            lon: 50,
            altitudeM: null,
            observedAtMs: 1_000,
            atMs: 61_000,
          }
        : { status: 'none' };
    },
  };
  const dataManager = {
    isEnabled: () => true,
    layers: new Map([['transit', { module }]]),
    getAll: () => [],
  };
  const shell = {
    flown: [],
    visible: true,
    dataManager: () => dataManager,
    openPanel() {},
    flyTo(card) {
      shell.flown.push([card.lat, card.lon]);
    },
    onScreen: (card) => shell.following === card.key || shell.visible,
  };
  const store = useEntityCardStore(createPinia());
  store.connect(shell);
  return {
    store,
    shell,
    asked,
    leave: () => (inFeed = false),
    come: () => (inFeed = true),
  };
}

test('a vehicle out of its feed is looked up, shown where it was and flown to', async (t) => {
  const { store, shell, asked, leave, come } = setup();
  t.after(() => store.clear());
  assert.equal(store.select({ layerId: 'transit', id: 'vehicle-1' }), true);
  assert.equal(store.away, false, 'on screen and in its feed');

  leave();
  store.refresh();
  assert.equal(store.lost, true);
  assert.equal(store.away, true, 'out of its feed: the card offers to find it');

  await store.locate();
  assert.deepEqual(
    asked,
    [{ id: 'vehicle-1', reference: 'vehicle:vehicle-1' }],
    'by the reference it had',
  );
  assert.equal(store.card.lat, 5);
  assert.equal(store.card.lon, 50);
  assert.deepEqual(shell.flown, [[5, 50]]);
  assert.equal(store.located.observedAtMs, 1_000);
  assert.equal(store.finding, 'idle');

  come();
  store.refresh();
  assert.equal(store.lost, false, 'back in its feed');
  assert.equal(store.located, null);
  assert.equal(store.finding, 'idle');
});

test('a vehicle with no reading at the time says so and stays put', async (t) => {
  const { store, shell, leave } = setup({ found: false });
  t.after(() => store.clear());
  store.select({ layerId: 'transit', id: 'vehicle-1' });
  leave();
  store.refresh();
  await store.locate();
  assert.equal(store.finding, 'none');
  assert.deepEqual(shell.flown, [], 'the camera stays');
  assert.equal(store.card.lat, 1, 'the card keeps its last reading');
});

test('an item in its feed but off screen is flown to without a lookup', async (t) => {
  const { store, shell, asked } = setup();
  t.after(() => store.clear());
  store.select({ layerId: 'transit', id: 'vehicle-1' });
  shell.visible = false;
  store.refresh();
  assert.equal(store.away, true, 'off screen');
  await store.locate();
  assert.deepEqual(asked, []);
  assert.deepEqual(shell.flown, [[1, 10]]);
});

test('an item the camera follows is never away, wherever its last reading is', (t) => {
  const { store, shell } = setup();
  t.after(() => store.clear());
  store.select({ layerId: 'transit', id: 'vehicle-1' });
  shell.visible = false;
  shell.following = store.card.key;
  store.refresh();
  assert.equal(store.away, false);
});

test('a lookup still running when the item comes back is dropped', async (t) => {
  const { store, shell, leave, come } = setup();
  t.after(() => store.clear());
  store.select({ layerId: 'transit', id: 'vehicle-1' });
  leave();
  store.refresh();
  const pending = store.locate();
  come();
  store.refresh();
  await pending;
  assert.equal(store.lost, false);
  assert.equal(store.located, null, 'no old reading on a live card');
  assert.equal(store.card.lat, 1, 'the card keeps its live position');
  assert.deepEqual(shell.flown, [], 'the camera stays');
});

test('Fly to and Ask read the current retained infrastructure record by id', (t) => {
  const store = useEntityCardStore(createPinia());
  t.after(() => store.clear());
  const mount = { id: 'dam-a', name: 'Dam A', lat: 49, lon: -123 };
  let open = true;
  const actions = [];
  const module = {
    getAnalystRecords: () => [{ ...mount }],
  };
  store.connect({
    isOpen: () => open,
    dataManager: () => ({
      layers: new Map([['local-dams', { module }]]),
      getAll: () => [],
    }),
    flyTo: (card) => actions.push([card.identity.id, card.lat, card.lon]),
    ask: (card) => actions.push([card.identity.id, card.lat, card.lon]),
  });
  assert.ok(
    store.select({
      layerId: 'local-dams',
      id: 'dam-a',
      label: mount.name,
      lat: 49,
      lon: -123,
    }),
  );
  mount.lat = 49.001;
  store.flyTo();
  open = false; // The Omnibar can act on this card after the panel closes.
  mount.lon = -123.002;
  store.ask();
  assert.deepEqual(actions, [
    ['dam-a', 49.001, -123],
    ['dam-a', 49.001, -123.002],
  ]);
  open = true;
  mount.lat = 49.003;
  store.refresh();
  assert.equal(store.card.lat, 49.003);
});

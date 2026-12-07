import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatLocations } from './chatLocations.js';

const hotel = {
  id: 'star',
  name: 'Hotel Star Villa',
  lat: 28.642178,
  lon: 77.217754,
};
const remember = (locations, rows = [hotel]) =>
  locations.remember({ tool: 'search_places', data: { rows } });

test('a follow-up typo resolves the previous hotel coordinates, never a global namesake', async () => {
  const locations = createChatLocations();
  remember(locations);
  const place = await locations.resolve({ place: 'Hotel Star Vills' });
  assert.equal(place.id, hotel.id);
  assert.equal(place.lat, hotel.lat);
  assert.equal(place.lon, hotel.lon);
  remember(locations, [{ ...hotel, id: 'other', name: 'Another hotel' }]);
  await assert.rejects(
    locations.resolve({ place: 'Hotel Star Vills' }),
    /No matching place/,
  );
});

test('ambiguous saved hotel names require a choice, not a guessed destination', async () => {
  const locations = createChatLocations();
  remember(locations, [
    hotel,
    { ...hotel, id: 'other', name: 'Hotel Star Villo' },
  ]);
  await assert.rejects(
    locations.resolve({ place: 'Hotel Star Vills' }),
    /Several previous/,
  );
  assert.equal((await locations.resolve({ place: 'star' })).id, 'star');
});

test('current location requests permissioned fresh GPS and never uses a map position', async () => {
  let requests = 0;
  const locations = createChatLocations({
    geolocation: {
      getCurrentPosition(resolve, _reject, options) {
        requests++;
        assert.deepEqual(options, {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15000,
        });
        resolve({
          coords: { latitude: 28.63, longitude: 77.21, accuracy: 18 },
        });
      },
    },
  });
  remember(locations);
  assert.deepEqual(await locations.resolve({ place: 'current_location' }), {
    ok: true,
    source: 'device geolocation',
    lat: 28.63,
    lon: 77.21,
    accuracy_m: 18,
  });
  assert.equal(requests, 1);
});

test('denied permission and cancelled GPS requests cannot become guessed origins', async () => {
  const locations = createChatLocations({
    geolocation: {
      getCurrentPosition(_resolve, reject) {
        reject({ code: 1 });
      },
    },
  });
  await assert.rejects(
    locations.resolve({ place: 'my current location' }),
    /Location access denied/,
  );
  let finish;
  const waiting = createChatLocations({
    geolocation: {
      getCurrentPosition(resolve) {
        finish = resolve;
      },
    },
  });
  const owner = new AbortController();
  const request = waiting.resolve(
    { place: 'current_location' },
    { signal: owner.signal },
  );
  owner.abort();
  await assert.rejects(request, { name: 'AbortError' });
  finish({ coords: { latitude: 28.63, longitude: 77.21 } });
  waiting.clear();
  assert.deepEqual(waiting.context(), []);
});

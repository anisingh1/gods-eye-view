import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SDR_DEVICE_STORAGE_KEY,
  createRememberingWebUsb,
  createSdrDeviceMemory,
  sameSdrDevice,
  selectAuthorizedSdrDevice,
} from './usbDevices.js';
import { memoryStorage } from '../testSupport/memoryStorage.mjs';

const RTL_FILTERS = [
  { vendorId: 0x0bda, productId: 0x2832 },
  { vendorId: 0x0bda, productId: 0x2838 },
];

// A FlyCatcher enumerates as two RTL2832U devices that may share a serial.
const flyCatcherUat = {
  vendorId: 0x0bda,
  productId: 0x2838,
  productName: 'FlyCatcher_UAT',
  serialNumber: '00000001',
};
const flyCatcherAdsb = {
  vendorId: 0x0bda,
  productId: 0x2838,
  productName: 'FlyCatcher_ADS_B',
  serialNumber: '00000001',
};
const genericDongle = {
  vendorId: 0x0bda,
  productId: 0x2838,
  productName: 'RTL2838UHIDIR',
  serialNumber: '00000001',
};
const unrelated = { vendorId: 0x1234, productId: 0x5678, productName: 'Other' };

test('FM avoids filtered channels, and nothing matches unrelated devices', () => {
  assert.equal(
    selectAuthorizedSdrDevice([flyCatcherAdsb, flyCatcherUat, genericDongle], {
      filters: RTL_FILTERS,
    }),
    genericDongle,
  );
  assert.equal(
    selectAuthorizedSdrDevice([unrelated], {
      filters: RTL_FILTERS,
    }),
    null,
  );
  assert.equal(selectAuthorizedSdrDevice([]), null);
});

test('a remembered device wins, matched by the full identity rather than serial alone', () => {
  const devices = [flyCatcherAdsb, flyCatcherUat];
  assert.equal(
    selectAuthorizedSdrDevice(devices, {
      filters: RTL_FILTERS,
      remembered: { ...flyCatcherUat },
    }),
    flyCatcherUat,
    'an explicit earlier choice is honored',
  );
  assert.equal(sameSdrDevice(flyCatcherAdsb, flyCatcherUat), false);
  assert.equal(sameSdrDevice(flyCatcherAdsb, { ...flyCatcherAdsb }), true);
  assert.equal(
    selectAuthorizedSdrDevice(devices, {
      filters: RTL_FILTERS,
      remembered: { ...flyCatcherAdsb, serialNumber: 'unplugged' },
    }),
    flyCatcherAdsb,
    'an absent remembered device falls back to the first matching channel',
  );
});

test('FM device memory migrates existing preferences and tolerates unavailable storage', () => {
  const storage = memoryStorage({
    [SDR_DEVICE_STORAGE_KEY]: JSON.stringify({
      fm: genericDongle,
      adsb: flyCatcherAdsb,
    }),
  });
  const memory = createSdrDeviceMemory(storage);
  assert.deepEqual(memory.get(), genericDongle);
  memory.set(flyCatcherUat);
  assert.deepEqual(memory.get(), flyCatcherUat);
  assert.deepEqual(JSON.parse(storage.values.get(SDR_DEVICE_STORAGE_KEY)), {
    fm: flyCatcherUat,
  });
  const blocked = createSdrDeviceMemory({
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  });
  assert.equal(blocked.get(), null);
  assert.doesNotThrow(() => blocked.set(genericDongle));
});

test('the WebUSB wrapper reuses the remembered channel without the picker', async () => {
  const memory = createSdrDeviceMemory(memoryStorage());
  memory.set(flyCatcherUat);
  let pickerCalls = 0;
  const selected = [];
  const webUsb = createRememberingWebUsb(
    {
      async getDevices() {
        return [flyCatcherUat, flyCatcherAdsb];
      },
      async requestDevice() {
        pickerCalls += 1;
        return null;
      },
    },
    {
      memory,
      onSelected: (device) => selected.push(device),
    },
  );
  assert.equal(
    await webUsb.requestDevice({ filters: RTL_FILTERS }),
    flyCatcherUat,
  );
  assert.equal(pickerCalls, 0);
  assert.deepEqual(selected, [flyCatcherUat]);
});

test('CHANGE DEVICE forces the picker once and remembers the FM choice', async () => {
  const memory = createSdrDeviceMemory(memoryStorage());
  memory.set(flyCatcherAdsb);
  let force = true;
  let pickerCalls = 0;
  const webUsb = createRememberingWebUsb(
    {
      async getDevices() {
        return [flyCatcherUat, flyCatcherAdsb];
      },
      async requestDevice() {
        pickerCalls += 1;
        return flyCatcherUat;
      },
    },
    {
      memory,
      consumeForcePicker: () => {
        const value = force;
        force = false;
        return value;
      },
    },
  );
  assert.equal(
    await webUsb.requestDevice({ filters: RTL_FILTERS }),
    flyCatcherUat,
  );
  assert.equal(pickerCalls, 1);
  assert.deepEqual(memory.get(), flyCatcherUat);
  assert.equal(
    await webUsb.requestDevice({ filters: RTL_FILTERS }),
    flyCatcherUat,
  );
  assert.equal(pickerCalls, 1, 'the next connection reuses the new choice');
});

test('automatic selection is not remembered, so a fallback never becomes sticky', async () => {
  const memory = createSdrDeviceMemory(memoryStorage());
  const webUsb = createRememberingWebUsb(
    {
      async getDevices() {
        return [flyCatcherUat];
      },
      async requestDevice() {
        throw new Error('picker should not open');
      },
    },
    { memory },
  );
  assert.equal(
    await webUsb.requestDevice({ filters: RTL_FILTERS }),
    flyCatcherUat,
  );
  assert.equal(memory.get(), null);
});

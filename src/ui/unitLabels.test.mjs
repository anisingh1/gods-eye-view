import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from '../i18n/index.js';
import {
  formatQuantity,
  formatScaleLabel,
  scaleTicks,
  unitLabel,
} from './unitLabels.js';

test('ramp ticks preserve nonlinear stops and explicit color positions', () => {
  assert.deepEqual(
    scaleTicks([
      { label: '0' },
      { label: '5' },
      { label: '15' },
      { label: '50' },
      { label: '90' },
      { label: '140+' },
    ]),
    [
      { label: '0', at: 0 },
      { label: '5', at: 0.2 },
      { label: '15', at: 0.4 },
      { label: '50', at: 0.6 },
      { label: '90', at: 0.8 },
      { label: '140+', at: 1 },
    ],
  );
  assert.deepEqual(
    scaleTicks([
      { label: '0', at: 0 },
      { label: '20', at: 0.25 },
      { label: '100+', at: 1 },
    ]),
    [
      { label: '0', at: 0 },
      { label: '20', at: 0.25 },
      { label: '100+', at: 1 },
    ],
  );
});

test('dense ramps have seven evenly positioned labels interpolated from their own scale', () => {
  const temperature = scaleTicks(
    Array.from({ length: 10 }, (_, i) => ({
      label: `${-40 + i * 10}${i === 9 ? '+' : ''}`,
    })),
  );
  assert.deepEqual(
    temperature.map((tick) => tick.label),
    ['-40', '-25', '-10', '5', '20', '35', '50+'],
  );
  assert.deepEqual(
    temperature.map((tick) => tick.at),
    Array.from({ length: 7 }, (_, i) => i / 6),
  );
  const nonlinear = scaleTicks(
    Array.from({ length: 13 }, (_, i) => ({
      label: String(i ** 2 / 1000),
    })),
  );
  assert.deepEqual(
    nonlinear.map((tick) => tick.label),
    ['0', '0.004', '0.016', '0.036', '0.064', '0.1', '0.144'],
  );
});

test('English readings and scales read exactly as the unit ids', () => {
  setLocale('en');
  assert.equal(unitLabel('km/h'), 'km/h');
  assert.equal(unitLabel('°C'), '°C');
  assert.equal(unitLabel('dBZ'), 'dBZ');
  assert.equal(unitLabel(''), '');
  assert.equal(formatQuantity(95, 'kt'), '95 kt');
  assert.equal(formatQuantity(1006, 'hPa'), '1006 hPa');
  assert.equal(
    formatQuantity(22, 'km/h', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    '22.0 km/h',
  );
  assert.deepEqual(
    ['0.1', '-40', '1050+', '300+', 'Calm'].map(formatScaleLabel),
    ['0.1', '-40', '1050+', '300+', 'Calm'],
  );
});

test('other languages get their decimal separator and no digit grouping', () => {
  try {
    setLocale('ru');
    assert.match(
      formatQuantity(22, 'km/h', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
      /^22,0 \S+$/,
    );
    assert.match(formatQuantity(1050, 'hPa'), /^1050 /);
    assert.deepEqual(['0.1', '-40', '1050+'].map(formatScaleLabel), [
      '0,1',
      '-40',
      '1050+',
    ]);
  } finally {
    setLocale('en');
  }
});

test('Japanese unit words follow the number directly; symbols keep the space', () => {
  try {
    setLocale('ja');
    assert.equal(formatQuantity(5, 'min'), '5分');
    assert.equal(formatQuantity(1, 'h'), '1時間');
    assert.equal(formatQuantity(95, 'kt'), '95\u00a0kt');
  } finally {
    setLocale('en');
  }
});

import '@jtarrio/signals/demod/demodulator.js';
import { getDemod, getMode } from '@jtarrio/signals/demod/modes.js';
import { analyzeSpectrum } from './spectrum.js';

let sampleRate = 2_048_000;
let demodulator = null;
let blockCount = 0;
let tune = 0;

function configure(nextSampleRate) {
  sampleRate = Number(nextSampleRate) || 2_048_000;
  blockCount = 0;
  demodulator = getDemod(sampleRate, 48_000, {
    ...getMode('WBFM'),
    stereo: false,
  });
}

function normalizedIq(buffer) {
  const bytes = new Uint8Array(buffer);
  const length = Math.floor(bytes.length / 2);
  const i = new Float32Array(length);
  const q = new Float32Array(length);
  let power = 0;
  for (let index = 0; index < length; index += 1) {
    i[index] = (bytes[index * 2] - 127.5) / 128;
    q[index] = (bytes[index * 2 + 1] - 127.5) / 128;
    power += i[index] * i[index] + q[index] * q[index];
  }
  return {
    i,
    q,
    iqLevelDbfs: 10 * Math.log10(Math.max(power / Math.max(length, 1), 1e-12)),
  };
}

function audioLevel(samples) {
  let power = 0;
  for (const sample of samples) power += sample * sample;
  return (
    20 *
    Math.log10(Math.max(Math.sqrt(power / Math.max(samples.length, 1)), 1e-12))
  );
}

/**
 * Every samples message the controller numbered is acknowledged once, after
 * any decoder output, whatever this worker did with it (FM, nothing,
 * or an error, which still reaches onerror). The controller bounds unacked
 * work, so an acknowledgement must never depend on producing output.
 */
self.onmessage = (event) => {
  const message = event.data || {};
  if (message.type !== 'samples' || !Number.isSafeInteger(message.id)) {
    handleMessage(message);
    return;
  }
  try {
    handleMessage(message);
  } finally {
    self.postMessage({ type: 'ack', id: message.id });
  }
};

function handleMessage(message) {
  if (message.type === 'configure') {
    if (Number.isSafeInteger(message.tune)) tune = message.tune;
    configure(message.sampleRate);
    return;
  }
  if (message.type === 'reset') {
    blockCount = 0;
    tune = message.tune;
    configure(sampleRate);
    return;
  }
  if (message.type !== 'samples' || !(message.buffer instanceof ArrayBuffer))
    return;

  blockCount += 1;
  // Only seek reads spectra: skip the FFT and its transfer otherwise.
  const bins =
    message.spectrum === true && blockCount % 3 === 0
      ? analyzeSpectrum(message.buffer)
      : null;
  const { i, q, iqLevelDbfs } = normalizedIq(message.buffer);
  const decoded = demodulator.demodulate(i, q, 0);
  // The demodulator owns pooled output arrays. Transfer a copy so detaching
  // the message buffer cannot invalidate the pool used by the next block.
  const samples = new Float32Array(decoded.left);
  self.postMessage(
    {
      type: 'fm',
      samples,
      bins,
      tune,
      snr:
        Number.isFinite(decoded.snr) && decoded.snr > 0
          ? 10 * Math.log10(decoded.snr)
          : null,
      diagnostics:
        blockCount % 15 === 0
          ? {
              workerBlocks: blockCount,
              iqLevelDbfs,
              audioLevelDbfs: audioLevel(samples),
            }
          : null,
    },
    [samples.buffer, ...(bins ? [bins.buffer] : [])],
  );
}

configure(sampleRate);
// Module loaded and configured: the controller may start sending blocks.
self.postMessage({ type: 'ready' });

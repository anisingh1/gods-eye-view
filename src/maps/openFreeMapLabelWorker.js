import { phaseTiming } from '../sources/phaseTiming.js';

export function createMapLabelWorker({
  createWorker = () =>
    new Worker(new URL('./openFreeMapLabels.worker.js', import.meta.url), {
      type: 'module',
      name: 'map-labels',
    }),
} = {}) {
  let worker = null;
  let failure = null;
  let users = 0;
  let sequence = 0;
  const pending = new Map();
  const fail = (error) => {
    failure = error;
    for (const job of pending.values()) job.reject(error);
    worker?.terminate();
    worker = null;
  };
  const start = () => {
    if (failure) throw failure;
    if (worker) return worker;
    worker = createWorker();
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) {
        data.value?.close?.();
        return;
      }
      phaseTiming(
        `worker-${job.type}`,
        job.start,
        { workerMs: data.durationMs },
        'map-labels',
      );
      if (data.error)
        job.reject(
          Object.assign(new Error(data.error.message), {
            name: data.error.name,
          }),
        );
      else job.resolve(data.value);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      fail(new Error(event.message || 'OpenFreeMap worker failed'));
    };
    worker.onmessageerror = () =>
      fail(new Error('OpenFreeMap worker response could not be decoded'));
    return worker;
  };
  return {
    warm() {
      start();
    },
    retain() {
      users++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--users) return;
        fail(new DOMException('Map label source cleared', 'AbortError'));
        failure = null;
      };
    },
    run(type, payload, signal, transfer = []) {
      signal?.throwIfAborted();
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        let timer;
        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          pending.delete(id);
        };
        const abort = () => {
          worker?.postMessage({ type: 'cancel', id });
          cleanup();
          reject(signal.reason);
        };
        const job = {
          type,
          start: performance.now(),
          resolve(value) {
            cleanup();
            resolve(value);
          },
          reject(error) {
            cleanup();
            reject(error);
          },
        };
        pending.set(id, job);
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(
          () =>
            fail(
              new DOMException('OpenFreeMap worker timed out', 'TimeoutError'),
            ),
          30_000,
        );
        try {
          start().postMessage({ type, id, ...payload }, transfer);
        } catch (error) {
          fail(error);
        }
      });
    },
  };
}

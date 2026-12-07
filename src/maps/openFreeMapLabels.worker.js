import { decodeOpenFreeMapLabels } from './openFreeMapLabelGeometry.js';

const queue = [];
let scheduled = false;
function next() {
  const job = queue.shift();
  if (!job) {
    scheduled = false;
    return;
  }
  const start = performance.now();
  let value;
  try {
    if (job.type === 'decode')
      value = decodeOpenFreeMapLabels(job.bytes, job.z, job.x, job.y);
    else throw new Error('Unknown OpenFreeMap worker operation');
    self.postMessage({
      id: job.id,
      value,
      durationMs: performance.now() - start,
    });
  } catch (error) {
    value?.close?.();
    self.postMessage({
      id: job.id,
      error: { name: error.name, message: error.message },
    });
  }
  setTimeout(next, 0);
}
self.onmessage = ({ data }) => {
  if (data.type === 'cancel') {
    const index = queue.findIndex((job) => job.id === data.id);
    if (index >= 0) queue.splice(index, 1);
    return;
  }
  queue.push(data);
  if (!scheduled) {
    scheduled = true;
    setTimeout(next, 0);
  }
};

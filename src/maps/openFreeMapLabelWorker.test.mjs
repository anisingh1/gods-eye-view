import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapLabelWorker } from './openFreeMapLabelWorker.js';

function setup() {
  const sent = [];
  let terminated = 0;
  const worker = {
    postMessage: (message) => sent.push(message),
    terminate: () => terminated++,
  };
  const client = createMapLabelWorker({ createWorker: () => worker });
  return { client, worker, sent, terminated: () => terminated };
}

test('cancelled worker jobs reject promptly and close late image bitmaps', async () => {
  const { client, worker, sent } = setup();
  const release = client.retain();
  const controller = new AbortController();
  const work = client.run('paint', {}, controller.signal);
  const rejected = assert.rejects(work, { name: 'AbortError' });
  const id = sent[0].id;
  controller.abort();
  await rejected;
  assert.deepEqual(sent[1], { type: 'cancel', id });
  let closed = 0;
  worker.onmessage({
    data: {
      id,
      value: {
        close() {
          closed++;
        },
      },
    },
  });
  assert.equal(closed, 1);
  release();
});

test('worker errors reject all pending callers and last-owner release terminates once', async () => {
  const { client, worker, sent, terminated } = setup();
  const first = client.retain(),
    second = client.retain();
  const a = client.run('decode', {}),
    b = client.run('paint', {});
  const failures = [
    assert.rejects(a, /Worker crashed/),
    assert.rejects(b, /Worker crashed/),
  ];
  worker.onerror({ message: 'Worker crashed' });
  await Promise.all(failures);
  assert.equal(terminated(), 1);
  await assert.rejects(client.run('paint', {}), /Worker crashed/);
  assert.equal(sent.length, 2, 'a failed worker cannot accept new jobs');
  first();
  first();
  second();
  assert.equal(terminated(), 1);
});

test('one released owner does not terminate another active owner', async () => {
  const { client, worker, sent, terminated } = setup();
  const first = client.retain(),
    second = client.retain();
  const work = client.run('decode', {});
  first();
  assert.equal(terminated(), 0);
  worker.onmessage({
    data: { id: sent[0].id, value: { labels: ['Town'] }, durationMs: 1 },
  });
  assert.deepEqual(await work, { labels: ['Town'] });
  second();
  assert.equal(terminated(), 1);
});

test('a stalled worker times out pending work and is terminated', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, terminated } = setup();
  const release = client.retain();
  const pending = client.run('decode', {});
  const rejected = assert.rejects(pending, { name: 'TimeoutError' });
  t.mock.timers.tick(30_000);
  await rejected;
  assert.equal(terminated(), 1);
  release();
});

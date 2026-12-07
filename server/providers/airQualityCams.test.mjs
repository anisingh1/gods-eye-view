import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createCamsField } from './airQualityCams.js';
import { camsGribFixture } from './airQualityCamsFixtures.mjs';

const RUN = '2026-12-06T00:00:00.000Z';
const CONSTRAINTS =
  'https://object-store.os-api.ecmwf.int/cams-constraints.json';
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status });
const catalogue = (run) => ({
  extent: { temporal: { interval: [[null, run]] } },
  links: [{ rel: 'constraints', href: CONSTRAINTS }],
});
const availability = (run) => [
  {
    date: [
      `${new Date(Date.parse(run) - 86400_000).toISOString().slice(0, 10)}/${run.slice(0, 10)}`,
    ],
    time: [run.slice(11, 16)],
    type: ['forecast'],
    variable: ['particulate_matter_2.5um', 'particulate_matter_10um'],
    leadtime_hour: Array.from({ length: 9 }, (_, i) => String(i * 3)),
  },
];
async function waitFor(read, predicate) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(25);
  }
  assert.fail('Native forecast did not reach the expected state');
}
async function harness(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'gev-cams-test-'));
  const services = [];
  const requests = [];
  let run = RUN,
    status = 'successful';
  const fetchImpl = async (url, options = {}) => {
    requests.push([url, options]);
    assert.equal(options.redirect, 'error');
    if (url.includes('/catalogue/')) {
      assert.equal(options.headers?.['PRIVATE-TOKEN'], undefined);
      return json(catalogue(run));
    }
    if (url === CONSTRAINTS) {
      assert.equal(options.headers?.['PRIVATE-TOKEN'], undefined);
      return json(availability(run));
    }
    if (url.includes('/execution')) {
      assert.equal(options.headers['PRIVATE-TOKEN'], 'test-token');
      const { inputs } = JSON.parse(options.body);
      assert.deepEqual(inputs.variable, [
        'particulate_matter_2.5um',
        'particulate_matter_10um',
      ]);
      assert.deepEqual(inputs.leadtime_hour, [
        '0',
        '3',
        '6',
        '9',
        '12',
        '15',
        '18',
        '21',
        '24',
      ]);
      assert.equal(
        inputs.date,
        `${new Date(Date.parse(run) - 86400_000).toISOString().slice(0, 10)}/${run.slice(0, 10)}`,
      );
      assert.deepEqual(inputs.time, [run.slice(11, 16)]);
      return json({ jobID: 'fixture-job', status: 'accepted' }, 201);
    }
    if (url.endsWith('/results'))
      return json({
        asset: {
          value: {
            href: 'https://object-store.os-api.ecmwf.int/forecast.grib',
          },
        },
      });
    if (url.includes('/jobs/')) return json({ status });
    assert.equal(url, 'https://object-store.os-api.ecmwf.int/forecast.grib');
    assert.equal(options.headers, undefined);
    return new Response(camsGribFixture(run));
  };
  const create = (extra = {}) => {
    const service = createCamsField({
      root,
      token: () => 'test-token',
      fetchImpl,
      pollMs: 5,
      now: () => Date.parse(run) + 6 * 3600_000,
      ...options,
      ...extra,
    });
    services.push(service);
    return service;
  };
  t.after(async () => {
    await Promise.all(services.map((service) => service.close()));
    await rm(root, { recursive: true, force: true });
  });
  return {
    root,
    requests,
    fetchImpl,
    create,
    setStatus: (value) => {
      status = value;
    },
    setRun: (value) => {
      run = value;
    },
  };
}

test('native acquisition queues without holding manifest requests, publishes complete grids, and reuses the cached run after restart', async (t) => {
  const h = await harness(t);
  const source = h.create();
  assert.deepEqual(await source.getDirectory(), { issue: 'pending' });
  const ready = await waitFor(
    () => source.getDirectory(),
    (state) => Boolean(state.directory),
  );
  const manifest = JSON.parse(
    await readFile(path.join(ready.directory, 'manifest.json'), 'utf8'),
  );
  assert.deepEqual(manifest.availableFields, ['pm25', 'pm10', 'aqi']);
  assert.equal(manifest.global.width, 18);
  assert.equal(manifest.global.height, 10);
  for (const step of manifest.global.steps)
    for (const id of Object.keys(manifest.scale))
      assert.equal(
        (
          await readFile(
            path.join(
              ready.directory,
              'global',
              String(step).padStart(3, '0'),
              `${id}.u16`,
            ),
          )
        ).length,
        360,
      );
  const pm = await readFile(path.join(ready.directory, 'global/000/pm25.u16'));
  assert.equal(pm.readUInt16LE(0), 320);
  await source.close();
  const again = h.create();
  assert.equal((await again.getDirectory()).directory, ready.directory);
  await again.close();
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    1,
  );
  assert.ok(
    !(await readFile(path.join(h.root, 'job.json'), 'utf8')).includes(
      'test-token',
    ),
  );
});

test('published availability selects a current run when the catalogue extent is a day behind', async (t) => {
  const h = await harness(t);
  const source = h.create({
    fetchImpl: (url, options) =>
      url.includes('/catalogue/')
        ? Promise.resolve(json(catalogue('2026-12-05T00:00:00.000Z')))
        : h.fetchImpl(url, options),
  });
  await source.getDirectory();
  const ready = await waitFor(
    () => source.getDirectory(),
    (state) => Boolean(state.directory) || state.issue === 'unavailable',
  );
  assert.ok(
    ready.directory,
    'uses advertised forecasts instead of rejecting an expired catalogue date',
  );
  const manifest = JSON.parse(
    await readFile(path.join(ready.directory, 'manifest.json'), 'utf8'),
  );
  assert.equal(manifest.run, RUN);
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    1,
  );
});

for (const hour of ['00', '12']) {
  test(`availability date ranges select the latest published ${hour} UTC cycle without using future cycles`, async (t) => {
    const h = await harness(t);
    const run = RUN.replace('T00:', `T${hour}:`);
    h.setRun(run);
    const source = h.create({
      fetchImpl: (url, options) =>
        url === CONSTRAINTS
          ? Promise.resolve(
              json(
                availability(run).map((entry) => ({
                  ...entry,
                  time: ['00:00', '12:00'],
                })),
              ),
            )
          : h.fetchImpl(url, options),
    });
    await source.getDirectory();
    const ready = await waitFor(
      () => source.getDirectory(),
      (state) => Boolean(state.directory) || state.issue === 'unavailable',
    );
    assert.ok(ready.directory);
    const manifest = JSON.parse(
      await readFile(path.join(ready.directory, 'manifest.json'), 'utf8'),
    );
    assert.equal(manifest.run, run);
  });
}

test('unpublished cycles and missing preceding-day PM history do not submit retrieval jobs', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const h = await harness(t);
  for (const date of ['2026-12-07', '2026-12-06']) {
    const source = h.create({
      fetchImpl: (url, options) =>
        url === CONSTRAINTS
          ? Promise.resolve(
              json(
                availability(RUN).map((entry) => ({ ...entry, date: [date] })),
              ),
            )
          : h.fetchImpl(url, options),
    });
    await source.getDirectory();
    await waitFor(
      () => source.getDirectory(),
      (state) => state.issue === 'unavailable',
    );
    await source.close();
  }
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    0,
  );
});

test('an accepted ADS job resumes after shutdown without submitting another hours-long job', async (t) => {
  const h = await harness(t);
  h.setStatus('accepted');
  const first = h.create();
  await first.getDirectory();
  await waitFor(
    async () =>
      readFile(path.join(h.root, 'job.json'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      }),
    (text) => text.includes('fixture-job'),
  );
  await first.close();
  h.setStatus('successful');
  const second = h.create();
  await waitFor(
    () => second.getDirectory(),
    (state) => Boolean(state.directory),
  );
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    1,
  );
});

test('a catalogue rollover does not create another remote job while the previous job is queued', async (t) => {
  const h = await harness(t);
  h.setStatus('accepted');
  const first = h.create();
  await first.getDirectory();
  await waitFor(
    async () =>
      readFile(path.join(h.root, 'job.json'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      }),
    (text) => text.includes('fixture-job'),
  );
  await first.close();
  h.setRun('2026-12-07T00:00:00.000Z');
  const next = h.create();
  await next.getDirectory();
  await delay(50);
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    1,
  );
  h.setStatus('successful');
  await waitFor(
    () => next.getDirectory(),
    (state) => Boolean(state.directory),
  );
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    2,
  );
});

test('expired persisted ADS jobs are retired so a restart can obtain a fresh forecast', async (t) => {
  const h = await harness(t);
  h.setStatus('accepted');
  const first = h.create();
  await first.getDirectory();
  await waitFor(
    async () =>
      readFile(path.join(h.root, 'job.json'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      }),
    (text) => text.includes('fixture-job'),
  );
  await first.close();
  const expired = h.create({
    fetchImpl: (url, options) =>
      url.includes('/jobs/')
        ? Promise.resolve(json({ error: 'job expired' }, 404))
        : h.fetchImpl(url, options),
  });
  await expired.getDirectory();
  await waitFor(
    () => expired.getDirectory(),
    (state) => state.issue === 'unavailable',
  );
  await expired.close();
  assert.equal(
    JSON.parse(await readFile(path.join(h.root, 'job.json'), 'utf8')).jobID,
    null,
  );
  h.setStatus('successful');
  const fresh = h.create();
  await waitFor(
    () => fresh.getDirectory(),
    (state) => Boolean(state.directory),
  );
  assert.equal(
    h.requests.filter(([url]) => url.includes('/execution')).length,
    2,
  );
});

test('missing tokens cause no network requests; rejected tokens, dataset access and unsafe download hosts fail explicitly', async (t) => {
  const h = await harness(t);
  assert.deepEqual(await h.create({ token: () => '' }).getDirectory(), {
    issue: 'key_required',
  });
  assert.equal(h.requests.length, 0);
  for (const [status, expected] of [
    [401, 'authentication_failed'],
    [403, 'access_denied'],
    [403, 'terms_required'],
  ]) {
    const source = h.create({
      fetchImpl: async (url, options) =>
        url.includes('/catalogue/') || url === CONSTRAINTS
          ? h.fetchImpl(url, options)
          : json(
              {
                detail:
                  expected === 'terms_required'
                    ? 'required licences not accepted'
                    : 'test-token must never appear in logs',
              },
              status,
            ),
    });
    await source.getDirectory();
    await waitFor(
      () => source.getDirectory(),
      (state) => state.issue === expected,
    );
    await source.close();
  }
  let downloaded = false;
  const unsafe = h.create({
    fetchImpl: async (url, options) => {
      if (url.includes('/catalogue/') || url === CONSTRAINTS)
        return h.fetchImpl(url, options);
      if (url.includes('/execution')) return json({ jobID: 'unsafe-job' });
      if (url.endsWith('/results'))
        return json({
          asset: { value: { href: 'https://example.com/private' } },
        });
      if (url.includes('/jobs/')) return json({ status: 'successful' });
      downloaded = true;
      assert.fail('Untrusted download host was contacted');
    },
  });
  await unsafe.getDirectory();
  await waitFor(
    () => unsafe.getDirectory(),
    (state) => state.issue === 'unavailable',
  );
  assert.equal(downloaded, false);
});

test('refreshing native forecasts retains only the current and previous published run', async (t) => {
  const h = await harness(t);
  const source = h.create();
  for (let day = 0; day < 3; day++) {
    h.setRun(new Date(Date.parse(RUN) + day * 86400_000).toISOString());
    await waitFor(
      () => source.getDirectory(),
      (state) => Boolean(state.directory),
    );
    await waitFor(
      () => readdir(h.root),
      (names) =>
        names.filter((name) => name.startsWith('cams-run-')).length <= 2,
    );
  }
  assert.equal(
    (await readdir(h.root)).filter((name) => name.startsWith('cams-run-'))
      .length,
    2,
  );
});

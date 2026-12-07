import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { defaultSourceRoot } from './common/source-root.js';
import {
  readResponseBytesCapped,
  readResponseJsonCapped,
} from '../../src/sources/httpBody.js';
import { CAMS_STEPS } from './airQualityCamsGrid.js';

const DATASET = 'cams-global-atmospheric-composition-forecasts';
const API = 'https://ads.atmosphere.copernicus.eu/api/retrieve/v1';
const CATALOG = `https://ads.atmosphere.copernicus.eu/api/catalogue/v1/collections/${DATASET}`;
const HOUR = 3600_000;
const CACHE = path.join(defaultSourceRoot, '.gev-cache', 'cams-air-quality');
const JOB_ID = /^[a-zA-Z0-9-]{1,128}$/;
const FOLDER = /^cams-run-[a-f0-9-]{36}$/;
const failure = (code) =>
  Object.assign(new Error(`CAMS forecast: ${code}`), { code });

function assetUrl(href, base) {
  let url;
  try {
    if (typeof href !== 'string' || !href) throw failure('invalid_asset');
    url = new URL(href, base);
  } catch {
    throw failure('invalid_asset');
  }
  if (
    url.protocol !== 'https:' ||
    !(
      url.hostname.endsWith('.ecmwf.int') || url.origin === new URL(API).origin
    ) ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443')
  )
    throw failure('invalid_asset');
  return url.href;
}

function availableRun(constraints, nowMs) {
  if (!Array.isArray(constraints) || constraints.length > 1024)
    throw failure('invalid_availability');
  const dayMs = 24 * HOUR;
  const dayOf = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return NaN;
    const at = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(at) &&
      new Date(at).toISOString().slice(0, 10) === value
      ? at
      : NaN;
  };
  const ranges = [];
  for (const entry of constraints) {
    if (
      !['date', 'time', 'type', 'variable', 'leadtime_hour'].every((key) =>
        Array.isArray(entry?.[key]),
      ) ||
      !entry.type.includes('forecast') ||
      !['particulate_matter_2.5um', 'particulate_matter_10um'].every((id) =>
        entry.variable.includes(id),
      ) ||
      !CAMS_STEPS.every((hour) => entry.leadtime_hour.includes(String(hour)))
    )
      continue;
    const hours = entry.time
      .filter((time) => time === '00:00' || time === '12:00')
      .map((time) => Number(time.slice(0, 2)));
    for (const interval of entry.date) {
      if (typeof interval !== 'string') continue;
      const [first, last = first, extra] = interval.split('/');
      const start = dayOf(first),
        end = dayOf(last);
      if (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start <= end &&
        extra === undefined
      )
        ranges.push({ start, end, hours });
    }
  }
  const covers = (at) => {
    const day = Math.floor(at / dayMs) * dayMs;
    const hour = (at - day) / HOUR;
    return ranges.some(
      (range) =>
        day >= range.start && day <= range.end && range.hours.includes(hour),
    );
  };
  let latest = -Infinity;
  for (const { start, end, hours } of ranges) {
    const day = Math.min(end, Math.floor(nowMs / dayMs) * dayMs);
    for (const date of [day, day - dayMs])
      for (const hour of hours) {
        const at = date + hour * HOUR;
        if (
          date >= start &&
          at <= nowMs &&
          nowMs - at < dayMs &&
          at > latest &&
          covers(at - dayMs)
        )
          latest = at;
      }
  }
  if (!Number.isFinite(latest)) throw failure('outdated_run');
  return new Date(latest).toISOString();
}

export function bakeCamsInWorker(bytes, run, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./airQualityCamsWorker.js', import.meta.url),
      {
        workerData: { bytes, run },
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      },
    );
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      void worker.terminate();
      if (error) reject(error);
      else resolve(result);
    };
    const stop = () => finish(failure('cancelled'));
    const timer = setTimeout(() => finish(failure('decode_timeout')), 120_000);
    worker.once('message', ({ result, error }) =>
      finish(error ? failure('decode_failed') : null, result),
    );
    worker.once('error', () => finish(failure('decode_failed')));
    worker.once('exit', () => finish(failure('decode_failed')));
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
}

/** One native PM run, refreshed lazily; ADS job IDs survive server restarts. */
export function createCamsField({
  token = () => process.env.CAMS_ADS_API_KEY,
  fetchImpl = fetch,
  root = CACHE,
  now = Date.now,
  pollMs = 30_000,
  bake = bakeCamsInWorker,
} = {}) {
  let ready = null,
    loaded = false,
    loading = null,
    checkedAt = -Infinity;
  let issue = null,
    closed = false;
  const pointer = path.join(root, 'current.json');
  const jobFile = path.join(root, 'job.json');
  const jsonFile = async (file) => {
    try {
      const text = await readFile(file, 'utf8');
      if (text.length > 4096) throw failure('invalid_cache');
      return JSON.parse(text);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw failure('invalid_cache');
    }
  };
  const saveJson = async (file, value) => {
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await rename(temporary, file);
  };
  async function request(url, signal, key, options = {}) {
    const active = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const response = await fetchImpl(url, {
      ...options,
      signal: active,
      redirect: 'error',
      headers: { ...(key ? { 'PRIVATE-TOKEN': key } : {}), ...options.headers },
    });
    if (!response.ok) {
      if (response.status === 403) {
        const bytes = await readResponseBytesCapped(response, 8192, active);
        const text = new TextDecoder().decode(bytes);
        const terms =
          /licen[cs]es?[^.]{0,100}(not accepted|acceptance required)|accept[^.]{0,100}(licen[cs]e|terms)|terms[^.]{0,100}(not accepted|required)/i.test(
            text,
          );
        throw failure(terms ? 'terms_required' : 'access_denied');
      }
      void response.body?.cancel().catch(() => {});
      throw Object.assign(
        failure(
          response.status === 401
            ? 'authentication_failed'
            : response.status === 429
              ? 'rate_limited'
              : 'unavailable',
        ),
        { status: response.status },
      );
    }
    return readResponseJsonCapped(response, 1024 * 1024, active);
  }
  async function retrieve(run, key, signal) {
    const jobRequest = async (id, suffix = '') => {
      try {
        return await request(`${API}/jobs/${id}${suffix}`, signal, key);
      } catch (error) {
        if (error.status === 404 || error.status === 410) {
          await saveJson(jobFile, { run, jobID: null });
          throw failure('job_expired');
        }
        throw error;
      }
    };
    const previous = new Date(Date.parse(run) - 24 * HOUR)
      .toISOString()
      .slice(0, 10);
    const day = run.slice(0, 10);
    let saved = await jsonFile(jobFile);
    if (saved?.run !== run && JOB_ID.test(saved?.jobID ?? '')) {
      for (;;) {
        const previous = await jobRequest(saved.jobID);
        if (
          ['successful', 'failed', 'rejected', 'dismissed'].includes(
            previous.status,
          )
        )
          break;
        if (!['accepted', 'running'].includes(previous.status))
          throw failure('retrieval_failed');
        await delay(pollMs, null, { signal });
      }
    }
    if (saved?.run !== run || !JOB_ID.test(saved?.jobID ?? '')) {
      const job = await request(
        `${API}/processes/${DATASET}/execution`,
        signal,
        key,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            inputs: {
              date: `${previous}/${day}`,
              time: [run.slice(11, 16)],
              type: ['forecast'],
              variable: ['particulate_matter_2.5um', 'particulate_matter_10um'],
              leadtime_hour: CAMS_STEPS.map(String),
              data_format: 'grib',
            },
          }),
        },
      );
      if (!JOB_ID.test(job.jobID ?? '')) throw failure('invalid_job');
      saved = { run, jobID: job.jobID };
      await saveJson(jobFile, saved);
    }
    const endpoint = `${API}/jobs/${saved.jobID}`;
    for (;;) {
      signal.throwIfAborted();
      const state = await jobRequest(saved.jobID);
      if (state.status === 'successful') break;
      if (['failed', 'rejected', 'dismissed'].includes(state.status)) {
        await saveJson(jobFile, { run, jobID: null });
        throw failure('retrieval_failed');
      }
      if (!['accepted', 'running'].includes(state.status))
        throw failure('retrieval_failed');
      await delay(pollMs, null, { signal });
    }
    const result = await jobRequest(saved.jobID, '/results');
    const href = result.asset?.href ?? result.asset?.value?.href;
    const url = assetUrl(href, `${endpoint}/results`);
    // The personal token never follows the download to its object store.
    const active = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const response = await fetchImpl(url, {
      signal: active,
      redirect: 'error',
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw failure('download_failed');
    }
    return readResponseBytesCapped(response, 128 * 1024 * 1024, active);
  }
  function refresh(key) {
    const controller = new AbortController();
    const operation = { key, controller, promise: null };
    loading = operation;
    checkedAt = now();
    issue = null;
    let staged = null;
    operation.promise = (async () => {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(8 * HOUR),
      ]);
      await mkdir(root, { recursive: true });
      const metadata = await request(CATALOG, signal);
      const constraintsUrl = assetUrl(
        metadata.links?.find((link) => link.rel === 'constraints')?.href,
        CATALOG,
      );
      // The collection extent can lag its published forecast cycles.
      const run = availableRun(await request(constraintsUrl, signal), now());
      if (ready?.run === run) return;
      const bytes = await retrieve(run, key, signal);
      const result = await bake(bytes, run, signal);
      signal.throwIfAborted();
      const folder = `cams-run-${randomUUID()}`;
      const directory = path.join(root, folder);
      await mkdir(directory);
      staged = directory;
      for (const { hour, grids } of result.steps) {
        const step = path.join(
          directory,
          'global',
          String(hour).padStart(3, '0'),
        );
        await mkdir(step, { recursive: true });
        await Promise.all(
          Object.entries(grids).map(([id, bytes]) =>
            writeFile(path.join(step, `${id}.u16`), bytes),
          ),
        );
      }
      await writeFile(
        path.join(directory, 'manifest.json'),
        JSON.stringify(result.manifest),
      );
      signal.throwIfAborted();
      await saveJson(pointer, { folder, run });
      const previous = ready?.folder;
      ready = { folder, run };
      staged = null;
      await saveJson(jobFile, { run, jobID: null });
      for (const entry of await readdir(root, { withFileTypes: true }))
        if (
          entry.isDirectory() &&
          FOLDER.test(entry.name) &&
          entry.name !== folder &&
          entry.name !== previous
        )
          await rm(path.join(root, entry.name), { recursive: true });
    })()
      .catch((error) => {
        if (!controller.signal.aborted && loading === operation) {
          issue = [
            'authentication_failed',
            'access_denied',
            'terms_required',
            'rate_limited',
          ].includes(error.code)
            ? error.code
            : 'unavailable';
          if (
            [
              'authentication_failed',
              'access_denied',
              'terms_required',
            ].includes(issue)
          )
            checkedAt = now() - HOUR + 60_000;
          console.warn('[air-quality] CAMS forecast refresh failed:', issue);
        }
      })
      .finally(async () => {
        if (staged)
          await rm(staged, { recursive: true, force: true }).catch(() =>
            console.warn(
              '[air-quality] CAMS staged cache could not be removed',
            ),
          );
        if (loading === operation) loading = null;
      });
  }
  return {
    async getDirectory() {
      if (closed) return { issue: 'unavailable' };
      const key = String(token() ?? '').trim();
      if (!key) {
        loading?.controller.abort();
        checkedAt = -Infinity;
        return { issue: 'key_required' };
      }
      if (!loaded) {
        try {
          ready = await jsonFile(pointer);
          if (
            ready &&
            (!FOLDER.test(ready.folder) ||
              !Number.isFinite(Date.parse(ready.run)))
          )
            throw failure('invalid_cache');
        } catch {
          ready = null;
          issue = 'unavailable';
          console.warn('[air-quality] CAMS cache could not be read');
        }
        loaded = true;
      }
      if (loading && loading.key !== key) {
        loading.controller.abort();
        loading = null;
        checkedAt = -Infinity;
      }
      if (!loading && now() - checkedAt >= HOUR) refresh(key);
      if (ready && Date.parse(ready.run) + 24 * HOUR >= now())
        return { directory: path.join(root, ready.folder) };
      return { issue: loading ? 'pending' : (issue ?? 'unavailable') };
    },
    close() {
      closed = true;
      loading?.controller.abort();
      return loading?.promise ?? Promise.resolve();
    },
  };
}

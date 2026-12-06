/**
 * Local composition of tool services: Core's default services, pointed at a
 * running Locus server's `/api` routes.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createToolServices } from '../../src/tools/services.js';
import { createSourceDataService } from './sourceData.js';
import { sharedWildlifeSource } from './wildlife.js';
import {
  createTransportDetailsService,
  sharedTransportDetails,
} from './transportDetails.js';
import { googleServerApiKey } from '../providers/places/google-key.js';
import { photonEndpointSetting } from '../../src/search/photonSetting.js';
import { createTravelPlanning } from './travelPlanning.js';

const planningServices = new Map();

// Bundled data some sources read by module-relative URL.
const BUNDLED_DATA = new URL('../../src/data/local_data/', import.meta.url);

export const DEFAULT_API_BASE = 'http://localhost:4173';

/**
 * Resolve the sources' relative `/api/...` requests against `apiBase`, and
 * serve `file:` URLs inside the bundled data directory from disk, as a
 * browser would load those module-relative assets.
 */
export function createApiFetch({
  apiBase = DEFAULT_API_BASE,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const base = new URL(apiBase);
  if (!['http:', 'https:'].includes(base.protocol))
    throw new TypeError(`apiBase must be an http(s) URL: ${apiBase}`);
  return (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('file:')) return readBundled(url);
    return fetchImpl(
      typeof input === 'string' && input.startsWith('/')
        ? new URL(input, base)
        : input,
      init,
    );
  };
}

async function readBundled(url) {
  const href = new URL(url).href;
  if (!href.startsWith(BUNDLED_DATA.href) || href.includes('/../'))
    return new Response(null, { status: 404 });
  try {
    const body = await readFile(fileURLToPath(href));
    return new Response(body, {
      headers: {
        'Content-Type': href.endsWith('.json')
          ? 'application/json'
          : 'application/octet-stream',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

/** Construct every service Core's tools read, backed by the local server. */
export function createLocalToolServices(options = {}) {
  const fetchImpl = createApiFetch(options);
  const transport = options.fetchImpl
    ? createTransportDetailsService({ fetchImpl })
    : sharedTransportDetails(fetchImpl, options.apiBase ?? DEFAULT_API_BASE);
  const planningKey = options.apiBase ?? DEFAULT_API_BASE;
  let travelPlanning =
    options.fetchImpl || options.environment
      ? null
      : planningServices.get(planningKey);
  if (!travelPlanning) {
    travelPlanning = createTravelPlanning({
      fetchImpl,
      environment: options.environment || process.env,
    });
    if (!options.fetchImpl && !options.environment) {
      planningServices.set(planningKey, travelPlanning);
      while (planningServices.size > 16)
        planningServices.delete(planningServices.keys().next().value);
    }
  }
  return {
    ...createToolServices({
      fetchImpl,
      appUrl: options.apiBase ?? DEFAULT_API_BASE,
      panelKey: options.panelKey,
      resolveApiKey: googleServerApiKey,
      geocodingEndpoints: {
        photon: photonEndpointSetting(process.env.PHOTON_URL),
      },
    }),
    sourceData: createSourceDataService({
      fetchImpl,
      wildlife: sharedWildlifeSource(options.fetchImpl),
      transport,
      travelPlanning,
    }),
    transport,
    travelPlanning,
  };
}

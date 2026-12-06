import { lookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { ToolError } from '../../src/tools/catalog.js';
import {
  readResponseTextCapped,
  readResponseBytesCapped,
} from '../../src/sources/httpBody.js';
import { waitForSignal } from '../../src/sources/requestDeadline.js';
import {
  resolveRadioProxyAddresses as resolvePublicAddresses,
  fetchPinnedRadioResponse as fetchPinnedResponse,
} from '../providers/radio/transport.js';

export const AIS_DIRECTORY = 'https://www.eurocontrol.int/articles/ais-online';
const AUTHORITY_ROOTS = [
  'faa.gov',
  'navcanada.ca',
  'eurocontrol.int',
  'nats.aero',
  'airservicesaustralia.com',
  'aai.aero',
  'aai.aero.in',
  'decea.mil.br',
  'anac.gov.ar',
  'dgac.gob.cl',
];
const httpsUrl = (value) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ToolError(
      'invalid_arguments',
      'Publication URL must be an absolute HTTPS URL',
    );
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443')
  )
    throw new ToolError(
      'invalid_arguments',
      'Publication URLs must use HTTPS without credentials or custom ports',
    );
  url.hash = '';
  return url;
};

/** Fixed authority directory plus DNS-pinned public HTTPS; no arbitrary proxy. */
export function createTransportPublications({
  fetchImpl = globalThis.fetch,
  lookupImpl = lookup,
  pinnedFetch = fetchPinnedResponse,
  now = () => Date.now(),
} = {}) {
  let cached = null,
    pending = null;
  async function directory(signal) {
    if (cached && now() - cached.time < 86400000) return cached.rows;
    if (!pending)
      pending = (async () => {
        const response = await fetchImpl(AIS_DIRECTORY, {
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        });
        if (!response.ok)
          throw new ToolError(
            'unavailable',
            `Official AIS directory HTTP ${response.status}`,
          );
        const html = await readResponseTextCapped(response, 3 * 1024 * 1024);
        const $ = load(html),
          rows = [];
        $('table tr').each((_i, row) => {
          const cells = $(row).find('td');
          const country = cells.first().text().trim();
          const links = [];
          cells.find('a[href]').each((_j, a) => {
            try {
              const url = new URL($(a).attr('href'), AIS_DIRECTORY);
              if (
                !['http:', 'https:'].includes(url.protocol) ||
                url.hostname.endsWith('eurocontrol.int')
              )
                return;
              links.push({ label: $(a).text().trim(), url: url.href });
            } catch {
              /* The directory can contain non-web contact links. */
            }
          });
          if (country && links.length)
            rows.push({ country, links: links.slice(0, 6) });
        });
        if (!rows.length)
          throw new ToolError(
            'malformed',
            'Official AIS directory contains no readable country entries',
          );
        cached = { time: now(), rows };
        return rows;
      })().finally(() => {
        pending = null;
      });
    return waitForSignal(pending, signal);
  }
  async function read(
    { url: input, facility_name, facility_code },
    { signal } = {},
  ) {
    if (
      typeof facility_name !== 'string' ||
      facility_name.trim().length < 3 ||
      (facility_code != null && !/^[A-Z0-9]{3,6}$/.test(facility_code))
    )
      throw new ToolError(
        'invalid_arguments',
        'Provide a real facility name and an optional valid ICAO/IATA code',
      );
    const roots = new Set(AUTHORITY_ROOTS);
    // The known roots remain usable if the directory is temporarily unavailable.
    let directoryError = null;
    try {
      for (const row of await directory(signal))
        for (const link of row.links)
          roots.add(new URL(link.url).hostname.replace(/^www\./, ''));
    } catch (error) {
      signal?.throwIfAborted();
      directoryError = error.message;
    }
    const allowed = (url) =>
      [...roots].some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      );
    let url = httpsUrl(input);
    if (!allowed(url))
      throw new ToolError(
        'invalid_arguments',
        'Publication host is not in the official AIS directory or supported authority list',
      );
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(25000)])
      : AbortSignal.timeout(25000);
    let response;
    for (let i = 0; i < 4; i++) {
      const addresses = await waitForSignal(
        resolvePublicAddresses(url.hostname, lookupImpl),
        deadline,
      );
      response = await pinnedFetch(
        url,
        {
          signal: deadline,
          headers: {
            Accept: 'text/html,application/pdf',
            'User-Agent': 'GodsEyeView-transport-context/1',
          },
        },
        addresses,
      );
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || i === 3)
        throw new ToolError(
          'unavailable',
          'Publication redirected too many times or without a location',
        );
      url = httpsUrl(new URL(location, url).href);
      if (!allowed(url))
        throw new ToolError(
          'invalid_arguments',
          'Publication redirect left the approved authority hosts',
        );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ToolError(
        'unavailable',
        `Official publication HTTP ${response.status}; authentication and paywalls are not bypassed`,
      );
    }
    const type = response.headers.get('content-type') || '';
    const documents = [],
      pages = [];
    let truncated = false;
    if (type.includes('application/pdf')) {
      const bytes = await readResponseBytesCapped(
        response,
        16 * 1024 * 1024,
        deadline,
      );
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = getDocument({
        data: bytes,
        isEvalSupported: false,
        disableFontFace: true,
        useSystemFonts: false,
        standardFontDataUrl: fileURLToPath(
          new URL(
            './standard_fonts/',
            import.meta.resolve('pdfjs-dist/package.json'),
          ),
        ),
      });
      const cancel = () => {
        void task.destroy();
      };
      deadline.addEventListener('abort', cancel, { once: true });
      try {
        const doc = await task.promise;
        truncated = doc.numPages > 50;
        for (let n = 1; n <= Math.min(doc.numPages, 50); n++) {
          deadline.throwIfAborted();
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          if (content.items.length > 100000)
            throw new ToolError(
              'unavailable',
              'PDF page exceeds the safe text extraction limit',
            );
          const lines = new Map();
          for (const item of content.items) {
            if (!item.str || !item.transform) continue;
            const y = Math.round(item.transform[5] * 2) / 2;
            if (!lines.has(y)) lines.set(y, []);
            lines.get(y).push({ x: item.transform[4], text: item.str });
          }
          pages.push({
            page: n,
            text: [...lines]
              .sort(([a], [b]) => b - a)
              .map(([, row]) =>
                row
                  .sort((a, b) => a.x - b.x)
                  .map((item) => item.text)
                  .join(' '),
              )
              .join('\n'),
          });
          page.cleanup();
        }
      } finally {
        deadline.removeEventListener('abort', cancel);
        await task.destroy();
      }
    } else if (type.includes('text/html') || type.includes('text/plain')) {
      const text = await readResponseTextCapped(
        response,
        3 * 1024 * 1024,
        deadline,
      );
      const $ = load(text);
      $('script, style, nav, footer, header, noscript').remove();
      $('br').replaceWith('\n');
      $('p, div, tr, li, h1, h2, h3, section, article').append('\n');
      $('td, th').append(' ');
      $('a[href]').each((_i, a) => {
        if (documents.length >= 30) return;
        try {
          const candidate = httpsUrl(new URL($(a).attr('href'), url).href);
          if (
            allowed(candidate) &&
            (/\.pdf$/i.test(candidate.pathname) ||
              /aip|aerodrome|airport|ad.?2/i.test(candidate.pathname))
          )
            documents.push({
              label: $(a).text().trim().slice(0, 160),
              url: candidate.href,
            });
        } catch {
          /* Non-HTTPS links are not offered to the document reader. */
        }
      });
      pages.push({
        page: null,
        text: type.includes('text/plain') ? text : $('body').text(),
      });
    } else
      throw new ToolError(
        'unsupported',
        `Official document content type is not supported: ${type}`,
      );
    const identity = new RegExp(
      `${facility_name
        .trim()
        .split(/\s+/)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+')}${facility_code ? `|\\b${facility_code}\\b` : ''}`,
      'gi',
    );
    const matches = pages.flatMap(({ page, text }) =>
      [...text.matchAll(identity)].slice(0, 20).map((match) => ({
        page,
        text: text.slice(
          Math.max(0, match.index - 150),
          match.index + match[0].length + 4000,
        ),
      })),
    );
    const candidates = new Map();
    for (const { page, text } of matches) {
      const pattern =
        /\b(?:runway|rwy|tora|toda|asda|lda|pavement|pcr|pcn|terminal|platforms?|passengers?|international|domestic|customs|immigration)\b[^.;\n]{0,75}(?:\n[^.;\n]{0,75}){0,4}/gi;
      for (const match of text.matchAll(pattern)) {
        const passage = match[0].replace(/\s+/g, ' ').trim();
        candidates.set(`${page}:${passage}`, {
          page,
          text: passage,
          source_url: `${url.href}${page ? `#page=${page}` : ''}`,
        });
      }
    }
    const excerpts = [];
    let words = 0;
    const score = (passage) =>
      /\b(?:tora|toda|asda|lda|pcn|pcr)\b/i.test(passage.text)
        ? 2
        : Number(/\d/.test(passage.text));
    for (const passage of [...candidates.values()].sort(
      (a, b) => score(b) - score(a),
    )) {
      const count = passage.text.split(/\s+/).length;
      if (excerpts.length >= 12 || words + count > 90) {
        truncated = true;
        continue;
      }
      excerpts.push(passage);
      words += count;
    }
    return {
      url: url.href,
      fetched_at: new Date(now()).toISOString(),
      facility_name,
      facility_matched: matches.length > 0,
      excerpts,
      documents,
      truncated,
      directory_error: directoryError,
      limitation:
        'Bounded source excerpts, not operational approval. A mention of international does not prove current international service. Scanned PDFs without a text layer and JavaScript-only pages need another source; no OCR is performed.',
    };
  }
  return { directory, read };
}

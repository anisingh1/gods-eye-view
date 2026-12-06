import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransportPublications } from './transportPublications.js';

const directory =
  '<table><tr><td>Exampleland</td><td><a href="https://aip.example.gov/">AIP</a></td></tr></table>';
function fixture({
  html = '<html><body>TEST Example Airport<br>RWY 09/27 2000 x 45 m asphalt.<a href="/TEST-ADC.pdf">Aerodrome chart</a></body></html>',
  address = '8.8.8.8',
  response,
} = {}) {
  const calls = [];
  const service = createTransportPublications({
    fetchImpl: async () => new Response(directory),
    lookupImpl: async () => [{ address, family: 4 }],
    pinnedFetch: async (url, _options, addresses) => {
      calls.push({ url: String(url), addresses });
      return (
        response?.(url) ||
        new Response(html, { headers: { 'Content-Type': 'text/html' } })
      );
    },
  });
  return { service, calls };
}
test('official HTML reader verifies directory hosts, pins DNS and returns short sourced evidence', async () => {
  const { service, calls } = fixture();
  const result = await service.read({
    url: 'https://aip.example.gov/ad2',
    facility_name: 'Example Airport',
    facility_code: 'TEST',
  });
  assert.equal(result.facility_matched, true);
  assert.ok(result.excerpts.some((entry) => /2000 x 45 m/.test(entry.text)));
  assert.equal(result.documents[0].url, 'https://aip.example.gov/TEST-ADC.pdf');
  assert.deepEqual(calls[0].addresses, [{ address: '8.8.8.8', family: 4 }]);
});
test('official reader refuses arbitrary hosts, credentials, private DNS and cross-host redirects', async () => {
  const { service } = fixture();
  const args = { facility_name: 'Example Airport' };
  for (const url of [
    'https://evil.example/ad2',
    'http://aip.example.gov/ad2',
    'https://user:pass@aip.example.gov/ad2',
    'https://aip.example.gov:8443/ad2',
  ])
    await assert.rejects(service.read({ ...args, url }), /host|HTTPS/);
  const privateSource = fixture({ address: '127.0.0.1' });
  await assert.rejects(
    privateSource.service.read({ ...args, url: 'https://aip.example.gov/ad2' }),
    /forbidden address/,
  );
  assert.equal(privateSource.calls.length, 0);
  const redirect = fixture({
    response: () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/steal' },
      }),
  });
  await assert.rejects(
    redirect.service.read({ ...args, url: 'https://aip.example.gov/ad2' }),
    /redirect left/,
  );
  assert.equal(redirect.calls.length, 1);
});
test('official reader does not attribute other-airport facts and refuses oversize bodies', async () => {
  const { service } = fixture({
    html: '<body>Other Airport RWY 12 is 5000 m.</body>',
  });
  const result = await service.read({
    url: 'https://aip.example.gov/ad2',
    facility_name: 'Example Airport',
  });
  assert.equal(result.facility_matched, false);
  assert.deepEqual(result.excerpts, []);
  const oversized = fixture({
    response: () =>
      new Response('', {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Length': '999999999',
        },
      }),
  });
  await assert.rejects(
    oversized.service.read({
      url: 'https://aip.example.gov/chart.pdf',
      facility_name: 'Example Airport',
    }),
    /too large/,
  );
});

test('official PDF reader extracts text-layer facts with page links', async () => {
  const stream =
    'BT /F1 12 Tf 30 200 Td (TEST Example Airport) Tj 0 -20 Td (RWY 09 2000 x 45 m asphalt) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const { service } = fixture({
    response: () =>
      new Response(pdf, { headers: { 'Content-Type': 'application/pdf' } }),
  });
  const result = await service.read({
    url: 'https://aip.example.gov/chart.pdf',
    facility_name: 'Example Airport',
    facility_code: 'TEST',
  });
  assert.equal(result.facility_matched, true);
  assert.ok(
    result.excerpts.some(
      (entry) =>
        /2000 x 45 m/.test(entry.text) &&
        entry.page === 1 &&
        entry.source_url.endsWith('#page=1'),
    ),
  );
});

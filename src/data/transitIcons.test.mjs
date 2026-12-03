import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLEET_SCREEN_PX,
  TRANSIT_ICON_KINDS,
  haloFrame,
  transitIcon,
  transitIconCacheSize,
} from './transitIcons.js';

const decode = (uri) =>
  Buffer.from(uri.replace('data:image/svg+xml;base64,', ''), 'base64').toString(
    'utf8',
  );

test('a halo is sized in screen pixels and pads the frame so it cannot clip', () => {
  assert.deepEqual(haloFrame(0), { units: 0, pad: 0, ratio: 1 });
  const two = haloFrame(2, FLEET_SCREEN_PX);
  assert.ok(Math.abs(two.units - (4 * 96) / 20) < 1e-9);
  assert.ok(two.pad >= two.units / 2);
  assert.ok(two.ratio > 1);
});

test('selection widens only the halo and raster, keeping interior detail and body size', () => {
  const plain = decode(transitIcon('bus'));
  const selected = decode(transitIcon('bus', 96));
  assert.notEqual(plain, selected);
  for (const [svg, units] of [
    [plain, '9.60'],
    [selected, '14.40'],
  ]) {
    assert.match(
      svg,
      new RegExp(`stroke-opacity="0.95" stroke-width="${units}"`),
    );
    assert.ok(svg.indexOf('#05080C') < svg.indexOf('fill="white"'));
    assert.match(svg, /viewBox="-\d+ -\d+ \d+ \d+"/);
  }
  const body = (svg) => svg.slice(svg.indexOf('fill="white"'));
  assert.equal(body(selected), body(plain));
});

test('every glyph keeps its one-pixel halo, or 1.5 pixels when selected, in a bounded cache', () => {
  for (const kind of TRANSIT_ICON_KINDS)
    for (const selected of [false, true])
      for (const heading of [true, false]) {
        const svg = decode(transitIcon(kind, selected ? 96 : 48, { heading }));
        const units = Number(
          svg.match(/stroke-opacity="0.95" stroke-width="([\d.]+)"/)[1],
        );
        const halo = selected ? 1.5 : 1;
        assert.ok(Math.abs((units * FLEET_SCREEN_PX) / 192 - halo) < 0.001);
        const frame = haloFrame(halo);
        assert.match(
          svg,
          new RegExp(
            `width="${Math.round((selected ? 96 : 48) * frame.ratio)}"`,
          ),
        );
      }
  for (let i = 0; i < 100; i++) {
    transitIcon('invalid', i, { heading: i % 2 === 0 });
    transitIcon('tram', 48);
  }
  assert.equal(transitIconCacheSize(), TRANSIT_ICON_KINDS.length * 4);
  assert.equal(transitIcon('tram'), transitIcon('tram'));
  assert.equal(transitIcon('invalid'), transitIcon('unknown'));
});

test('a vehicle with a course shows its front; one without claims no direction', async () => {
  const sharp = (await import('sharp')).default;
  const outline = (svg) => svg.match(/<path d="([^"]+)"\s+fill="white"/)[1];
  const rows = async (d) => {
    const { data, info } = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="-48 -48 96 96"><path d="${d}" fill="white"/></svg>`,
      ),
    )
      .resize(20, 20)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const out = [];
    for (let y = 0; y < info.height; y++) {
      let sum = 0;
      for (let x = 0; x < info.width; x++)
        sum += data[(y * info.width + x) * 4 + 3] / 255;
      out.push(sum);
    }
    return out;
  };
  const asymmetry = (r) =>
    r.reduce((a, v, i) => a + Math.abs(v - r[r.length - 1 - i]), 0);
  for (const kind of TRANSIT_ICON_KINDS) {
    const pointed = await rows(outline(decode(transitIcon(kind))));
    const neutral = await rows(
      outline(decode(transitIcon(kind, 48, { heading: false }))),
    );
    assert.ok(asymmetry(pointed) >= 2.5, `${kind}: front reads at 20 px`);
    assert.ok(asymmetry(neutral) < 0.5, `${kind}: no implied heading`);
    const inked = pointed.flatMap((v, i) => (v > 0.05 ? [i] : []));
    const first = inked[0];
    const last = inked[inked.length - 1];
    assert.ok(
      pointed[first] + pointed[first + 1] < pointed[last] + pointed[last - 1],
      `${kind}: nose toward -Y`,
    );
  }
  assert.notEqual(
    transitIcon('bus'),
    transitIcon('bus', 48, { heading: false }),
  );
  assert.equal(transitIcon('bus', 48, { heading: true }), transitIcon('bus'));
});

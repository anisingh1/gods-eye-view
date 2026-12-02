import { readStylesheet } from './testSupport/readStylesheet.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('desktop side rails hide collapsed panels while phones keep their own presentation', () => {
  const right = readFileSync(
    new URL('./ui/rightPanelRail.js', import.meta.url),
    'utf8',
  );
  const left = readFileSync(
    new URL('./ui/leftPanelRail.js', import.meta.url),
    'utf8',
  );
  const css = readStylesheet(new URL('../style.css', import.meta.url));
  for (const source of [right, left]) {
    assert.match(
      source,
      /const isMobile = windowRef\.matchMedia\('\(max-width: 720px\)'\)\.matches/,
    );
    assert.match(source, /panel\.setAttribute\('aria-hidden', 'true'\)/);
    assert.match(source, /panel\.removeAttribute\('aria-hidden'\)/);
  }
  assert.match(right, /const exclusive = !isMobile;/);
  assert.match(
    right,
    /if \(exclusive && panel\.classList\.contains\('collapsed'\)\)/,
  );
  assert.match(
    left,
    /if \(isMobile\) \{[\s\S]*?settleSideAccordion\(\{ panels, enabled: false, onCollapse \}\)/,
  );
  assert.match(left, /settleSideAccordion\(\{[\s\S]*?enabled: true,/);
  assert.match(
    css,
    /#right-context-rail\.layout-exclusive > \[data-panel-id\]\.collapsed \{/,
  );
  assert.match(
    css,
    /#left-panel-stack\.layout-exclusive > \[data-panel-id\]\.collapsed \{/,
  );
});

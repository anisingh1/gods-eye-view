import { LayerBindings } from './ui/layerBindings.js';
import {
  readShellSource,
  shellMethod,
} from './testSupport/readShellSource.mjs';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ui = readShellSource();
const voice = fs.readFileSync(
  path.join(ROOT, 'src', 'voice', 'gevActions.js'),
  'utf8',
);
const cameraVerbs = fs.readFileSync(
  path.join(ROOT, 'src', 'cameraVerbs.js'),
  'utf8',
);

function body(source, pattern, label) {
  const name = pattern.source.match(/^(\w+)/)?.[1];
  if (source === ui && typeof shellMethod(name) === 'function') {
    const method = shellMethod(name).toString();
    return method.slice(method.indexOf(') {') + 3, -1);
  }
  const match = source.match(pattern);
  assert.ok(match, `${label} is missing`);
  return match[1];
}

function ordered(source, needles, label) {
  let previous = -1;
  for (const needle of needles) {
    const match =
      needle instanceof RegExp ? needle.exec(source.slice(previous + 1)) : null;
    const index =
      needle instanceof RegExp
        ? match
          ? previous + 1 + match.index
          : -1
        : source.indexOf(needle, previous + 1);
    assert.ok(index >= 0, `${label}: missing ${needle}`);
    assert.ok(index > previous, `${label}: ${needle} is out of order`);
    previous = index;
  }
}

test('accepted navigation releases camera ownership before flight', () => {
  const run = body(
    ui,
    /_runExplicitNavigation\(noun, navigate, releaseOptions = undefined\) \{([\s\S]*?)\n  \}/,
    'explicit navigation',
  );
  ordered(
    run,
    [
      'stamp: () => this._stampNavigation()',
      'release: () => this._releaseFollowCamera(releaseOptions)',
      'navigate,',
    ],
    'explicit navigation',
  );
  const release = body(
    ui,
    /_releaseFollowCamera\(\{[\s\S]*?\} = \{\}\) \{([\s\S]*?)\n  \}/,
    'follow release',
  );
  ordered(
    release,
    [
      'stopFollowing(this.viewer);',
      "interruptCameraMotion('explicit-navigation')",
      'camera?.cancelFlight();',
      'camera?.release();',
    ],
    'follow release',
  );
});

test('validated voice camera destinations share the UI navigation authority facade', () => {
  assert.match(
    ui,
    /runImmediateNavigation\(noun, navigate, releaseOptions = undefined\) \{\s*return this\._runExplicitNavigation\(noun, navigate, releaseOptions\);/,
  );
  assert.match(
    voice,
    /runManagedVoiceNavigation\(\s*styleManager,\s*'camera',\s*'move_camera',\s*navigate,\s*releaseOptions/,
  );
  assert.match(
    voice,
    /runManagedVoiceNavigation\(\s*styleManager,\s*'route',\s*'fly_route',\s*navigate/,
  );

  const move = body(
    cameraVerbs,
    /export function moveCamera\(args = \{\}, runNavigation = null\) \{([\s\S]*?)\n\}/,
    'move camera',
  );
  ordered(
    move,
    [
      'if (argsError) return argsError;',
      'const start = () => {',
      /const preserveCameraFlight =\s*motion === 'orbit'/,
      'runNavigation(start, { preserveCameraFlight })',
    ],
    'move validation before handoff',
  );
  const moveArgs = body(
    cameraVerbs,
    /export function moveCameraArgsError\(args = \{\}\) \{([\s\S]*?)\n\}/,
    'move camera argument checks',
  );
  assert.ok(
    moveArgs.includes(
      "if (!['orbit', 'pan', 'tilt', 'rotate', 'rotate_globe'].includes(motion))",
    ),
    'unknown motions are refused before handoff',
  );

  const route = body(
    cameraVerbs,
    /export function flyRoute\(\s*annoList,\s*args = \{\},\s*floorFn = null,\s*runNavigation = null,\s*warmFn = null,?\s*\) \{([\s\S]*?)\n\}/,
    'fly route',
  );
  ordered(
    route,
    [
      'if (!routes.length)',
      'const pts = route.path.map',
      'const start = () => {',
      /return typeof runNavigation === 'function'\s*\? runNavigation\(start\)\s*: start\(\);/,
    ],
    'route validation before handoff',
  );
  // The corridor warm is injected the same way the floor READ is — the dolly
  // never reaches into the data layer itself, and the voice dispatch is the one
  // place that binds both.
  assert.match(
    voice,
    /\(lat, lon\) => floorServices\.cachedGroundFloor\(lat, lon\),[\s\S]{0,200}?\(cells\) => floorServices\.warmGroundFloor\(cells\),/,
  );
});

test('deferred search releases only after its final authority check', () => {
  const search = fs.readFileSync(
    path.join(ROOT, 'src', 'ui', 'locationSearch.js'),
    'utf8',
  );
  ordered(
    search,
    [
      'const authority = this.begin();',
      'this.onStart?.(authority);',
      'await this.search(query',
      'beforeFly: () => current() && this.beforeFly(authority)',
      'if (!current() || controller.signal.aborted) return;',
      'destination?.cancelled',
      'finally',
      'this.onSettled?.(authority)',
    ],
    'deferred search component',
  );
  assert.match(
    ui,
    /begin: \(\) => this\._beginDeferredNavigation\('location'\)/,
  );
  assert.match(
    ui,
    /beforeFly: \(generation\) => this\._reassertNavigationHandoff\(generation\)/,
  );
  assert.match(
    ui,
    /isCurrent: \(generation\) =>\s*!this\._disposed && generation === this\._navigationGeneration/,
  );
  assert.match(
    ui,
    /change\.type === 'settled'\)\s*this\._settleLocationSearchUi\(change\.generation\)/,
  );
  assert.doesNotMatch(
    search.slice(0, search.indexOf('await this.search')),
    /_releaseFollowCamera/,
  );
});

test('teardown synchronously closes immediate camera entry points', () => {
  const dispose = body(ui, /async dispose\(\) \{([\s\S]*?)\n  \}/, 'dispose');
  ordered(
    dispose,
    [
      'this._disposed = true;',
      'this._layerBindings.stop();',
      'this._contextControls.stop();',
    ],
    'synchronous teardown barrier',
  );
  ordered(
    LayerBindings.prototype.stop.toString(),
    [
      'this._disposed = true;',
      'this._removeWorldRequestFocusListener?.();',
      'this._navigationOwnerChangedRemover?.();',
    ],
    'camera bindings close synchronously',
  );

  const navigation = body(
    ui,
    /_runExplicitNavigation\(noun, navigate, releaseOptions = undefined\) \{([\s\S]*?)\n  \}/,
    'explicit navigation',
  );
  ordered(
    navigation,
    [
      'disposed: this._disposed',
      'release: () => this._releaseFollowCamera(releaseOptions)',
      'navigate,',
    ],
    'disposed navigation guard',
  );
});

test('teardown refuses deferred location work before geocoding begins', () => {
  const deferred = body(
    ui,
    /_beginDeferredNavigation\(noun = 'location', \{ cancelPendingSelection = true \} = \{\}\) \{([\s\S]*?)\n  \}/,
    'deferred navigation',
  );
  assert.match(deferred, /disposed: this\._disposed/);
  const search = fs.readFileSync(
    path.join(ROOT, 'src', 'ui', 'locationSearch.js'),
    'utf8',
  );
  ordered(
    search,
    [
      'if (!query || this.destroyed) return;',
      'const authority = this.begin();',
      'if (authority === false)',
      'this.setSearching(false);',
      'this.onStart?.(authority);',
      'await this.search(query',
    ],
    'disposed search refusal',
  );
  assert.match(
    search,
    /if \(authority === false\) \{[\s\S]*?return;[\s\S]*?\}\s*this\.controller/,
  );
});

test('refused canned destinations commit no location or POI state', () => {
  for (const [name, pattern] of [
    ['city', /_onCityPillClick\(cityId\) \{([\s\S]*?)\n  \}/],
    ['poi', /_onPoiClick\(cityId, poiIndex\) \{([\s\S]*?)\n  \}/],
  ]) {
    const handler = body(ui, pattern, name);
    ordered(
      handler,
      [
        'this._flyWithTransition(',
        'if (result === false) return;',
        'this._setActiveLocation(cityId);',
      ],
      name,
    );
  }
});

test('world-focus listener lifecycle is symmetric and idempotent', () => {
  assert.match(
    ui,
    /registerFocusRequestListener\(\s*window,\s*WORLD_FOCUS_REQUEST_EVENT,/,
  );
  assert.match(ui, /routeWorldFocusRequest\(/);
  assert.match(ui, /flyToWorldTarget\(this\.viewer, detail\)/);
  assert.match(ui, /this\._removeWorldRequestFocusListener\?\.\(\);/);
  assert.match(
    LayerBindings.prototype.stop.toString(),
    /if \(this\._disposed\) return;/,
  );
});

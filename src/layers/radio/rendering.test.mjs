import assert from 'node:assert/strict';
import test from 'node:test';
import { fromDegrees, toLonLatH, WGS84 } from '../../geo/ellipsoid.js';
import { radioStationIdFromPick } from './rendering.js';
import {
  radioStationRow,
  withRadioLayer,
} from '../../testSupport/radioLayerHarness.mjs';
import {
  radioLayer,
  createRadioSingletonOverlayEntry,
  createRadioClusterOverlayEntry,
  createRadioSelectedOverlayEntry,
} from '../../data/radio.js';
import { setClickCardHitTest } from '../../data/pickRegistry.js';
import { fakeInput } from '../../input/testDoubles.mjs';
import { createRendering } from './rendering.js';
import { createState } from './state.js';
import { bindFakeDraw } from '../../testSupport/fakeDrawPort.mjs';

const station = (n, lon, lat, tags = ['news']) =>
  radioStationRow({
    id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
    name: `Station ${n}`,
    lon,
    lat,
    tags,
    streamUrl: `https://radio.example.com/${n}.mp3`,
  });

/**
 * Camera and query ports over a flat projection, `pxPerDegree` CSS pixels a
 * degree from (-98, 31) at the top left, with an eye over Austin.
 */
function flatRenderer() {
  const listeners = new Set();
  const view = { pxPerDegree: 1000, height: 1_000_000, lon: -97, offsetX: 0 };
  const eye = () => fromDegrees(view.lon, 30, view.height);
  return {
    view,
    listeners,
    renderer: {
      canvas: { clientWidth: 2000, clientHeight: 1000 },
      camera: {
        pose: () => ({ position: eye(), height: view.height }),
        on(event, cb) {
          if (event !== 'changed') return () => {};
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
      query: {
        project(p) {
          const { lon, lat } = toLonLatH(p, WGS84);
          return {
            x: (lon + 98) * view.pxPerDegree - view.offsetX,
            y: (31 - lat) * view.pxPerDegree,
          };
        },
      },
    },
  };
}

test('Radio shows non-interactive country outlines only while the layer is enabled', async () => {
  await withRadioLayer(
    { stations: [station(1, -97, 30)] },
    async ({ draw, playUrls }) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const borders = [...draw.sets.values()].find((set) =>
        set.spec.id.endsWith(':country-borders'),
      );
      const shadows = [...draw.sets.values()].find((set) =>
        set.spec.id.endsWith(':country-border-shadows'),
      );
      assert.equal(shadows.spec.pickable, false);
      assert.equal(shadows.spec.clampTo, 'overlay');
      assert.equal(shadows.show, true);
      assert.ok(shadows.spec.drawOrder < borders.spec.drawOrder);
      assert.equal(shadows.items.size, borders.items.size);
      for (const [id, shadow] of shadows.items) {
        assert.equal(shadow.positions, borders.items.get(id).positions);
        assert.equal(shadow.style.kind, 'solid');
        assert.deepEqual(shadow.style.color.slice(0, 3), [0, 0, 0]);
        assert.ok(shadow.style.outline.color[3] < shadow.style.color[3]);
        assert.ok(shadow.widthPx > borders.items.get(id).widthPx);
        assert.equal(shadow.pixelOffset.x, 0);
        assert.ok(shadow.pixelOffset.y > shadow.widthPx / 2);
        assert.equal(borders.items.get(id).pixelOffset, undefined);
      }
      assert.equal(borders.kind, 'lines');
      assert.equal(borders.spec.clampTo, 'overlay');
      assert.equal(borders.spec.pickable, false);
      assert.equal(borders.show, true);
      assert.ok(borders.items.size > 0);
      assert.ok(
        [...borders.items.keys()].some((id) => id.startsWith('country:AUS:')),
      );
      assert.ok(
        [...borders.items.keys()].some((id) => id.startsWith('country:JPN:')),
      );
      assert.equal(
        [...borders.items.keys()].some((id) => id.startsWith('country:ENG:')),
        false,
      );
      for (const item of borders.items.values()) {
        assert.equal(item.mode, 'draped');
        assert.deepEqual(
          item.positions[0],
          item.positions.at(-1),
          'each outline closes',
        );
        assert.equal('fill' in item, false);
      }
      const writes = borders.writes;
      radioLayer.disable();
      assert.equal(borders.show, false);
      assert.equal(shadows.show, false);
      radioLayer.enable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(borders.show, true);
      assert.equal(shadows.show, true);
      assert.equal(
        borders.writes,
        writes,
        'toggling does not rebuild the static outlines',
      );
      assert.deepEqual(playUrls, [], 'borders do not start playback');
      radioLayer.destroy();
      assert.equal(borders.disposed, true);
      assert.equal(shadows.disposed, true);
    },
  );
});

test('country-border detail follows zoom without same-band or boundary-jitter rewrites and ignores superseded loads', async () => {
  const flat = flatRenderer();
  flat.view.height = 8_000_000;
  await withRadioLayer(
    { stations: [station(1, -97, 30)], renderer: flat.renderer },
    async ({ draw }) => {
      const borders = [...draw.sets.values()].find((set) =>
        set.spec.id.endsWith(':country-borders'),
      );
      const shadows = [...draw.sets.values()].find((set) =>
        set.spec.id.endsWith(':country-border-shadows'),
      );
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      const move = (height) => {
        flat.view.height = height;
        for (const cb of flat.listeners) cb();
      };
      const vertices = () =>
        [...borders.items.values()].reduce(
          (sum, line) => sum + line.positions.length,
          0,
        );
      await settle();
      const globalVertices = vertices();
      const globalWrites = borders.writes;
      for (const height of [7_000_000, 5_100_000, 4_900_000, 5_050_000]) {
        move(height);
        await settle();
      }
      assert.equal(
        borders.writes,
        globalWrites,
        'camera movement and boundary jitter reuse the current level',
      );
      move(3_000_000);
      await settle();
      assert.ok(
        vertices() > globalVertices,
        'regional zoom restores more detail',
      );
      const regionalWrites = borders.writes;
      move(200_000);
      move(8_000_000);
      move(200_000);
      await settle();
      const localVertices = vertices();
      assert.ok(globalVertices < localVertices * 0.4);
      assert.equal(
        borders.writes,
        regionalWrites + 1,
        'only the latest request writes',
      );
      for (const [id, line] of borders.items)
        assert.equal(shadows.items.get(id).positions, line.positions);
      const localWrites = borders.writes;
      radioLayer.disable();
      move(8_000_000);
      await settle();
      assert.equal(
        borders.writes,
        localWrites,
        'hidden camera movements do not rebuild borders',
      );
      radioLayer.enable();
      await settle();
      assert.equal(
        vertices(),
        globalVertices,
        'enabling picks the current zoom',
      );
      assert.equal(borders.show, true);
      assert.equal(shadows.show, true);
    },
  );
});

test('a late country-border load cannot write into a destroyed or replacement rendering', async () => {
  const services = {
    ground: { cachedGroundFloor: () => null },
    overlays: {
      clearOverlaySource() {},
      setOverlaySourceVisible() {},
      setOverlayEntries() {},
    },
    render: { governorRequestRender() {} },
  };
  const state = createState({ services });
  const parts = {
    interaction: { radioPresentationAllowed: () => false },
    clustering: {
      resetRadioClusterOverlayIdentities() {},
      emptyRadioOverlayDiagnostics: () => ({}),
    },
  };
  const rendering = createRendering({ state, services, parts });
  const viewer = {};
  const { draw, unbind } = bindFakeDraw(viewer);
  state._viewer = viewer;
  try {
    rendering.installDataSource(viewer);
    rendering.setStationsShown(false);
    rendering.setStationsShown(true);
    const first = [...draw.sets.values()].find((set) =>
      set.spec.id.endsWith(':country-borders'),
    );
    rendering.removeDataSource();
    rendering.installDataSource(viewer);
    rendering.setStationsShown(false);
    rendering.setStationsShown(true);
    rendering.setStationsShown(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const replacement = [...draw.sets.values()].find(
      (set) => !set.disposed && set.spec.id.endsWith(':country-borders'),
    );
    assert.equal(first.disposed, true);
    assert.equal(first.writes, 0);
    assert.ok(replacement.items.size > 0);
    assert.equal(
      replacement.show,
      false,
      'a late load never re-enables a hidden layer',
    );
  } finally {
    rendering.removeDataSource();
    unbind();
  }
});

test('stations drawn close together on screen stand behind one cluster dot', async () => {
  const flat = flatRenderer();
  flat.view.pxPerDegree = 250;
  const stations = [
    station(1, -97.0, 30.0),
    station(2, -96.98, 30.0),
    station(3, -97.0, 29.98),
    station(4, -96.5, 30.0),
  ];
  await withRadioLayer(
    { stations, renderer: flat.renderer },
    async ({ draw }) => {
      const set = (suffix) =>
        [...draw.sets.values()].find(
          (record) => !record.disposed && record.spec.id.endsWith(suffix),
        );
      const shown = () =>
        [...set(':stations').items.values()]
          .filter((item) => item.show)
          .map((item) => item.id);
      const clusters = set(':clusters');
      assert.equal(clusters.items.size, 1, 'one cluster');
      const [cluster] = clusters.items.values();
      assert.equal(cluster.id, `radio:${stations[0].id}`, 'named by its seed');
      assert.deepEqual(
        cluster.meta.stationIds,
        stations.slice(0, 3).map((s) => s.id),
      );
      // At the mean of its stations, sized by its count, news blue.
      const { lon, lat } = toLonLatH(cluster.pos, WGS84);
      assert.ok(
        Math.abs(lon + 96.9933) < 1e-3 && Math.abs(lat - 29.9933) < 1e-3,
      );
      assert.equal(cluster.pixelSize, 8 + Math.log2(3));
      assert.equal(cluster.outlineWidth, 2);
      assert.deepEqual(
        shown(),
        [`radio:${stations[3].id}`],
        'only the lone one',
      );
      // The seed identifies the cluster; picking expands it to every member.
      assert.equal(
        radioStationIdFromPick({
          id: { set: clusters.spec.id, id: cluster.id },
        }),
        stations[0].id,
      );
      // Its badge is published with it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(radioLayer.getOverlayDiagnostics().clusterTexts.length, 1);

      // Closer in, the stations spread apart: the camera's move clusters
      // them again, and every station shows on its own.
      flat.view.pxPerDegree = 20_000;
      flat.view.height = 200_000;
      for (const cb of flat.listeners) cb();
      assert.equal(clusters.items.size, 0);
      assert.equal(shown().length, 4);
    },
  );
});

test('a filter that hides stations clusters them again at once', async () => {
  const flat = flatRenderer();
  flat.view.pxPerDegree = 250;
  const stations = [
    station(1, -97.0, 30.0, ['news']),
    station(2, -96.98, 30.0, ['news']),
    station(3, -97.0, 29.98, ['jazz']),
  ];
  await withRadioLayer(
    { stations, renderer: flat.renderer },
    async ({ draw }) => {
      const set = (suffix) =>
        [...draw.sets.values()].find(
          (record) => !record.disposed && record.spec.id.endsWith(suffix),
        );
      radioLayer.setFilter('all');
      assert.equal(set(':clusters').items.size, 1);
      radioLayer.setFilter('news');
      assert.equal(
        set(':clusters').items.size,
        1,
        'co-located pairs stay selectable',
      );
      radioLayer.setFilter('genre:jazz');
      assert.equal(
        set(':clusters').items.size,
        0,
        'one station needs no cluster',
      );
      const shown = [...set(':stations').items.values()].filter((i) => i.show);
      assert.deepEqual(
        shown.map((item) => item.id),
        [`radio:${stations[2].id}`],
      );
    },
  );
});

test('six-pixel dots remain individually visible at spacing previously clustered away', async () => {
  const flat = flatRenderer();
  const stations = [
    station(1, -97, 30),
    station(2, -96.98, 30),
    station(3, -96.96, 30),
  ];
  await withRadioLayer({ stations, renderer: flat.renderer }, ({ draw }) => {
    const sets = [...draw.sets.values()];
    const clusters = sets.find((set) => set.spec.id.endsWith(':clusters'));
    const dots = sets.find((set) => set.spec.id.endsWith(':stations'));
    assert.equal(clusters.items.size, 0);
    assert.equal(
      [...dots.items.values()].filter((item) => item.show).length,
      3,
    );
    assert.ok([...dots.items.values()].every((item) => item.pixelSize === 6));
  });
});

test('clicking a co-located pair offers every member without autoplay and choosing either plays it', async () => {
  const flat = flatRenderer();
  const stations = [station(1, -97, 30), station(2, -97, 30)];
  let picked = null;
  let input;
  flat.renderer.query.pick = () => picked;
  flat.renderer.query.drillPick = () => (picked ? [picked] : []);
  try {
    await withRadioLayer(
      {
        stations,
        renderer: flat.renderer,
        beforeInit: (viewer) => {
          input = fakeInput(viewer);
        },
      },
      async ({ draw, playUrls }) => {
        assert.deepEqual(radioLayer.getUIState().stationChoices, []);
        const clusterSet = [...draw.sets.values()].find((set) =>
          set.spec.id.endsWith(':clusters'),
        );
        const [cluster] = clusterSet.items.values();
        assert.ok(cluster, 'even an overlapping pair has a cluster target');
        picked = {
          set: clusterSet.spec.id,
          id: cluster.id,
          meta: cluster.meta,
          surface: false,
        };
        for (const station of stations) {
          const playedBefore = playUrls.length;
          input.click();
          assert.deepEqual(
            radioLayer.getUIState().stationChoices.map((s) => s.id),
            stations.map((s) => s.id),
          );
          assert.equal(
            playUrls.length,
            playedBefore,
            'opening choices never starts audio',
          );
          assert.equal(
            radioLayer.selectStation(station.id, {
              autoplay: true,
              origin: 'user',
            }),
            true,
          );
          await Promise.resolve();
          assert.equal(radioLayer.getUIState().selected.id, station.id);
          assert.equal(playUrls.at(-1), station.streamUrl);
          assert.deepEqual(radioLayer.getUIState().stationChoices, []);
          // The selected marker can cover the cluster; it must reopen all choices.
          picked = {
            set: clusterSet.spec.id.replace(':clusters', ':selected'),
            id: `radio:selected:${station.id}`,
            surface: false,
          };
        }
        input.click();
        radioLayer.clearStationChoices();
        assert.deepEqual(radioLayer.getUIState().stationChoices, []);
        input.click();
        radioLayer.disable();
        assert.deepEqual(radioLayer.getUIState().stationChoices, []);
      },
    );
  } finally {
    input?.destroy();
  }
});

test('Radio label clicks select the station or open cluster choices without picking through other cards', async () => {
  const flat = flatRenderer();
  const stations = [station(1, -97, 30), station(2, -96.5, 30)];
  let input;
  let hit = null;
  flat.renderer.query.pick = () => {
    throw new Error('an overlay label must not pick the scene underneath');
  };
  try {
    await withRadioLayer(
      {
        stations,
        renderer: flat.renderer,
        beforeInit(viewer) {
          input = fakeInput(viewer);
        },
      },
      async ({ playUrls }) => {
        setClickCardHitTest(() => hit);
        const position = fromDegrees(-97, 30);
        const clickEntry = (entry, sourceId = 'radio') => {
          hit = { sourceId, entryId: entry.id, entry };
          input.click();
        };
        clickEntry(
          createRadioSingletonOverlayEntry({ station: stations[0], position }),
        );
        await Promise.resolve();
        assert.equal(radioLayer.getUIState().selected.id, stations[0].id);
        assert.equal(playUrls.at(-1), stations[0].streamUrl);
        const played = playUrls.length;
        clickEntry(
          createRadioClusterOverlayEntry({
            id: 'pair',
            position,
            text: '2 NEWS',
            stationCount: 2,
            stationIds: stations.map(({ id }) => id),
          }),
        );
        assert.deepEqual(
          radioLayer.getUIState().stationChoices.map(({ id }) => id),
          stations.map(({ id }) => id),
        );
        assert.equal(
          playUrls.length,
          played,
          'cluster labels do not autoplay a random member',
        );
        radioLayer.clearStationChoices();
        const selected = createRadioSelectedOverlayEntry(stations[1], position);
        clickEntry(selected, 'another-layer');
        assert.equal(radioLayer.getUIState().selected.id, stations[0].id);
        clickEntry(selected);
        await Promise.resolve();
        assert.equal(radioLayer.getUIState().selected.id, stations[1].id);
        radioLayer.disable();
        const afterDisable = playUrls.length;
        assert.equal(selected.activate(), false);
        assert.equal(playUrls.length, afterDisable);
      },
    );

    test('panning retains on-screen Radio label cohorts, while zooming and viewport exits refresh them', async () => {
      const flat = flatRenderer();
      flat.view.height = 3_000_000;
      const stations = Array.from({ length: 80 }, (_, i) =>
        station(
          i + 1,
          -97.9 + (i % 10) * 0.18,
          30.8 - Math.floor(i / 10) * 0.08,
        ),
      );
      await withRadioLayer({ stations, renderer: flat.renderer }, async () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
        const move = async () => {
          for (const cb of flat.listeners) cb();
          await settle();
          return [...radioLayer.getOverlayDiagnostics().singletonIds];
        };
        await settle();
        const original = [...radioLayer.getOverlayDiagnostics().singletonIds];
        assert.equal(original.length, 64);
        flat.view.lon = -96.8;
        flat.view.offsetX = 50;
        assert.deepEqual(
          await move(),
          original,
          'distance re-ranking during pan does not replace visible labels',
        );
        flat.view.height = 3_200_000;
        const zoomed = await move();
        assert.notDeepEqual(
          zoomed,
          original,
          'zooming refreshes nearest-first priorities',
        );
        flat.view.offsetX = 400;
        const afterExit = await move();
        assert.equal(afterExit.length, 64, 'new labels fill vacated slots');
        assert.notDeepEqual(afterExit, zoomed);
        for (const id of afterExit) {
          const row = stations.find(
            (station) => id === `station:${station.id}`,
          );
          assert.ok(
            (row.lon + 98) * flat.view.pxPerDegree >= flat.view.offsetX,
            'off-screen stations do not consume the bounded cohort',
          );
        }
      });
    });
  } finally {
    setClickCardHitTest(null);
    input?.destroy();
  }
});

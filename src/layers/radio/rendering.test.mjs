import assert from 'node:assert/strict';
import test from 'node:test';
import { fromDegrees, toLonLatH, WGS84 } from '../../geo/ellipsoid.js';
import { radioStationIdFromPick } from './rendering.js';
import {
  radioStationRow,
  withRadioLayer,
} from '../../testSupport/radioLayerHarness.mjs';
import { radioLayer } from '../../data/radio.js';
import { fakeInput } from '../../input/testDoubles.mjs';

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
  const view = { pxPerDegree: 1000, height: 1_000_000 };
  const eye = () => fromDegrees(-97, 30, view.height);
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
            x: (lon + 98) * view.pxPerDegree,
            y: (31 - lat) * view.pxPerDegree,
          };
        },
      },
    },
  };
}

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

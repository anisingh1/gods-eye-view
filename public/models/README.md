# Bundled 3D Models

The 19 bundled 3D models are the project's procedural transit and rail
fleet under [`fleet/`](fleet/), including the `fast_ferry` model. They
are generated from code by the project maintainers, contain no third-party
artwork, and are covered by the repository's [MIT license](../../LICENSE)
like the source code.

| Path | What it holds |
|---|---|
| `fleet/catalog.json` | Every model by name: its file, category, built length, beam and bounds (metres, in Cesium's Z-up model frame: x along the length with the nose toward −X, y across the beam, z up), the clearance below its origin, and its 2D icon class. |
| `fleet/types.json` | Which model draws which vehicle, and at what length: GTFS route types, transit modes and rail categories, with the defaults. |
| `fleet/transit/`, `fleet/ships/fast_ferry.glb`, `fleet/other/` | Transit, rail, ferry and ground-vehicle models, one GLB each (EXT_meshopt_compression and KHR_mesh_quantization, vertex colours, no textures). |

How the layers use them:

- Each layer draws a vehicle with the model its type selects, scaled to the
  type's published length, so every model is drawn life size.
- A transit or rail vehicle's origin is the road or rail top (a monorail or gondola is raised by
  its `transit.elevation` entry, for a source that names those modes).
- Transit and rail models carry a `_TINT` vertex attribute that marks where
  the route or category colour is painted.
- The whole set loads once, up front, when a layer that draws it starts; no
  model is fetched while a session runs.

`src/data/fleetModels.js` reads the set and chooses each vehicle's model;
`src/data/fleetModels.test.mjs` checks that every model `types.json` names is
in the catalog and on disk, and that no GLB exceeds 3 MB.


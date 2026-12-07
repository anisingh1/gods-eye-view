import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { installImageryAntimeridianFix } from './internals.js';
import { createAntimeridianMapping } from './imageryAntimeridian.js';

const {
  Cartographic,
  Rectangle,
  ModelImageryMapping: mapping,
  ImageryCoverage,
  ImageryPipelineStage,
  ImageryLayer,
  ImageryState,
  WebMercatorTilingScheme,
  GeographicTilingScheme,
} = Cesium;
const originalBounds = mapping.computeCartographicBoundingRectangle;
const originalCoordinates = mapping.createTextureCoordinatesForMappedPositions;
const release = installImageryAntimeridianFix(
  Cesium,
  createAntimeridianMapping,
);
after(release);

function scratchPositions(degrees) {
  return {
    *[Symbol.iterator]() {
      const scratch = new Cartographic();
      for (const [longitude, latitude] of degrees) {
        Cartographic.fromDegrees(longitude, latitude, 0, scratch);
        yield scratch;
      }
    },
  };
}

function close(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `${actual} != ${expected}`,
  );
}

test('wrapped bounds stay local with a reused cartographic iterator', () => {
  const positions = scratchPositions([
    [179, 24],
    [-179, 26],
    [179.5, 25],
  ]);
  const result = new Rectangle();
  assert.equal(
    mapping.computeCartographicBoundingRectangle(positions, result),
    result,
  );
  close(result.width, (2 * Math.PI) / 180);
  close(result.height, (2 * Math.PI) / 180);
  assert.ok(result.west > result.east);
  const layer = {
    imageryProvider: {
      tilingScheme: new WebMercatorTilingScheme(),
      minimumLevel: 0,
      maximumLevel: 14,
    },
  };
  const selectLevel =
    Cesium.ModelPrimitiveImagery.prototype._computeImageryLevel;
  assert.equal(selectLevel(layer, originalBounds(positions)), 0);
  assert.ok(selectLevel(layer, result) >= 6);
});

for (const Scheme of [WebMercatorTilingScheme, GeographicTilingScheme]) {
  test(`${Scheme.name}: continuous vertex UVs and both dateline tile columns sample correctly`, (t) => {
    const scheme = new Scheme();
    const bounds = Rectangle.fromDegrees(179, 24, -179, 26);
    const mapped = {
      cartographicPositions: scratchPositions([
        [179.5, 25],
        [-179.5, 25],
      ]),
      numPositions: 2,
      cartographicBoundingRectangle: bounds,
    };
    const uv = mapping.createTextureCoordinatesForMappedPositions(
      mapped,
      scheme.projection,
    );
    close(uv[0], 0.25);
    close(uv[2], 0.75);
    close(uv[1], uv[3]);
    // Include level zero: both halves may share a single world texture.
    for (const level of [0, 3, 8]) {
      const layer = new ImageryLayer({
        tilingScheme: scheme,
        rectangle: scheme.rectangle,
        minimumLevel: 0,
        maximumLevel: 14,
      });
      const coverages = ImageryCoverage.createImageryCoverages(
        bounds,
        layer,
        level,
      );
      t.after(() => {
        for (const coverage of coverages) coverage.imagery.releaseReference();
        layer.destroy();
      });
      const columns = new Set(coverages.map((c) => c.x));
      assert.ok(columns.has(0));
      assert.ok(columns.has(scheme.getNumberOfXTilesAtLevel(level) - 1));
      assert.ok(coverages.every((c) => c.level === level));
      for (const [index, longitude] of [
        [0, 179.5],
        [2, -179.5],
      ]) {
        const visible = coverages.filter(
          ({ textureCoordinateRectangle: r }) =>
            uv[index] >= r.minX &&
            uv[index] <= r.maxX &&
            uv[index + 1] >= r.minY &&
            uv[index + 1] <= r.maxY,
        );
        assert.equal(visible.length, 1);
        const coverage = visible[0];
        coverage.imagery.state = ImageryState.READY;
        coverage.imagery.texture = { destroy() {} };
        const input = ImageryPipelineStage._createImageryInput(
          layer,
          coverage,
          bounds,
          0,
        );
        const transform = input.textureTranslationAndScale;
        const point = scheme.projection.project(
          Cartographic.fromDegrees(longitude, 25),
        );
        const sw = scheme.projection.project(
          Rectangle.southwest(coverage.imagery.rectangle),
        );
        const ne = scheme.projection.project(
          Rectangle.northeast(coverage.imagery.rectangle),
        );
        close(
          uv[index] * transform.z + transform.x,
          (point.x - sw.x) / (ne.x - sw.x),
        );
        close(
          uv[index + 1] * transform.w + transform.y,
          (point.y - sw.y) / (ne.y - sw.y),
        );
      }
    }
  });
}

test('non-wrapping bounds and coordinates keep Cesium behavior', () => {
  const positions = scratchPositions([
    [-123, 24],
    [-121, 26],
  ]);
  const bounds = mapping.computeCartographicBoundingRectangle(positions);
  assert.deepEqual(bounds, originalBounds(positions));
  const mapped = {
    cartographicPositions: positions,
    numPositions: 2,
    cartographicBoundingRectangle: bounds,
  };
  const projection = new WebMercatorTilingScheme().projection;
  assert.deepEqual(
    mapping.createTextureCoordinatesForMappedPositions(mapped, projection),
    originalCoordinates(mapped, projection),
  );
});

test('wrapped coverage respects hidden layers and regional source bounds', () => {
  const scheme = new WebMercatorTilingScheme();
  const layer = new ImageryLayer({
    tilingScheme: scheme,
    rectangle: Rectangle.fromDegrees(178, 20, 180, 30),
    maximumLevel: 14,
  });
  const bounds = Rectangle.fromDegrees(179, 24, -179, 26);
  layer.show = false;
  assert.deepEqual(
    ImageryCoverage.createImageryCoverages(bounds, layer, 3),
    [],
  );
  layer.show = true;
  const coverages = ImageryCoverage.createImageryCoverages(bounds, layer, 3);
  assert.ok(coverages.length > 0);
  assert.ok(
    coverages.every(
      (c) => c.x === 7 && c.textureCoordinateRectangle.maxX <= 0.5 + 1e-6,
    ),
  );
  for (const coverage of coverages) coverage.imagery.releaseReference();
  layer.destroy();
});

test('installation is shared, idempotently released and restored on the last release', () => {
  const fake = {
    ModelImageryMapping: {
      computeCartographicBoundingRectangle() {},
      createTextureCoordinatesForMappedPositions() {},
    },
    ImageryCoverage: { createImageryCoverages() {} },
    ImageryPipelineStage: { _createImageryInput() {} },
  };
  const initial = fake.ModelImageryMapping.computeCartographicBoundingRectangle;
  const first = installImageryAntimeridianFix(fake, createAntimeridianMapping);
  const fixed = fake.ModelImageryMapping.computeCartographicBoundingRectangle;
  const second = installImageryAntimeridianFix(fake, createAntimeridianMapping);
  assert.notEqual(fixed, initial);
  assert.equal(
    fake.ModelImageryMapping.computeCartographicBoundingRectangle,
    fixed,
  );
  first();
  first();
  assert.equal(
    fake.ModelImageryMapping.computeCartographicBoundingRectangle,
    fixed,
  );
  const foreign = () => {};
  fake.ImageryCoverage.createImageryCoverages = foreign;
  second();
  assert.equal(
    fake.ModelImageryMapping.computeCartographicBoundingRectangle,
    initial,
  );
  assert.equal(fake.ImageryCoverage.createImageryCoverages, foreign);
  assert.throws(
    () => installImageryAntimeridianFix({}, createAntimeridianMapping),
    /mapping is unavailable/,
  );
});

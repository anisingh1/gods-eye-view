import { Cartesian3, Cartographic, Rectangle } from 'cesium';

const TURN = 2 * Math.PI;
const wrapped = (rectangle) => rectangle.west > rectangle.east;
const unwrapped = (rectangle) =>
  new Rectangle(
    rectangle.west,
    rectangle.south,
    rectangle.east + TURN,
    rectangle.north,
  );

function projectedBounds(rectangle, projection) {
  const southwest = projection.project(
    new Cartographic(rectangle.west, rectangle.south),
  );
  const northeast = projection.project(
    new Cartographic(rectangle.east, rectangle.north),
  );
  return {
    west: southwest.x,
    width: northeast.x - southwest.x,
    south: southwest.y,
    height: northeast.y - southwest.y,
  };
}

/**
 * Keep bounds, vertex UVs, tile coverage and sampling transforms in the same
 * unwrapped coordinate space. Ordinary primitives use Cesium's existing path.
 */
export function createAntimeridianMapping(original) {
  const easternCoverages = new WeakSet();
  return {
    bounds(positions, result) {
      const bounds = original.bounds(positions, result);
      if (bounds.east - bounds.west <= Math.PI) return bounds;
      let west = Infinity;
      let east = -Infinity;
      for (const position of positions) {
        const longitude =
          position.longitude < 0
            ? position.longitude + TURN
            : position.longitude;
        west = Math.min(west, longitude);
        east = Math.max(east, longitude);
      }
      if (east - west < bounds.east - bounds.west) {
        bounds.west = west > Math.PI ? west - TURN : west;
        bounds.east = east > Math.PI ? east - TURN : east;
      }
      return bounds;
    },
    coordinates(mapped, projection) {
      const bounds = mapped.cartographicBoundingRectangle;
      if (!wrapped(bounds)) return original.coordinates(mapped, projection);
      const projected = projectedBounds(unwrapped(bounds), projection);
      const coordinates = new Float32Array(mapped.numPositions * 2);
      const position = new Cartographic();
      const point = new Cartesian3();
      let index = 0;
      for (const cartographic of mapped.cartographicPositions) {
        Cartographic.clone(cartographic, position);
        if (position.longitude < bounds.west) position.longitude += TURN;
        projection.project(position, point);
        coordinates[index++] = Math.max(
          0,
          Math.min(1, (point.x - projected.west) / projected.width),
        );
        coordinates[index++] =
          projected.height === 0
            ? 0
            : Math.max(
                0,
                Math.min(1, (point.y - projected.south) / projected.height),
              );
      }
      return coordinates;
    },
    coverages(bounds, layer, level) {
      if (!wrapped(bounds)) return original.coverages(bounds, layer, level);
      if (!layer.show) return [];
      const scheme = layer.imageryProvider.tilingScheme;
      const projection = scheme.projection;
      const whole = projectedBounds(unwrapped(bounds), projection);
      const imageryBounds = Rectangle.intersection(
        layer.rectangle,
        layer.imageryProvider.rectangle,
      );
      if (!imageryBounds) return [];
      const coverages = [];
      for (const eastern of [false, true]) {
        const part = new Rectangle(
          eastern ? -Math.PI : bounds.west,
          bounds.south,
          eastern ? bounds.east : Math.PI,
          bounds.north,
        );
        if (
          part.east <= part.west ||
          !Rectangle.intersection(part, imageryBounds)
        )
          continue;
        const shifted = Rectangle.clone(part);
        if (eastern) {
          shifted.west += TURN;
          shifted.east += TURN;
        }
        const local = projectedBounds(shifted, projection);
        for (const coverage of original.coverages(part, layer, level)) {
          const uv = coverage.textureCoordinateRectangle;
          uv.minX =
            (local.west - whole.west + uv.minX * local.width) / whole.width;
          uv.maxX =
            (local.west - whole.west + uv.maxX * local.width) / whole.width;
          if (eastern) easternCoverages.add(coverage);
          coverages.push(coverage);
        }
      }
      return coverages;
    },
    input(layer, coverage, bounds, attributeIndex) {
      if (!wrapped(bounds))
        return original.input(layer, coverage, bounds, attributeIndex);
      const input = original.input(
        layer,
        coverage,
        unwrapped(bounds),
        attributeIndex,
      );
      if (input && easternCoverages.has(coverage)) {
        const scheme = layer.imageryProvider.tilingScheme;
        const world = scheme.rectangleToNativeRectangle(
          new Rectangle(-Math.PI, -Math.PI / 4, Math.PI, Math.PI / 4),
        );
        const image = scheme.rectangleToNativeRectangle(
          coverage.imagery.rectangle,
        );
        input.textureTranslationAndScale.x -=
          (world.east - world.west) / image.width;
      }
      return input;
    },
  };
}

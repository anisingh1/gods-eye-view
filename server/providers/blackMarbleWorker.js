import { parentPort, workerData } from 'node:worker_threads';
import {
  mkdir,
  readFile,
  rename,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  FIELD_ROOT,
  NATIVE_SIZE,
  OVERVIEW_CELL,
  RASTER_VERSION,
  cellBounds,
  overlaps,
  renderGlobalTile,
  radiancePixels,
  tileBounds,
} from './blackMarbleRaster.js';

sharp.cache(false);
sharp.concurrency(1);
const { root, cells, fingerprint } = workerData;
const prepared = path.join(root, 'prepared');
const manifestPath = path.join(prepared, 'manifest.json');
const overviewPath = path.join(prepared, 'overview.png');
const rasterPath = (tile) => path.join(prepared, `${tile}.png`);
const native = new Map();
let overview;

async function exists(file) {
  try {
    return (await stat(file)).size > 8;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function publish(file, bytes) {
  await writeFile(`${file}.part`, bytes);
  await rename(`${file}.part`, file);
}

async function cachedManifest() {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.fingerprint !== fingerprint || !(await exists(overviewPath)))
      return null;
    for (const cell of cells)
      if (!(await exists(rasterPath(cell.tile)))) return null;
    return manifest;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function prepare() {
  await mkdir(prepared, { recursive: true });
  const previous = await cachedManifest();
  if (previous) return previous;
  const space = await statfs(root);
  if (space.bavail * space.bsize < 2 * 1024 ** 3)
    throw Object.assign(new Error('Raster preparation needs 2 GiB free'), {
      code: 'insufficient_space',
    });
  const h5 = await import('h5wasm/node');
  await h5.ready;
  const width = OVERVIEW_CELL * 36;
  const height = OVERVIEW_CELL * 18;
  const world = Buffer.alloc(width * height * 4);
  for (let index = 0; index < cells.length; index++) {
    const cell = cells[index];
    const output = rasterPath(cell.tile);
    const record = `${output}.json`;
    let reusable = false;
    try {
      const saved = JSON.parse(await readFile(record, 'utf8'));
      reusable =
        saved.sha256 === cell.sha256 &&
        (saved.version ?? 1) === RASTER_VERSION &&
        (await exists(output));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!reusable) {
      const file = new h5.File(path.join(root, 'raw', cell.name), 'r');
      try {
        const field = (name) => {
          const dataset = file.get(FIELD_ROOT + name);
          if (
            !dataset ||
            dataset.shape?.length !== 2 ||
            dataset.shape.some((n) => n !== NATIVE_SIZE)
          )
            throw new Error('Unexpected NASA raster dimensions');
          return dataset;
        };
        const radiance = field('Gap_Filled_DNB_BRDF-Corrected_NTL');
        const attribute = (name) => {
          const value = radiance.attrs[name]?.value;
          const scalar = typeof value === 'number' ? value : value?.[0];
          if (!Number.isFinite(scalar))
            throw new Error('Missing NASA radiance scaling');
          return scalar;
        };
        const rgba = radiancePixels(
          radiance.value,
          field('Latest_High_Quality_Retrieval').value,
          field('Mandatory_Quality_Flag').value,
          attribute('scale_factor'),
          attribute('offset'),
        );
        await publish(
          output,
          await sharp(rgba, {
            raw: { width: NATIVE_SIZE, height: NATIVE_SIZE, channels: 4 },
          })
            .png({ compressionLevel: 3 })
            .toBuffer(),
        );
        await publish(
          record,
          JSON.stringify({ sha256: cell.sha256, version: RASTER_VERSION }),
        );
      } finally {
        file.close();
      }
    }
    const small = await sharp(output)
      .resize(OVERVIEW_CELL, OVERVIEW_CELL)
      .ensureAlpha()
      .raw()
      .toBuffer();
    const bbox = cellBounds(cell.tile);
    const left = ((bbox[0] + 180) / 10) * OVERVIEW_CELL;
    const top = ((90 - bbox[3]) / 10) * OVERVIEW_CELL;
    for (let row = 0; row < OVERVIEW_CELL; row++)
      small.copy(
        world,
        ((top + row) * width + left) * 4,
        row * OVERVIEW_CELL * 4,
        (row + 1) * OVERVIEW_CELL * 4,
      );
    parentPort.postMessage({
      type: 'progress',
      completedFiles: index + 1,
      totalFiles: cells.length,
    });
  }
  await publish(
    overviewPath,
    await sharp(world, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer(),
  );
  const dates = cells.map((cell) => cell.date.slice(0, 10)).sort();
  const manifest = {
    fingerprint,
    dateRange: [dates.at(0), dates.at(-1)],
    totalFiles: cells.length,
  };
  await publish(manifestPath, JSON.stringify(manifest));
  return manifest;
}

async function loadRaster(tile) {
  const file = tile === 'overview' ? overviewPath : rasterPath(tile);
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    tile,
    data,
    width: info.width,
    height: info.height,
    bbox: tile === 'overview' ? [-180, -90, 180, 90] : cellBounds(tile),
  };
}

async function tile(at) {
  let rasters;
  if (at.z <= 4) {
    overview ??= loadRaster('overview');
    rasters = [await overview];
  } else {
    const box = tileBounds(at);
    const matching = cells.filter((cell) =>
      overlaps(cellBounds(cell.tile), box),
    );
    rasters = [];
    for (const cell of matching) {
      let promise = native.get(cell.tile);
      if (!promise) {
        promise = loadRaster(cell.tile);
        native.set(cell.tile, promise);
        promise.catch(() => native.delete(cell.tile));
      } else {
        native.delete(cell.tile);
        native.set(cell.tile, promise);
      }
      rasters.push(await promise);
      while (native.size > 4) native.delete(native.keys().next().value);
    }
  }
  return sharp(renderGlobalTile(at, rasters), {
    raw: { width: 256, height: 256, channels: 4 },
  })
    .png()
    .toBuffer();
}

try {
  const manifest = await prepare();
  parentPort.postMessage({ type: 'ready', ...manifest });
  let queue = Promise.resolve();
  parentPort.on('message', ({ id, at }) => {
    queue = queue.then(async () => {
      try {
        const bytes = await tile(at);
        parentPort.postMessage({ type: 'tile', id, bytes });
      } catch {
        parentPort.postMessage({ type: 'tile-error', id });
      }
    });
  });
} catch (error) {
  console.warn('[BlackMarble] Raster preparation failed:', error.message);
  parentPort.postMessage({
    type: 'failed',
    issue:
      error.code === 'insufficient_space'
        ? error.code
        : 'raster_preparation_failed',
  });
}

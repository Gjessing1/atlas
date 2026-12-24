import { DEPTH_MAXZOOM, depthTilesUrl, type BBox, type LayerMeta, tr } from '@atlas/core';
import { decodeDepthTile, worldBox, type DepthFeatures } from './depthFeatures.js';

/**
 * Where depth data comes from: the server on the web, a kept area first on
 * Android. Everything that measures a course goes through this one seam.
 */
export interface DepthSource {
  /**
   * The charted shapes touching a box. Empty lists mean the data holds nothing
   * there, which is not a clear sea. Rejects with `DepthUnavailableError` when
   * the data could not be read, so that the two cannot be taken for each other.
   */
  near(bbox: BBox): Promise<DepthFeatures>;
}

/** The depth data could not be read: no connection and no kept copy here. */
export class DepthUnavailableError extends Error {
  constructor(message = tr('depth data could not be read'), options?: ErrorOptions) {
    super(message, options);
    this.name = 'DepthUnavailableError';
  }
}

/**
 * Reads one tile of the archive's deepest zoom, uncompressed. Null when the
 * archive has no such tile; throws when it could not be asked.
 */
export type DepthTileReader = (z: number, x: number, y: number) => Promise<Uint8Array | null>;

interface TileResponse {
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

/** Asks the server, which answers 204 where the archive has no tile. */
export function serverDepthTiles(
  origin: string,
  meta: Pick<LayerMeta, 'vectorTiles'>,
  fetchTile: (url: string) => Promise<TileResponse>,
): DepthTileReader {
  const template = depthTilesUrl(origin, meta);
  return async (z, x, y) => {
    const response = await fetchTile(
      template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)),
    );
    if (response.status === 204) return null;
    // A 404 is a server without the archive, not a place without depths.
    if (!response.ok) throw new DepthUnavailableError(`depth tile: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** Most tiles one question may take: about 12 × 12 km, far more than any look ahead. */
const MAX_TILES = 64;

export function tileDepthSource(
  readTile: DepthTileReader,
  options: { cachedTiles?: number } = {},
): DepthSource {
  const { cachedTiles = 24 } = options;
  const z = DEPTH_MAXZOOM;
  const side = 2 ** z;
  // Decoded once: the boat asks about the same few tiles every second.
  const cache = new Map<string, Promise<DepthFeatures | null>>();

  const load = (x: number, y: number): Promise<DepthFeatures | null> => {
    const key = `${x}/${y}`;
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const tile = readTile(z, x, y).then((bytes) =>
      bytes && bytes.length > 0 ? decodeDepthTile(bytes, { z, x, y }) : null,
    );
    cache.set(key, tile);
    // A failed read is asked again next time.
    tile.catch(() => {
      if (cache.get(key) === tile) cache.delete(key);
    });
    while (cache.size > cachedTiles) cache.delete(cache.keys().next().value!);
    return tile;
  };

  return {
    async near(bbox) {
      const [west, north, east, south] = worldBox(bbox);
      const clamp = (value: number) => Math.min(side - 1, Math.max(0, Math.floor(value * side)));
      const [minX, minY, maxX, maxY] = [clamp(west), clamp(north), clamp(east), clamp(south)];
      if ((maxX - minX + 1) * (maxY - minY + 1) > MAX_TILES) {
        throw new RangeError(tr('that is too large an area to read depths for at once'));
      }
      const wanted: Promise<DepthFeatures | null>[] = [];
      for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) wanted.push(load(x, y));
      const tiles = await Promise.allSettled(wanted);
      const found = tiles.flatMap((tile) =>
        tile.status === 'fulfilled' && tile.value ? [tile.value] : [],
      );
      // A tile out of reach leaves a hole, which reads as unknown depth. It must not
      // take with it the rock that the tile beside it does hold.
      const failed = tiles.find((tile) => tile.status === 'rejected');
      if (failed && found.length === 0) {
        const error: unknown = failed.reason;
        throw error instanceof DepthUnavailableError
          ? error
          : new DepthUnavailableError(undefined, { cause: error });
      }
      const touches = ([w, n, e, s]: readonly [number, number, number, number]) =>
        w <= east && e >= west && n <= south && s >= north;
      return {
        areas: found.flatMap((tile) => tile.areas.filter((area) => touches(area.bounds))),
        surveys: found.flatMap((tile) => tile.surveys.filter((area) => touches(area.bounds))),
        points: found.flatMap((tile) =>
          tile.points.filter(({ x, y }) => x >= west && x <= east && y >= north && y <= south),
        ),
      };
    },
  };
}

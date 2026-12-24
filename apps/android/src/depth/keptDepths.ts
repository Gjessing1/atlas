import { bboxCovers, packDepthFile, tileBBox, type BBox, type LatLng } from '@atlas/core';
import { DepthUnavailableError, type DepthTileReader } from '@atlas/navigation';
import { PMTiles, type Source } from 'pmtiles';

import type { LocalPack } from '../regions/packs';

/** Reads part of a file. Shorter than asked for at the end of it. */
export type ReadRange = (uri: string, offset: number, length: number) => Promise<Uint8Array>;

/** `file://` address of a kept area's depth archive, or null where it has none. */
export function keptDepthUri(pack: LocalPack): string | null {
  const file = packDepthFile(pack.manifest);
  return file ? `${pack.dir.replace(/\/+$/, '')}/${file.path}` : null;
}

/** The kept areas with depths, newest first. */
export function packsWithDepths(packs: readonly LocalPack[]): LocalPack[] {
  return packs
    .filter((pack) => keptDepthUri(pack) !== null)
    .sort((a, b) => b.manifest.builtAt - a.manifest.builtAt);
}

/** The kept area that draws the depths where the map is looking: one that fills the view, if any. */
export function packForView(
  packs: readonly LocalPack[],
  center: LatLng | null,
  view: BBox | null,
): { pack: LocalPack; whole: boolean } | null {
  if (!center) return null;
  const point = { sw: center, ne: center };
  const here = packs.filter(({ manifest }) => bboxCovers(manifest.bbox, point));
  const whole = view && here.find(({ manifest }) => bboxCovers(manifest.bbox, view));
  if (whole) return { pack: whole, whole: true };
  return here[0] ? { pack: here[0], whole: false } : null;
}

const overlaps = (a: BBox, b: BBox) =>
  a.sw.lat < b.ne.lat && a.ne.lat > b.sw.lat && a.sw.lng < b.ne.lng && a.ne.lng > b.sw.lng;

export function openArchive(uri: string, read: ReadRange): PMTiles {
  const source: Source = {
    getKey: () => uri,
    getBytes: async (offset, length) => {
      const bytes = await read(uri, offset, length);
      return {
        data: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer,
      };
    },
  };
  return new PMTiles(source);
}

/**
 * Depth tiles from the kept areas first, then from the server.
 *
 * Kept areas hold whole tiles, every one that touches their rectangle. A tile
 * missing from one that touches it is therefore missing from the source too, and
 * is not asked for again: at sea that question can hang for a long time.
 */
export function depthTileReader(
  packs: readonly LocalPack[],
  read: ReadRange,
  server: DepthTileReader | null,
): DepthTileReader {
  const kept = packsWithDepths(packs).map((pack) => ({
    bbox: pack.manifest.bbox,
    archive: openArchive(keptDepthUri(pack)!, read),
  }));
  return async (z, x, y) => {
    const box = tileBBox(z, x, y);
    let answered = false;
    for (const { bbox, archive } of kept) {
      if (!overlaps(bbox, box)) continue;
      try {
        const tile = await archive.getZxy(z, x, y);
        if (tile) return new Uint8Array(tile.data);
        answered = true;
      } catch {
        // A damaged file: another kept area or the server may still know.
      }
    }
    if (answered) return null;
    if (!server) throw new DepthUnavailableError();
    return server(z, x, y);
  };
}

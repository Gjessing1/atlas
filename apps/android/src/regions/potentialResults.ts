import type { PotentialCache, PotentialSpotsQuery } from '@atlas/app-hooks';
import { packLayerFile, packUnzipDir, tr } from '@atlas/core';
import {
  cellAt,
  cellId,
  cellsForBbox,
  explainSurfacePoint,
  readShortlist,
  SIGNAL_NODATA,
  standProtection,
  type Cell,
  type PackedPotentialCell,
  type PotentialExplainResponse,
  type PotentialSpotsResponse,
  type SurfaceRead,
} from '@atlas/potential';
import * as FileSystem from 'expo-file-system/legacy';
import { gunzipSync } from 'fflate';

import {
  potentialExplainCache,
  recentPotentialSpotsCache,
  recentShortlist,
} from '../layers/fishingCache';
import type { LocalPack } from './packs';
import { base64ToBytes } from './sha256';

export function resultPack(packs: readonly LocalPack[], layer: string, target: string, id: string) {
  // When overlapping packs cover a point, use the most recently downloaded
  // surface. Older tile-only downloads remain drawable.
  let newest: { pack: LocalPack; dir: string } | undefined;
  for (const pack of packs) {
    const file = packLayerFile(pack.manifest, layer, target);
    if (file?.offlineResults !== 1 || !file.cells?.includes(id)) continue;
    if (!newest || pack.manifest.builtAt > newest.pack.manifest.builtAt) {
      newest = { pack, dir: `${pack.dir}/${packUnzipDir(file)}` };
    }
  }
  return newest;
}

interface LocalSurface extends SurfaceRead {
  readonly protection: PackedPotentialCell['protection'];
}

export function createPotentialResults(packs: readonly LocalPack[]): {
  spots: PotentialCache<PotentialSpotsQuery, PotentialSpotsResponse>;
  explain: PotentialCache<string, PotentialExplainResponse>;
} {
  // Reuse a few recently read cells when panning and tapping around a shortlist.
  // A new pack list creates a new reader, so removing or refreshing a download
  // drops its entries immediately.
  const loading = new Map<string, Promise<LocalSurface | null>>();
  function read(cell: Cell, layer: string, target: string): Promise<LocalSurface | null> {
    const id = cellId(cell);
    const root = resultPack(packs, layer, target, id)?.dir;
    if (!root) return Promise.resolve(null);
    const uri = `${root}/results-v1/${id}`;
    const previous = loading.get(uri);
    if (previous) return previous;
    const result = (async () => {
      const { manifest, descriptions, protection } = JSON.parse(
        await FileSystem.readAsStringAsync(`${uri}.json`),
      ) as PackedPotentialCell;
      if (manifest.cell !== id || manifest.layer !== layer || manifest.target !== target)
        return null;
      const blob = manifest.signals
        ? gunzipSync(
            base64ToBytes(
              await FileSystem.readAsStringAsync(`${uri}.signals.gz`, {
                encoding: FileSystem.EncodingType.Base64,
              }),
            ),
          )
        : null;
      if (blob && blob.length !== manifest.signals!.pixels ** 2 * manifest.signals!.planes.length)
        return null;
      return {
        cell,
        manifest,
        blob,
        protection,
        describeSignal: (key: string, value: number) =>
          descriptions[key]?.[Math.round(value * (SIGNAL_NODATA - 1))] ?? undefined,
      };
    })().catch(() => null);
    loading.set(uri, result);
    if (loading.size > 6) loading.delete(loading.keys().next().value!);
    void result.then((surface) => {
      if (!surface && loading.get(uri) === result) loading.delete(uri);
    });
    return result;
  }

  return {
    explain: {
      async read(url) {
        const recent = await potentialExplainCache.read(url);
        if (recent) return recent;
        const match = /\/api\/potential\/([^/]+)\/([^/]+)\/explain\?lat=([^&]+)&lng=([^&]+)$/.exec(
          url,
        );
        if (!match) return null;
        const at = { lat: Number(match[3]), lng: Number(match[4]) };
        const layer = decodeURIComponent(match[1]!);
        const target = decodeURIComponent(match[2]!);
        const surface = await read(cellAt(at.lat, at.lng), layer, target);
        return surface
          ? explainSurfacePoint(surface.manifest, surface.blob, at, surface.describeSignal)
          : null;
      },
      write: potentialExplainCache.write,
    },
    spots: {
      async read(query) {
        const recent = await recentShortlist(query, true);
        if (recent) return recent;
        const { bbox, layer, target, limit, areas, lake, from } = query;
        const cells = cellsForBbox(bbox);
        const surfaces: LocalSurface[] = [];
        // Read sequentially to bound base64 and unzip allocations on a phone.
        for (const cell of cells) {
          const surface = await read(cell, layer, target);
          if (surface) surfaces.push(surface);
        }
        if (surfaces.length === 0) return recentPotentialSpotsCache.read(query);
        const vocabulary = surfaces[0]!.manifest.vocabulary;
        const response = readShortlist({
          layer,
          target,
          vocabulary,
          bbox,
          limit,
          ...(areas ? { areas } : {}),
          lake,
          ...(from ? { from } : {}),
          surfaces,
          cells: surfaces.length,
        });
        const partial = surfaces.length < cells.length;
        const coverage = partial
          ? tr('Download covers {count} of {count2} areas in view.', {
              count: surfaces.length,
              count2: cells.length,
            })
          : tr('Ranked from your area download.');
        const protection = new Map(
          surfaces.map((surface) => [surface.manifest.cell, surface.protection]),
        );
        return {
          ...response,
          spots: response.spots.map((spot) =>
            spot.stand
              ? {
                  ...spot,
                  stand: {
                    ...spot.stand,
                    protection: standProtection(spot.position, protection.get(spot.cell) ?? null),
                  },
                }
              : spot,
          ),
          note: [coverage, response.note].filter(Boolean).join(' '),
        };
      },
      write: recentPotentialSpotsCache.write,
    },
  };
}

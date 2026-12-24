import { stat } from 'node:fs/promises';
import path from 'node:path';
import {
  DEPTH_ARCHIVE,
  DEPTH_MAXZOOM,
  DEPTH_MINZOOM,
  parseDepthDates,
  SHALLOW_WATER_ID,
  type DepthDates,
  type LayerMeta,
} from '@atlas/core';
import { PMTiles } from 'pmtiles';
import { NodeFileSource } from './tiles-api.js';

/**
 * The catalog row for the depth archive built by infrastructure/depth. It is
 * offered exactly while the archive is there and says how old its data is: depths
 * without a date are not shown at all.
 */
export function depthLayerMeta({ dataDate, wreckDate }: DepthDates): LayerMeta {
  return {
    id: SHALLOW_WATER_ID,
    rev: 1,
    title: 'Shallow water',
    description:
      'Kartverket’s charted depths, shaded for your boat’s draft. Shows rocks, wrecks and water nobody has surveyed.',
    group: 'Water & depth',
    attribution: '© Kartverket',
    metadataUrl:
      'https://kartkatalog.geonorge.no/metadata/sjoekart-dybdedata/2751aacf-5472-4850-a208-3532a51c529a',
    maxzoom: DEPTH_MAXZOOM,
    minzoom: DEPTH_MINZOOM,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'A second opinion beside the official chart: Kartverket has not approved these data for navigation. ' +
      'The Norwegian coast only, no lakes. Depths are from chart datum, without the tide. An area is judged by ' +
      'the shallowest it can be, and the hatched water has no known depth.',
    options: [
      {
        key: 'quality',
        label: 'Old surveys',
        defaultValue: 'on',
        choices: [
          { value: 'on', label: 'Old surveys marked' },
          { value: 'off', label: 'Not marked' },
        ],
      },
    ],
    profiles: ['boat', 'fishing'],
    vector: true,
    vectorTiles: {
      archive: DEPTH_ARCHIVE,
      minzoom: DEPTH_MINZOOM,
      maxzoom: DEPTH_MAXZOOM,
      dataDate,
      ...(wreckDate ? { wreckDate } : {}),
    },
  };
}

export const depthArchivePath = (dataDir: string) =>
  path.join(dataDir, 'tiles', `${DEPTH_ARCHIVE}.pmtiles`);

/** Reads the row anew when the archive is replaced, so an update needs no restart. */
export function createDepthCatalog(archive: string): () => Promise<LayerMeta[]> {
  let known: { key: string; metas: LayerMeta[] } | null = null;
  return async () => {
    const info = await stat(archive).catch(() => null);
    if (!info) return [];
    const key = `${archive}:${info.mtimeMs}:${info.size}`;
    if (known?.key === key) return known.metas;
    const source = new NodeFileSource(archive, key);
    try {
      const dates = parseDepthDates(await new PMTiles(source).getMetadata());
      known = { key, metas: dates ? [depthLayerMeta(dates)] : [] };
      return known.metas;
    } catch {
      // Being replaced, or damaged: ask again next time.
      return [];
    } finally {
      await source.dispose();
    }
  };
}

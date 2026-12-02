import type { PotentialCache, PotentialSpotsQuery } from '@atlas/app-hooks';
import { bboxContains, bboxCovers } from '@atlas/core';
import type { PotentialExplainResponse, PotentialSpotsResponse } from '@atlas/potential';
import * as FileSystem from 'expo-file-system/legacy';

import { viewBbox } from '../regions/potentialPack';

type Entry<Query, Data> = { query: Query; data: Data };

/**
 * Rebuildable, device-only snapshots that survive a restart. The list is
 * bounded and writes are serialised so two quick taps cannot lose an entry.
 * Android renames the completed scratch file over the previous copy.
 */
function recent<Query, Data>(name: string, limit: number, key: (query: Query) => string) {
  const uri = `${FileSystem.documentDirectory}fishing-${name}-v1.json`;
  let entries: Promise<Entry<Query, Data>[]> | undefined;
  let pending = Promise.resolve();
  const load = () =>
    (entries ??= FileSystem.readAsStringAsync(uri)
      .then((raw) => JSON.parse(raw) as Entry<Query, Data>[])
      .then((value) => (Array.isArray(value) ? value.slice(0, limit) : []))
      .catch(() => []));

  return {
    load,
    write(query: Query, data: Data): Promise<void> {
      const save = pending.then(async () => {
        const prev = await load();
        const id = key(query);
        const next = [{ query, data }, ...prev.filter((entry) => key(entry.query) !== id)].slice(
          0,
          limit,
        );
        entries = Promise.resolve(next);
        await FileSystem.writeAsStringAsync(`${uri}.tmp`, JSON.stringify(next));
        await FileSystem.moveAsync({ from: `${uri}.tmp`, to: uri });
      });
      pending = save.catch(() => undefined);
      return save;
    },
  };
}

const explain = recent<string, PotentialExplainResponse>('explain', 96, (url) => url);

export const fishingExplainCache: PotentialCache<string, PotentialExplainResponse> = {
  async read(url) {
    const data = (await explain.load()).find((entry) => entry.query === url)?.data;
    return data?.vocabulary === 'fishing' && data.band !== null ? data : null;
  },
  write: explain.write,
};

const surfaceKey = ({ origin, layer, target, limit }: PotentialSpotsQuery) =>
  JSON.stringify([origin, layer, target, limit]);

const frameKey = (query: PotentialSpotsQuery) =>
  `${surfaceKey(query)}/${query.bbox.map((coord) => coord.toFixed(4)).join(',')}`;

const shortlists = recent<PotentialSpotsQuery, PotentialSpotsResponse>('spots', 40, frameKey);

export const fishingSpotsCache: PotentialCache<PotentialSpotsQuery, PotentialSpotsResponse> = {
  async read(query) {
    const all = await shortlists.load();
    const exact = frameKey(query);
    const surface = surfaceKey(query);
    const inView = viewBbox(query.bbox);
    const saved =
      all.find((entry) => frameKey(entry.query) === exact) ??
      all.find(
        (entry) =>
          surfaceKey(entry.query) === surface && bboxCovers(viewBbox(entry.query.bbox), inView),
      );
    if (saved?.data.vocabulary !== 'fishing' || saved.data.mode !== 'habitat') return null;
    return {
      ...saved.data,
      // A narrower view can reuse the candidates it contains, in their saved
      // order. Their ranks belong to the original frame.
      spots: saved.data.spots.filter((spot) => bboxContains(inView, spot.position)),
    };
  },
  write: shortlists.write,
};

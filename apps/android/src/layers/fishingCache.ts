import type { PotentialCache, PotentialSpotsQuery } from '@atlas/app-hooks';
import { bboxContains, bboxCovers } from '@atlas/core';
import {
  explainsPoint,
  type PotentialExplainResponse,
  type PotentialSpotsResponse,
} from '@atlas/potential';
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
        await FileSystem.writeAsStringAsync(`${uri}.tmp`, JSON.stringify(next));
        await FileSystem.moveAsync({ from: `${uri}.tmp`, to: uri });
        entries = Promise.resolve(next);
      });
      pending = save.catch(() => undefined);
      return save;
    },
  };
}

const explain = recent<string, PotentialExplainResponse>('explain', 96, (url) => url);

export const potentialExplainCache: PotentialCache<string, PotentialExplainResponse> = {
  async read(url) {
    const data = (await explain.load()).find((entry) => entry.query === url)?.data;
    return data && explainsPoint(data) ? data : null;
  },
  write: explain.write,
};

type SavedSpotsQuery = Omit<PotentialSpotsQuery, 'lake'> & { lake?: { id: number } };

const surfaceKey = ({ origin, layer, target, limit }: SavedSpotsQuery) =>
  JSON.stringify([origin, layer, target, limit]);

const frameKey = (query: SavedSpotsQuery) =>
  `${surfaceKey(query)}/${query.bbox.map((coord) => coord.toFixed(4)).join(',')}` +
  (query.areas?.length ? JSON.stringify(query.areas) : '') +
  (query.lake ? `/lake/${query.lake.id}` : '') +
  (query.from ? `/${query.from}` : '');

const shortlists = recent<SavedSpotsQuery, PotentialSpotsResponse>('spots', 40, frameKey);

export function recentShortlist(
  query: PotentialSpotsQuery,
  exactOnly: boolean,
): Promise<PotentialSpotsResponse | null> {
  return shortlists.load().then((all) => {
    const exact = frameKey(query);
    const surface = surfaceKey(query);
    const inView = viewBbox(query.bbox);
    const saved = all.find((entry) => frameKey(entry.query) === exact);
    if (saved) return saved.data;
    // Only fishing historically offered a containing-frame snapshot. Stands
    // need to rank the requested boundary and may pair beyond a narrower view.
    if (exactOnly || query.areas?.length || query.lake) return null;
    const broader = all.find(
      (entry) =>
        entry.data.mode === 'habitat' &&
        !entry.query.lake &&
        entry.query.from === query.from &&
        surfaceKey(entry.query) === surface &&
        bboxCovers(viewBbox(entry.query.bbox), inView),
    );
    return broader
      ? {
          ...broader.data,
          spots: broader.data.spots.filter((spot) => bboxContains(inView, spot.position)),
        }
      : null;
  });
}

export const recentPotentialSpotsCache: PotentialCache<
  PotentialSpotsQuery,
  PotentialSpotsResponse
> = {
  read: (query) => recentShortlist(query, false),
  write: ({ lake, ...query }, data) =>
    shortlists.write(lake ? { ...query, lake: { id: lake.id } } : query, data),
};

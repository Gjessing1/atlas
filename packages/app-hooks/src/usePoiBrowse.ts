import { poiTilesUrl, type LatLng, type PoiCategoryId, type PoiTileResults } from '@atlas/core';
import { useCallback, useMemo } from 'react';

import { usePoiList, type PoiListState } from './usePoiList.js';
import {
  usePoiViewport,
  type PoiViewport,
  type PoiViewportFetch,
  type PoiViewportState,
} from './usePoiViewport.js';

export interface PoiBrowse extends PoiViewportState {
  /** The readable list; the results themselves are what the map pins follow. */
  list: PoiListState;
}

/** The POI layer: live pins for the view, and the list that is read beside them. */
export function usePoiBrowse({
  origin,
  active,
  viewport,
  categories,
  userAt,
  onRefresh,
}: {
  /** The Atlas server; empty for the same origin. */
  origin: string;
  active: boolean;
  viewport: PoiViewport | null;
  categories: readonly PoiCategoryId[];
  /** Where distances are measured from; null shows none. */
  userAt: LatLng | null;
  /** The user asked for a fresh list. */
  onRefresh?: () => void;
}): PoiBrowse {
  const fetchPois = useCallback<PoiViewportFetch>(
    async ({ tiles, categories: wanted, signal }) => {
      const response = await fetch(poiTilesUrl(origin, tiles, wanted), { signal });
      if (!response.ok) throw new Error(`POIs: HTTP ${response.status}`);
      return ((await response.json()) as { tiles: PoiTileResults[] }).tiles;
    },
    [origin],
  );
  const live = usePoiViewport({ active, viewport, categories, fetchPois });
  const { refresh } = live;
  const refreshLive = useCallback(() => {
    onRefresh?.();
    refresh();
  }, [onRefresh, refresh]);
  const list = usePoiList({
    active,
    viewport,
    categories,
    liveResults: live.results,
    loading: live.loading,
    liveRevision: live.revision,
    origin: userAt,
    refreshLive,
  });
  return useMemo(() => ({ ...live, list }), [live, list]);
}

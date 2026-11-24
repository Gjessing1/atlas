import { insetBbox, type LngLatBbox } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/**
 * The part of the map the sidebar leaves visible, for the "In view" list — null while that
 * filter is off. It follows the user's own pans and zooms, not moves the list caused: clicking
 * a row frames its track, and a list that then narrowed to that frame would lose the rows the
 * user was still choosing between.
 */
export function useMapInView(
  map: maplibregl.Map | null,
  panelRef: RefObject<HTMLElement | null>,
  active: boolean,
): LngLatBbox | null {
  const [bbox, setBbox] = useState<LngLatBbox | null>(null);
  useEffect(() => {
    if (!map || !active) {
      setBbox(null);
      return;
    }
    const measure = () => {
      const bounds = map.getBounds();
      const frame = map.getContainer().getBoundingClientRect();
      const panel = panelRef.current?.getBoundingClientRect();
      const left = panel && frame.width > 0 ? (panel.right - frame.left) / frame.width : 0;
      setBbox(
        insetBbox([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()], {
          left: Math.max(0, left),
        }),
      );
    };
    const onMoveEnd = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) measure();
    };
    measure();
    map.on('moveend', onMoveEnd);
    map.on('resize', measure);
    return () => {
      map.off('moveend', onMoveEnd);
      map.off('resize', measure);
    };
  }, [map, panelRef, active]);
  return active ? bbox : null;
}

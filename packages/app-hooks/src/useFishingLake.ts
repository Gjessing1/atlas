import { tr } from '@atlas/core';
import type { LatLng } from '@atlas/core';
import {
  CELL_ZOOM,
  cellId,
  cellsForBbox,
  fishingLakeUrl,
  LAKE_FISHING_LAYER,
  MAX_POTENTIAL_CELLS,
  type FishingLake,
} from '@atlas/potential';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  usePotential,
  type PotentialConnection,
  type PotentialTargetSelection,
  type PotentialView,
} from './usePotential.js';

/** Resolve a tap to the lake register, then prepare any shores outside the viewport. */
export function useFishingLake(
  origin: string,
  selection: PotentialTargetSelection | null,
  viewport: PotentialView | null,
  opts: { enabled: boolean; paused: boolean; connection?: PotentialConnection },
) {
  const enabled = opts.enabled && selection?.layer === LAKE_FISHING_LAYER;
  const canSelect = enabled && (viewport?.zoom ?? 0) >= CELL_ZOOM;
  const [lake, setLake] = useState<FishingLake | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setLake(null);
    setNotice(null);
  }, []);
  useEffect(() => {
    clear();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [clear, enabled, origin]);

  const select = useCallback(
    (at: LatLng) => {
      if (!canSelect) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      setNotice(tr('Looking up lake…'));
      const timeout = setTimeout(() => request.abort(), opts.connection?.timeoutMs ?? 8000);
      void (async () => {
        try {
          const response = await fetch(fishingLakeUrl(origin, at), { signal: request.signal });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const result = (await response.json()) as { lake: FishingLake | null };
          if (pending.current !== request) return;
          if (request.signal.aborted) throw new Error(tr('Lake lookup timed out'));
          if (result.lake) setLake(result.lake);
          setNotice(result.lake ? null : tr('No registered lake at that point.'));
        } catch {
          if (pending.current === request) setNotice(tr('Lake lookup unavailable. Try again.'));
        } finally {
          clearTimeout(timeout);
          if (pending.current === request) pending.current = null;
        }
      })();
    },
    [canSelect, origin, opts.connection?.timeoutMs],
  );

  const selected = enabled ? lake : null;
  const wholeLakeView = useMemo(() => {
    if (!selected) return null;
    return cellsForBbox(selected.bbox, MAX_POTENTIAL_CELLS + 1).length <= MAX_POTENTIAL_CELLS
      ? { bbox: selected.bbox, zoom: CELL_ZOOM }
      : null;
  }, [selected]);
  const extraView = useMemo(() => {
    if (!wholeLakeView || opts.paused) return null;
    const visible = new Set(
      viewport && viewport.zoom >= CELL_ZOOM ? cellsForBbox(viewport.bbox).map(cellId) : [],
    );
    return cellsForBbox(wholeLakeView.bbox).every((cell) => visible.has(cellId(cell)))
      ? null
      : wholeLakeView;
  }, [wholeLakeView, opts.paused, viewport]);
  const preparation = usePotential(
    origin,
    extraView ? selection : null,
    extraView,
    'fishing',
    opts.connection,
  );
  return {
    enabled,
    canSelect,
    lake: selected,
    view: wholeLakeView ?? viewport,
    inViewOnly: Boolean(selected && !wholeLakeView),
    notice: enabled ? notice : null,
    readyKey: preparation.readyKey,
    preparationError: preparation.status === 'error' ? preparation.message : null,
    select,
    clear,
  };
}

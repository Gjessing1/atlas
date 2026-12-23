/**
 * The satellite whose passes are being read, shared by web and Android.
 *
 * Two layers can supply it (the stations and naked-eye set, and Starlink), and each
 * platform draws them its own way. The selection goes into those layers and their
 * elements come back out, so this is two hooks with the platform's layers between them:
 * `useSatelliteSelection` owns the state, `useSelectedSatellite` reads the layers.
 */

import { SATELLITES_ID, STARLINK_ID, type LatLng } from '@atlas/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

export type SatelliteLayerId = typeof SATELLITES_ID | typeof STARLINK_ID;

export interface SatelliteSelection {
  layerId: SatelliteLayerId;
  noradId: number;
  /** Where the passes are predicted for. */
  observer: LatLng;
  observerSource: 'map' | 'location';
}

/** What the selected object's horizon circle is drawn against. */
export interface SatelliteHorizon {
  minElevationDeg: number;
  observer: LatLng;
}

/** What one satellite layer is told about the selection. */
export interface SatelliteLayerSelection {
  noradId: number | null;
  footprint: SatelliteHorizon | null;
}

export interface SatelliteSelectionController {
  selection: SatelliteSelection | null;
  /** The horizon floor, shared by the pass list and the circle on the map. */
  minElevationDeg: number;
  setMinElevationDeg: (degrees: number) => void;
  /** Waiting for a position to predict for. */
  locating: boolean;
  /** The last request for a position gave none. */
  locationError: boolean;
  /** What each layer draws as selected. */
  layers: Readonly<Record<SatelliteLayerId, SatelliteLayerSelection>>;
  select: (layerId: SatelliteLayerId, noradId: number, observer: LatLng) => void;
  clear: () => void;
  observeFrom: (observer: LatLng) => void;
  observeFromMyLocation: () => Promise<void>;
}

const NOT_SELECTED: SatelliteLayerSelection = { noradId: null, footprint: null };

/** `locate`: the platform's position, or null when it is refused or there is no fix. */
export function useSatelliteSelection(
  locate: () => Promise<LatLng | null>,
): SatelliteSelectionController {
  const [selection, setSelection] = useState<SatelliteSelection | null>(null);
  const [minElevationDeg, setMinElevationDeg] = useState(10);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);

  // The horizon circle is drawn against whichever point the passes are predicted for,
  // so switching to "map centre" moves the disc with it.
  const layers = useMemo(() => {
    const selected: SatelliteLayerSelection = selection
      ? {
          noradId: selection.noradId,
          footprint: { minElevationDeg, observer: selection.observer },
        }
      : NOT_SELECTED;
    return {
      [SATELLITES_ID]: selection?.layerId === SATELLITES_ID ? selected : NOT_SELECTED,
      [STARLINK_ID]: selection?.layerId === STARLINK_ID ? selected : NOT_SELECTED,
    };
  }, [selection, minElevationDeg]);

  const select = useCallback((layerId: SatelliteLayerId, noradId: number, observer: LatLng) => {
    setLocationError(false);
    setSelection({ layerId, noradId, observer, observerSource: 'map' });
  }, []);
  const clear = useCallback(() => setSelection(null), []);
  const observeFrom = useCallback((observer: LatLng) => {
    setLocationError(false);
    setSelection((current) => (current ? { ...current, observer, observerSource: 'map' } : null));
  }, []);
  const observeFromMyLocation = useCallback(async () => {
    if (locating) return;
    setLocating(true);
    setLocationError(false);
    try {
      const observer = await locate();
      if (!observer) {
        setLocationError(true);
        return;
      }
      setSelection((current) =>
        current ? { ...current, observer, observerSource: 'location' } : null,
      );
    } catch {
      setLocationError(true);
    } finally {
      setLocating(false);
    }
  }, [locating, locate]);

  return {
    selection,
    minElevationDeg,
    setMinElevationDeg,
    locating,
    locationError,
    layers,
    select,
    clear,
    observeFrom,
    observeFromMyLocation,
  };
}

/** The part of a platform's satellite layer the selection reads. */
export interface SatelliteSource {
  active: boolean;
  elements: readonly { NORAD_CAT_ID: number }[];
  status: 'idle' | 'loading' | 'ready' | 'error';
}

export interface SelectedSatellite<TSource extends SatelliteSource> {
  /** The layer the selection came from; null when nothing is selected. */
  source: TSource | null;
  /** The selected object's current elements; null until its layer has them. */
  element: TSource['elements'][number] | null;
  /** Select an object tapped on the map, unless its layer no longer has it. */
  pick: (hit: { layerId: string; noradId: number }, observer: LatLng) => boolean;
}

export function useSelectedSatellite<TSource extends SatelliteSource>(
  controller: SatelliteSelectionController,
  satellites: TSource,
  starlink: TSource,
): SelectedSatellite<TSource> {
  const { selection, select, clear } = controller;
  const source = selection ? (selection.layerId === SATELLITES_ID ? satellites : starlink) : null;
  const elements: TSource['elements'] | undefined = source?.elements;
  const noradId = selection?.noradId;
  const element = useMemo(
    () => elements?.find((candidate) => candidate.NORAD_CAT_ID === noradId) ?? null,
    [elements, noradId],
  );

  // A selection cannot outlive the layer that supplied it, and a refreshed set may have
  // retired a decayed object.
  const gone = source !== null && (!source.active || (source.status === 'ready' && !element));
  useEffect(() => {
    if (gone) clear();
  }, [gone, clear]);

  const pick = useCallback(
    (hit: { layerId: string; noradId: number }, observer: LatLng) => {
      const layerId = hit.layerId === STARLINK_ID ? STARLINK_ID : SATELLITES_ID;
      const from = layerId === SATELLITES_ID ? satellites : starlink;
      if (!from.elements.some((candidate) => candidate.NORAD_CAT_ID === hit.noradId)) return false;
      select(layerId, hit.noradId, observer);
      return true;
    },
    [satellites, starlink, select],
  );

  return { source, element, pick };
}

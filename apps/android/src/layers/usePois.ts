import { usePoiBrowse, type PoiViewport } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import type { OverlaysController } from './useOverlays';

/**
 * The POI layer, and where its distances are measured from.
 *
 * POI distance is ambient, not navigation state: one fix when the layer opens
 * and another when the user refreshes the list, so the numbers are as old as
 * the list they sit in and no watcher runs for a card nobody opened.
 *
 * It never asks for the permission itself. Turning a layer on is not where a
 * person expects a location prompt; the locate button and navigation are, and
 * once either has been granted this reads the fix they already produced. No
 * permission and no fix are the same ordinary outcome — the rows keep their
 * names and show no distance (the test AVD is always in that state).
 */
export function usePois(
  overlays: OverlaysController,
  serverOrigin: string,
  viewport: PoiViewport | null,
) {
  const [userAt, setUserAt] = useState<LatLng | null>(null);
  const readPosition = useCallback(async () => {
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) return;
      const cached = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
      const position =
        cached ??
        (await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]));
      if (position) {
        setUserAt({ lat: position.coords.latitude, lng: position.coords.longitude });
      }
    } catch {
      // A missing provider or a timed-out fix both simply mean no distance.
    }
  }, []);
  const { poiShown, poiCategories } = overlays;
  useEffect(() => {
    if (poiShown) void readPosition();
  }, [poiShown, readPosition]);
  // Refreshing the list is also the moment to re-ask where the user is.
  const onRefresh = useCallback(() => void readPosition(), [readPosition]);
  const pois = usePoiBrowse({
    origin: serverOrigin,
    active: poiShown,
    viewport,
    categories: poiCategories,
    userAt,
    onRefresh,
  });
  return { ...pois, userAt };
}

export type Pois = ReturnType<typeof usePois>;

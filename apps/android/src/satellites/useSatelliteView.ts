import { useSatelliteSelection, useSelectedSatellite } from '@atlas/app-hooks';
import { SATELLITES_ID, STARLINK_ID } from '@atlas/core';
import * as Location from 'expo-location';
import { useCallback } from 'react';

import type { ActiveOverlay } from '../layers/useOverlays';
import { useSatellites } from '../layers/useSatellites';

/**
 * Curiosities' two sky layers, and the one object in them whose passes are being read.
 *
 * `onLocated`: the user shared their position to predict from, so the map may show it.
 */
export function useSatelliteView(
  overlays: ActiveOverlay[],
  serverOrigin: string,
  onLocated: () => void,
) {
  const locate = useCallback(async () => {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    onLocated();
    return { lat: fix.coords.latitude, lng: fix.coords.longitude };
  }, [onLocated]);
  const controller = useSatelliteSelection(locate);
  const { layers } = controller;
  const satellites = useSatellites(
    overlays,
    serverOrigin,
    SATELLITES_ID,
    layers[SATELLITES_ID].noradId,
    layers[SATELLITES_ID].footprint,
  );
  const starlink = useSatellites(
    overlays,
    serverOrigin,
    STARLINK_ID,
    layers[STARLINK_ID].noradId,
    layers[STARLINK_ID].footprint,
  );
  const { source, element, pick } = useSelectedSatellite(controller, satellites, starlink);
  return { ...controller, satellites, starlink, source, element, pick };
}

export type SatelliteView = ReturnType<typeof useSatelliteView>;

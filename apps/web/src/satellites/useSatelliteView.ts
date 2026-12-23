import { useSatelliteSelection, useSelectedSatellite } from '@atlas/app-hooks';
import { SATELLITES_ID, STARLINK_ID, type LatLng } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useCallback } from 'react';

import type { ActiveOverlay } from '../map/useOverlayLayers.js';
import { useSatellitesLayer } from '../map/useSatellitesLayer.js';
import { getMyLocation } from '../routing/geolocate.js';

/**
 * Curiosities' two sky layers, and the one object in them whose passes are being read.
 * Separate rows so the Starlink constellation's eleven thousand objects stay opt-in
 * beside the couple of hundred that make up the stations and the naked-eye set.
 *
 * `onLocated`: the user shared their position to predict from.
 */
export function useSatelliteView(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
  onLocated: (at: LatLng) => void,
) {
  const locate = useCallback(async () => {
    const at = await getMyLocation();
    if (at) onLocated(at);
    return at;
  }, [onLocated]);
  const controller = useSatelliteSelection(locate);
  const { layers } = controller;
  const satellites = useSatellitesLayer(
    map,
    overlays,
    SATELLITES_ID,
    layers[SATELLITES_ID].noradId,
    layers[SATELLITES_ID].footprint,
  );
  const starlink = useSatellitesLayer(
    map,
    overlays,
    STARLINK_ID,
    layers[STARLINK_ID].noradId,
    layers[STARLINK_ID].footprint,
  );
  const { source, element, pick } = useSelectedSatellite(controller, satellites, starlink);
  return { ...controller, source, element, pick };
}

export type SatelliteView = ReturnType<typeof useSatelliteView>;

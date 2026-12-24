import type { BoatController } from '@atlas/app-hooks';
import { boatRoute, type BoatRoute } from '@atlas/navigation';
import type { LatLng } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useBoatCamera, useBoatInset } from './useBoatCamera.js';
import { useBoatLayers } from './useBoatLayers.js';

/**
 * The boat screen on the map: its lines, its camera, and what a place tapped on
 * the chart can do for the helm.
 *
 * `onOpen`: the screen is up, or somebody is overboard; whatever else is open goes away.
 */
export function useBoatView(map: maplibregl.Map | null, boat: BoatController, onOpen: () => void) {
  const { inset, panelRef } = useBoatInset();
  const camera = useBoatCamera(map, boat, inset);
  useBoatLayers(map, boat);

  const on = boat.phase === 'on';
  const marked = boat.mob !== null;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    if (on || marked) onOpenRef.current();
  }, [on, marked]);

  // A route replaced by one tap on a wet screen is a route lost, so that is asked first.
  const [asked, setAsked] = useState<BoatRoute | null>(null);
  const { start, route } = boat;
  const steerTo = useCallback(
    (at: LatLng, name?: string) => {
      const next = boatRoute([{ pos: at, name }]);
      if (route) setAsked(next);
      else start(next);
    },
    [route, start],
  );
  return { on, inset, panelRef, camera, asked, setAsked, steerTo };
}

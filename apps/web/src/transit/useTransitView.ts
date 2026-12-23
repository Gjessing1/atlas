import { useTransitPreferences, type NavPhase } from '@atlas/app-hooks';
import type { PlaceTarget } from '@atlas/core';
import type { TransitTrip } from '@atlas/transit';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect } from 'react';

import { useNearbyStopLayers } from '../map/useNearbyStopLayers.js';
import { useServiceRouteLayers } from '../map/useServiceRouteLayers.js';
import type { RoutePlanner } from '../routing/useRoute.js';
import { useTransitPlan } from '../routing/useTransit.js';
import type { UserData } from '../storage/useUserData.js';
import { prepareWebTransitAlarms } from './TransitGuidance.js';
import { useNearbyTransit } from './useNearbyTransit.js';

/**
 * Public transport: the journeys of the plan, the departures around the place whose card is
 * open, and the companion for a journey under way.
 */
export function useTransitView(
  map: maplibregl.Map | null,
  target: PlaceTarget | null,
  route: RoutePlanner,
  data: UserData,
  navPhase: NavPhase,
) {
  const preferences = useTransitPreferences(data);
  // Public transport for the same two endpoints — a travel mode beside the road
  // profiles. The panel lists the journeys; the map draws the selected one, and
  // the road line stands down while it does.
  const plan = useTransitPlan(route, preferences.value);
  // Departures around the place whose card is open; their stops, or one's route, on the map.
  const nearby = useNearbyTransit(target);
  const showServiceStop = useServiceRouteLayers(map, nearby);
  const showNearbyStop = useNearbyStopLayers(map, nearby);
  const { setOpen: setDeparturesOpen } = nearby;
  useEffect(() => {
    if (navPhase !== 'idle') setDeparturesOpen(false);
  }, [navPhase, setDeparturesOpen]);

  const { startGuidance: beginGuidance } = plan;
  const { stop: stopRoute } = route;
  const startGuidance = useCallback(
    (trip: TransitTrip) => {
      void prepareWebTransitAlarms();
      beginGuidance(trip);
      stopRoute();
    },
    [stopRoute, beginGuidance],
  );

  return { preferences, plan, nearby, showServiceStop, showNearbyStop, startGuidance };
}

export type TransitView = ReturnType<typeof useTransitView>;

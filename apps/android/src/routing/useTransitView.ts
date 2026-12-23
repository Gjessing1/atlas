import { useTransitPreferences } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { transitTripBounds, type TransitTrip } from '@atlas/transit';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import { cancelTransitAlarms, scheduleTransitAlarms } from '../../modules/transitguidance';
import { useTransitCamera } from '../map/useTransitCamera';
import type { DestinationTarget } from '../ui/DestinationCard';
import type { ScreenInsets } from '../ui/insets';
import type { UserData } from '../useUserData';
import { useNearbyTransit } from './useNearbyTransit';
import type { RoutePlanner } from './useRoute';
import { useTransitPlan } from './useTransit';

/** The journeys of the plan: a travel mode beside the road profiles. */
export function useTransitPlanner(route: RoutePlanner, data: UserData) {
  const preferences = useTransitPreferences(data);
  const plan = useTransitPlan(route, preferences.value);
  return { preferences, plan };
}

export interface TransitViewInput {
  planner: ReturnType<typeof useTransitPlanner>;
  route: RoutePlanner;
  /** The place whose departures are offered; null while its card is not on screen. */
  target: DestinationTarget | null;
  cameraRef: RefObject<CameraRef | null>;
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>;
  insets: ScreenInsets;
  /** Width of the place card in landscape, where it docks to the left. */
  dockWidth: number | undefined;
}

/**
 * Public transport on the map: departures around a place, a journey, and its companion.
 *
 * Call it before `useNavView`: starting a trip closes the departures, which puts the camera
 * back where it was, and the follow camera has to have the last word.
 */
export function useTransitView(input: TransitViewInput) {
  const { planner, route, target, cameraRef, viewRef, insets, dockWidth } = input;
  const win = useWindowDimensions();
  const landscape = win.width > win.height;
  const { plan } = planner;
  // Departures around the place whose card is open; their stops, or one's route, on the map.
  const nearby = useNearbyTransit(target);
  const cameraInsets = { ...insets, dockWidth };
  const serviceCamera = useTransitCamera(
    cameraRef,
    viewRef,
    nearby.route,
    nearby.placeKey,
    cameraInsets,
  );
  // After the route's: when both close at once, the last to put the camera back is the
  // one that was opened first.
  const stopsCamera = useTransitCamera(
    cameraRef,
    viewRef,
    nearby.stops,
    nearby.placeKey,
    cameraInsets,
    nearby.view === 'route',
  );

  // A journey card can collapse the planner and ask to see its actual shape.
  // Frame every walk/ride leg, leaving room for the peek sheet that remains.
  const { top, bottom, side } = insets;
  const showTrip = useCallback(
    (trip: TransitTrip) => {
      const bounds = transitTripBounds(trip);
      if (!bounds) return;
      cameraRef.current?.fitBounds(bounds, {
        padding: {
          top: top + 40,
          right: side.right + 40,
          bottom: bottom + (landscape ? 220 : 300),
          left: side.left + 40,
        },
        duration: 700,
      });
    },
    [cameraRef, top, bottom, side, landscape],
  );

  const { startGuidance: beginGuidance, stopGuidance: endGuidance } = plan;
  const { stop: stopRoute } = route;
  const startGuidance = useCallback(
    (trip: TransitTrip) => {
      beginGuidance(trip);
      showTrip(trip);
      stopRoute();
      void scheduleTransitAlarms(trip);
    },
    [stopRoute, showTrip, beginGuidance],
  );
  const stopGuidance = useCallback(() => {
    endGuidance();
    void cancelTransitAlarms();
  }, [endGuidance]);

  return {
    ...planner,
    nearby,
    serviceCamera,
    stopsCamera,
    /** Its sheets stand in front of the card, so a tap past them must not swap the place under it. */
    coversCard: nearby.view !== 'card',
    showTrip,
    startGuidance,
    stopGuidance,
  };
}

export type TransitView = ReturnType<typeof useTransitView>;

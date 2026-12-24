/** Handing the planner's route to guidance, shared by web and Android. */

import type { LatLng } from '@atlas/core';
import { boatRoute, type BoatRoute } from '@atlas/navigation';
import { useCallback } from 'react';

import type { NavController } from './useNavigationController.js';
import type { RoutePlanner } from './useRoute.js';

export interface GuidanceStart {
  /** Guide to the planner's destination, in its mode and by its choices. */
  startNavigation: (target: LatLng, viaPoints: LatLng[]) => void;
  /** Follow the live position with no destination. */
  startExplorer: () => void;
}

/**
 * `onStart`: guidance is about to take the map.
 *
 * `startBoat`: with the planner in Boat, both go to the boat screen instead — with
 * the plan as the route to steer, or with none (`BoatController.start`). Turn
 * guidance follows roads and never sees a boat plan.
 */
export function useGuidanceStart(
  nav: Pick<NavController, 'start' | 'follow' | 'explore'>,
  route: RoutePlanner,
  onStart?: () => void,
  startBoat?: (route: BoatRoute | null) => void,
): GuidanceStart {
  const startNavigation = useCallback(
    (target: LatLng, viaPoints: LatLng[]) => {
      onStart?.();
      const { profile, preferences } = route;
      if (profile === 'boat' && startBoat) {
        const steered = boatRoute(route.waypoints);
        route.stop();
        startBoat(steered);
        return;
      }
      // A plan with saved-line legs is followed along its drawn line: routing
      // its stops again would leave the saved line wherever it is not the
      // engine's own choice, which is the reason it was kept.
      const followed =
        !route.roundTrip && route.waypoints.some((w) => w.trackAfter)
          ? route.paths?.[route.selectedPath]
          : undefined;
      // Route selection moves from the planner to guidance's route-choice preview. Close
      // the planner first, so it cannot cover that sheet and its background requests are
      // cancelled while guidance routes from the current position exactly once.
      route.stop();
      if (followed) void nav.follow(followed.points, profile, preferences);
      else void nav.start(target, profile, preferences, viaPoints);
    },
    [nav, route, onStart, startBoat],
  );
  const startExplorer = useCallback(() => {
    onStart?.();
    const { profile } = route;
    route.stop();
    if (profile === 'boat' && startBoat) startBoat(null);
    else void nav.explore(profile);
  }, [nav, route, onStart, startBoat]);
  return { startNavigation, startExplorer };
}

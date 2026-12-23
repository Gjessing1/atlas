/** Handing the planner's route to guidance, shared by web and Android. */

import type { LatLng } from '@atlas/core';
import { useCallback } from 'react';

import type { NavController } from './useNavigationController.js';
import type { RoutePlanner } from './useRoute.js';

export interface GuidanceStart {
  /** Guide to the planner's destination, in its mode and by its choices. */
  startNavigation: (target: LatLng, viaPoints: LatLng[]) => void;
  /** Follow the live position with no destination. */
  startExplorer: () => void;
}

/** `onStart`: guidance is about to take the map. */
export function useGuidanceStart(
  nav: Pick<NavController, 'start' | 'follow' | 'explore'>,
  route: RoutePlanner,
  onStart?: () => void,
): GuidanceStart {
  const startNavigation = useCallback(
    (target: LatLng, viaPoints: LatLng[]) => {
      onStart?.();
      const { profile, preferences } = route;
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
    [nav, route, onStart],
  );
  const startExplorer = useCallback(() => {
    onStart?.();
    const { profile } = route;
    route.stop();
    void nav.explore(profile);
  }, [nav, route, onStart]);
  return { startNavigation, startExplorer };
}

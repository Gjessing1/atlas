import { routePlanState } from '@atlas/app-hooks';
import { atlasRouteUrl, type MapViewState, tr } from '@atlas/core';
import { buildGpx } from '@atlas/gpx';
import { ROUTING_PROFILES, routePathToTrackData, type RoutePath } from '@atlas/routing';
import { useCallback } from 'react';
import { Share } from 'react-native';

import { shareText } from '../share';
import type { RoutePlanner } from './useRoute';

/** Sending the planned route out of the app. `getView`: what the map is showing. */
export function useRouteSharing(
  route: RoutePlanner,
  serverOrigin: string,
  getView: () => Pick<MapViewState, 'center' | 'zoom'>,
) {
  // Share the planned route as GPX (parity with the web RoutePanel export).
  const exportRoute = useCallback(
    (path: RoutePath) => {
      const profile = ROUTING_PROFILES.find((p) => p.id === route.profile);
      const name = tr('Atlas {label} route', {
        label: profile?.label.toLowerCase() ?? route.profile,
      });
      void shareText(
        `atlas-route-${route.profile}.gpx`,
        buildGpx(routePathToTrackData(path, name)),
      );
    },
    [route.profile],
  );

  // Share the plan as a link that reopens it — web copies the URL its address
  // bar already carries, and an Android phone has neither an address bar nor a
  // clipboard the recipient can reach, so the same link goes to the OS share
  // sheet. The link is the *plan*, not the routed line: the recipient's app
  // re-routes the stops with its own settings and current data.
  const { plan } = route;
  const shareLink = useCallback(() => {
    if (!plan) return;
    void Share.share({
      message: atlasRouteUrl(`${serverOrigin}/`, routePlanState(plan), getView()),
    });
  }, [plan, getView, serverOrigin]);

  return { exportRoute, shareLink };
}

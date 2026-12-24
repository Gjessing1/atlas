import {
  useGuidanceStart,
  type BoatController,
  useNavSession,
  type FetchNearbyFn,
  type MapProfileController,
  type NavController,
} from '@atlas/app-hooks';
import type { SearchResult } from '@atlas/core';
import type maplibregl from 'maplibre-gl';

import { useNavLayers } from '../map/useNavLayers.js';
import type { RoutePlanner } from '../routing/useRoute.js';
import type { UserData } from '../storage/useUserData.js';
import { useTunnelDim } from './useTunnelDim.js';

/**
 * Category candidates from the explore endpoint, shared by the mid-drive "add a stop" panel
 * (what is still ahead) and the planner's "stops along route" browse (the whole route). Both
 * sets of rules live in @atlas/app-hooks.
 */
export const fetchNearbyStops: FetchNearbyFn = async (category, center, radiusM, signal) => {
  const params = new URLSearchParams({
    category,
    lat: String(center.lat),
    lon: String(center.lng),
    radius: String(radiusM),
  });
  const response = await fetch(`/api/explore?${params}`, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return ((await response.json()) as { results: SearchResult[] }).results;
};

/**
 * Turn-by-turn navigation on the map: the trip's preferences and leftovers, its route and
 * follow camera, and the ways to start one.
 *
 * `onStart`: guidance is about to take the map. `startBoat`: a boat plan, and following the
 * position in Boat, open the boat screen instead.
 */
export function useNavView(
  map: maplibregl.Map | null,
  nav: NavController,
  route: RoutePlanner,
  data: UserData,
  profiles: MapProfileController,
  onStart: () => void,
  startBoat: BoatController['start'],
) {
  const tunnelDim = useTunnelDim(nav.state?.fix, nav.state?.tunnel != null);
  const session = useNavSession({
    settings: data,
    nav,
    profileId: profiles.profile.id,
    setProfile: profiles.setProfile,
    fetchNearby: fetchNearbyStops,
  });
  const follow = useNavLayers(map, nav, session.prefs.followMode);
  const start = useGuidanceStart(nav, route, onStart, startBoat);
  return {
    nav,
    /** No trip, and none being chosen: the ordinary map. */
    idle: nav.phase === 'idle',
    /** Mid-drive, where a tap can only ask for a stop on the way. */
    moving: nav.phase === 'navigating' || nav.phase === 'rerouting',
    tunnelDim,
    follow,
    ...session,
    ...start,
  };
}

export type NavView = ReturnType<typeof useNavView>;

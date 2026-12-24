import type { MapProfile } from '@atlas/core';
import { isRoutingProfile } from '@atlas/routing';
import { useEffect } from 'react';

import type { RoutePlanner } from './useRoute.js';

/**
 * Keeps the closed planner in Boat exactly while the Boat profile is the active
 * one. Picking a profile already sets the planner's mode, but that is not enough
 * for a boat, where the wrong mode is a road route across a fjord: the planner
 * starts every launch in Drive whatever profile was remembered, and a profile
 * with no travel mode of its own (Explore) would leave it in Boat. A plan that
 * is open is never touched.
 */
export function useBoatMode(
  mapProfile: Pick<MapProfile, 'routing'>,
  route: Pick<RoutePlanner, 'active' | 'profile' | 'setProfile'>,
): void {
  const { active, profile, setProfile } = route;
  const { routing } = mapProfile;
  useEffect(() => {
    if (active || (routing === 'boat') === (profile === 'boat')) return;
    setProfile(isRoutingProfile(routing) ? routing : 'car');
  }, [active, profile, routing, setProfile]);
}

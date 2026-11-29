import {
  estimateTolls,
  type RoutePath,
  type RoutingProfile,
  type TollEstimate,
  type TollVehicle,
} from '@atlas/routing';
import { useMemo } from 'react';

/**
 * The toll estimate for the selected driving path, priced for the saved toll
 * vehicle and a departure of "now" — the moment the planner shows the figure.
 * Null when the path was not checked for tolls (another profile, offline, an
 * older backend); an estimate with no charges when it was, and is toll-free.
 *
 * Re-priced, never re-routed, when the vehicle changes: the matched stations
 * depend on the line alone.
 */
export function useTollEstimate(
  path: RoutePath | null | undefined,
  profile: RoutingProfile,
  vehicle: TollVehicle,
): TollEstimate | null {
  return useMemo(() => {
    if (profile !== 'car' || !path?.tolls) return null;
    return estimateTolls(path.tolls, {
      vehicle,
      departAtMs: Date.now(),
      routeTimeMs: path.timeMs,
      routeDistanceM: path.distanceM,
    });
  }, [path, profile, vehicle]);
}

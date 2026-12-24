import { useRoute as useSharedRoute, type RouteFn, type RoutePlanner } from '@atlas/app-hooks';
import {
  enrichPlannedResult,
  httpElevationProfile,
  httpRouteProvider,
  httpRouteTolls,
  httpTraceTransport,
  type VehicleProfile,
} from '@atlas/routing';
import { httpRoadWeather, httpTrafficClosures, trafficAwareRouteProvider } from '@atlas/traffic';

export type { RoutePlanner, RouteWaypoint } from '@atlas/app-hooks';

/** Web routing and its planner detail go through same-origin backend proxies. */
const trace = httpTraceTransport();
const elevation = httpElevationProfile();
const tolls = httpRouteTolls();
const provider = trafficAwareRouteProvider(
  httpRouteProvider(),
  httpTrafficClosures(),
  httpRoadWeather(),
);
const route: RouteFn = async (query, signal) => {
  const result = await provider.route(query, signal);
  return query.details
    ? enrichPlannedResult(result, query, trace, elevation, signal, tolls)
    : result;
};

export function useRoute(vehicle: VehicleProfile | null, cruiseKn: number): RoutePlanner {
  return useSharedRoute(route, vehicle, elevation, cruiseKn);
}

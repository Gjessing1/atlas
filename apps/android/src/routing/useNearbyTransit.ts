import { tr } from '@atlas/core';
import { useNearbyTransit as useShared, type NearbyTransitSeams } from '@atlas/app-hooks';
import { fetchTransitNearby, fetchTransitService, transitCoversPoint } from '@atlas/transit';
import { useMemo } from 'react';
import { AppState } from 'react-native';

import { useServerOrigin } from '../serverOrigin';
import type { DestinationTarget } from '../ui/DestinationCard';
import { makeRouteProvider } from './offlineRouting';

/** Public transport around the place whose card is open, through the user's server. */
export function useNearbyTransit(target: DestinationTarget | null) {
  const baseUrl = useServerOrigin();
  const seams = useMemo<NearbyTransitSeams>(() => {
    // The same provider as every other route, so a downloaded region answers too.
    const provider = makeRouteProvider(baseUrl);
    return {
      nearby: (query, signal) => fetchTransitNearby(query, { baseUrl, signal }),
      service: (query, signal) => fetchTransitService(query, { baseUrl, signal }),
      walk: async (from, to, signal) => {
        const { paths } = await provider.route({ points: [from, to], profile: 'foot' }, signal);
        const path = paths[0];
        if (!path) throw new Error(tr('no walk there'));
        return { points: path.points, distanceM: path.distanceM, timeMs: path.timeMs };
      },
      visible: () => AppState.currentState === 'active',
    };
  }, [baseUrl]);
  return useShared(
    seams,
    target && transitCoversPoint(target)
      ? {
          lat: target.lat,
          lng: target.lng,
          ...(target.transitStopId ? { stopId: target.transitStopId } : {}),
        }
      : null,
  );
}

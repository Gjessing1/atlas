import { tr } from '@atlas/core';
import { useNearbyTransit as useShared, type NearbyTransitSeams } from '@atlas/app-hooks';
import type { PlaceTarget } from '@atlas/core';
import { fetchRoute } from '@atlas/routing';
import { fetchTransitNearby, fetchTransitService, transitCoversPoint } from '@atlas/transit';

/** Same-origin proxies; a hidden tab stops asking. */
const seams: NearbyTransitSeams = {
  nearby: (query, signal) => fetchTransitNearby(query, { signal }),
  service: (query, signal) => fetchTransitService(query, { signal }),
  walk: async (from, to, signal) => {
    const { paths } = await fetchRoute({ points: [from, to], profile: 'foot' }, { signal });
    const path = paths[0];
    if (!path) throw new Error(tr('no walk there'));
    return { points: path.points, distanceM: path.distanceM, timeMs: path.timeMs };
  },
  visible: () => !document.hidden,
};

/** Public transport around the place whose card is open. */
export function useNearbyTransit(target: PlaceTarget | null) {
  return useShared(
    seams,
    target && transitCoversPoint(target.position)
      ? {
          ...target.position,
          ...(target.transitStopId ? { stopId: target.transitStopId } : {}),
        }
      : null,
  );
}

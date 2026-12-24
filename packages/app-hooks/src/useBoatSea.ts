import { tr } from '@atlas/core';
import { boatSeaNotices, boatSpeedLimit, noticesInOrder, type BoatNotice } from '@atlas/navigation';
import { useMemo } from 'react';

import type { BoatController } from './useBoat.js';
import { useSeaNotices, type SeaStore } from './useSeaNotices.js';
import { useSeaSpeedLimit } from './useSeaSpeedLimit.js';

/** A notice comes and goes with the boat; a position this coarse is plenty for a mile. */
const STEP_DEG = 0.002;
const step = (deg: number) => Math.round(deg / STEP_DEG) * STEP_DEG;

/**
 * The boat screen with what the sea registers say about the water around it: the
 * speed limit, and the warnings within a mile. It adds to the notices it is given,
 * so another lookup can wrap this one, or be wrapped by it, without either knowing.
 */
export function useBoatSea(boat: BoatController, origin: string, store?: SeaStore): BoatController {
  const { fix } = boat;
  const on = boat.phase === 'on';
  const answer = useSeaSpeedLimit(origin, fix, on, store);
  const { notices, failed } = useSeaNotices(origin, on, store);

  const lat = fix && step(fix.lat);
  const lng = fix && step(fix.lng);
  const mine = useMemo((): BoatNotice[] => {
    if (!on) return [];
    const now = Date.now();
    if (!notices) {
      return failed
        ? [
            {
              id: 'sea-notices-missing',
              level: 'info',
              title: tr('Warnings not loaded'),
              detail: tr('Atlas could not read the notices for this coast.'),
              atMs: now,
            },
          ]
        : [];
    }
    return lat === null || lng === null ? [] : boatSeaNotices({ lat, lng }, notices.notices, now);
  }, [on, notices, failed, lat, lng]);

  return {
    ...boat,
    notices: useMemo(() => noticesInOrder(boat.notices, mine), [boat.notices, mine]),
    speedLimit:
      on && fix ? boatSpeedLimit(answer, boat.status.state === 'live' ? fix.speedMps : null) : null,
  };
}

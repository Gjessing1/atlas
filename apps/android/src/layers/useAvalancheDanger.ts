import { AVALANCHE_DANGER_ID } from '@atlas/conditions';

import type { ActiveOverlay } from './useOverlays';
import { useVectorOverlay, type VectorOverlayData } from './useVectorOverlay';

/** Varsom revises during the day and publishes tomorrow around 16:00. */
const REFRESH_MS = 15 * 60_000;

/**
 * NVE Varsom's avalanche danger regions and badges while that layer is on — the
 * Android twin of the web's useAvalancheDangerLayer. MapScene paints them; what
 * the levels mean lives in @atlas/conditions.
 */
export function useAvalancheDanger(
  overlays: ActiveOverlay[],
  origin: string,
): VectorOverlayData | null {
  return useVectorOverlay(overlays, origin, AVALANCHE_DANGER_ID, REFRESH_MS);
}

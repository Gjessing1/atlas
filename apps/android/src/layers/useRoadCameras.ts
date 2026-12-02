import type { ActiveOverlay } from './useOverlays';
import { useVectorOverlay, type VectorOverlayData } from './useVectorOverlay';

export const ROAD_CAMERAS_ID = 'road-cameras';
/** The status feed's cadence: a camera going out of order greys within two minutes. */
const REFRESH_MS = 2 * 60_000;

/** NPRA road-camera sites while the Road cameras layer is on; stills load only on a tap. */
export function useRoadCameras(
  overlays: ActiveOverlay[],
  origin: string,
): VectorOverlayData | null {
  return useVectorOverlay(overlays, origin, ROAD_CAMERAS_ID, REFRESH_MS);
}

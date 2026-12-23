import type { BBox, LatLng } from '@atlas/core';
import { useCallback, useState } from 'react';

/** An offline region being drawn: two taps for its corners, then a name. */
export function useRegionDrawing() {
  const [drawing, setDrawing] = useState<{ corner: LatLng | null; bbox: BBox | null } | null>(null);
  const [naming, setNaming] = useState<BBox | null>(null);

  /** Start, or start over. */
  const begin = useCallback(() => setDrawing({ corner: null, bbox: null }), []);
  const cancel = useCallback(() => setDrawing(null), []);
  const addPoint = useCallback((point: LatLng) => {
    setDrawing((current) => {
      if (!current) return current;
      const { corner } = current;
      if (!corner) return { corner: point, bbox: null };
      return {
        corner,
        bbox: {
          sw: { lat: Math.min(corner.lat, point.lat), lng: Math.min(corner.lng, point.lng) },
          ne: { lat: Math.max(corner.lat, point.lat), lng: Math.max(corner.lng, point.lng) },
        },
      };
    });
  }, []);
  const finish = useCallback(() => {
    if (!drawing?.bbox) return;
    setNaming(drawing.bbox);
    setDrawing(null);
  }, [drawing]);
  const endNaming = useCallback(() => setNaming(null), []);

  return { drawing, begin, cancel, addPoint, finish, naming, endNaming };
}

export type RegionDrawing = ReturnType<typeof useRegionDrawing>;

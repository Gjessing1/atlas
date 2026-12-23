import type { PotentialView } from '@atlas/app-hooks';
import type maplibregl from 'maplibre-gl';
import { useEffect, useState } from 'react';

/**
 * The settled view: the viewport the derive service and the POI list are asked about, and its
 * rounded zoom for the panels' live "zoom in to z14+" hints.
 */
export function useMapViewport(
  map: maplibregl.Map | null,
  initialZoom: number,
): { zoom: number; viewport: PotentialView | null } {
  const [zoom, setZoom] = useState(Math.round(initialZoom));
  const [viewport, setViewport] = useState<PotentialView | null>(null);
  useEffect(() => {
    if (!map) return;
    const onMove = () => {
      setZoom(Math.round(map.getZoom()));
      const b = map.getBounds();
      setViewport({
        bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        zoom: map.getZoom(),
      });
    };
    map.on('moveend', onMove);
    onMove();
    return () => {
      map.off('moveend', onMove);
    };
  }, [map]);
  return { zoom, viewport };
}

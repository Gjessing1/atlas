import { overlayFeaturesUrl, PARKING_AREAS_ID } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import type { ActiveOverlay } from './useOverlayLayers.js';

const SOURCE_ID = 'atlas-parking-areas';
const DOT_ID = 'atlas-parking-areas-dot';
const LABEL_ID = 'atlas-parking-areas-p';
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * Vegvesen's registered parking areas as blue "P" markers. The list changes
 * over days, so it is fetched once per switch-on; a tap is answered by the
 * backend identify (meta `identify: true`), which adds each area's counts.
 */
export function useParkingAreasLayer(map: maplibregl.Map | null, overlays: ActiveOverlay[]): void {
  const active = overlays.find(
    (overlay) => overlay.meta.id === PARKING_AREAS_ID && overlay.meta.vector,
  );
  const opacity = active?.opacity ?? 1;
  const dataRef = useRef<GeoJSON.FeatureCollection>(EMPTY);
  const metaRef = useRef(active?.meta);
  metaRef.current = active?.meta;

  useEffect(() => {
    if (!map) return;
    let stopped = false;
    if (!active) {
      if (!map.getStyle()) return;
      if (map.getLayer(LABEL_ID)) map.removeLayer(LABEL_ID);
      if (map.getLayer(DOT_ID)) map.removeLayer(DOT_ID);
      if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
      return;
    }
    const ensure = () => {
      if (stopped || !map.getStyle()) return;
      if (!map.getSource(SOURCE_ID)) {
        map.addSource(SOURCE_ID, {
          type: 'geojson',
          data: dataRef.current,
          attribution: active.meta.attribution,
        });
      }
      if (!map.getLayer(DOT_ID)) {
        map.addLayer({
          id: DOT_ID,
          type: 'circle',
          source: SOURCE_ID,
          minzoom: active.meta.minzoom ?? 0,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 16, 9],
            'circle-color': '#2f62c8',
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1.5,
            'circle-opacity': opacity,
            'circle-stroke-opacity': opacity,
          },
        });
        map.addLayer({
          id: LABEL_ID,
          type: 'symbol',
          source: SOURCE_ID,
          minzoom: active.meta.minzoom ?? 0,
          layout: {
            'text-field': 'P',
            'text-font': ['Noto Sans Bold'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9, 16, 13],
            'text-allow-overlap': true,
            'text-ignore-placement': true,
          },
          paint: { 'text-color': '#ffffff', 'text-opacity': opacity },
        });
      } else {
        map.setPaintProperty(DOT_ID, 'circle-opacity', opacity);
        map.setPaintProperty(DOT_ID, 'circle-stroke-opacity', opacity);
        map.setPaintProperty(LABEL_ID, 'text-opacity', opacity);
      }
    };
    const load = async () => {
      const meta = metaRef.current;
      if (!meta || stopped || dataRef.current.features.length > 0) return;
      try {
        const response = await fetch(overlayFeaturesUrl('', meta));
        if (!response.ok || stopped) return;
        dataRef.current = (await response.json()) as GeoJSON.FeatureCollection;
        (map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(
          dataRef.current,
        );
      } catch {
        // Offline: nothing drawn until the layer is switched on again.
      }
    };
    const sync = () => {
      ensure();
      void load();
    };
    sync();
    map.on('style.load', sync);
    return () => {
      stopped = true;
      map.off('style.load', sync);
    };
  }, [map, active, opacity]);
}

import { overlayFeaturesUrl } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import type { ActiveOverlay } from './useOverlayLayers.js';

const LAYER_ID = 'road-cameras';
const SOURCE_ID = 'atlas-road-cameras';
const BODY_ID = 'atlas-road-cameras-body';
const LENS_ID = 'atlas-road-cameras-lens';
/** The status feed's cadence: a camera going out of order greys within two minutes. */
const REFRESH_MS = 2 * 60_000;
export const ROAD_CAMERA_IDENTIFY_LAYERS = [LENS_ID, BODY_ID];
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * NPRA road cameras as small "lens" markers: a dark disc with a white pupil,
 * grey when Vegvesen reports the camera out of order. The picture itself is
 * fetched only on a tap (see `roadCamerasIdentify`), never for the whole map.
 */
export function useRoadCamerasLayer(map: maplibregl.Map | null, overlays: ActiveOverlay[]): void {
  const active = overlays.find((overlay) => overlay.meta.id === LAYER_ID && overlay.meta.vector);
  const opacity = active?.opacity ?? 1;
  const dataRef = useRef<GeoJSON.FeatureCollection>(EMPTY);
  const metaRef = useRef(active?.meta);
  metaRef.current = active?.meta;

  useEffect(() => {
    if (!map) return;
    let stopped = false;
    const remove = () => {
      if (!map.getStyle()) return;
      if (map.getLayer(LENS_ID)) map.removeLayer(LENS_ID);
      if (map.getLayer(BODY_ID)) map.removeLayer(BODY_ID);
      if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
    };
    if (!active) {
      remove();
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
      if (!map.getLayer(BODY_ID)) {
        map.addLayer({
          id: BODY_ID,
          type: 'circle',
          source: SOURCE_ID,
          minzoom: active.meta.minzoom ?? 0,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 4, 11, 6.5, 16, 9],
            'circle-color': ['case', ['==', ['get', 'available'], false], '#8a9099', '#1d3f63'],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1.5,
            'circle-opacity': opacity,
            'circle-stroke-opacity': opacity,
          },
        });
        map.addLayer({
          id: LENS_ID,
          type: 'circle',
          source: SOURCE_ID,
          minzoom: Math.max(active.meta.minzoom ?? 0, 9),
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 16, 3.5],
            'circle-color': '#ffffff',
            'circle-opacity': opacity,
          },
        });
      } else {
        map.setPaintProperty(BODY_ID, 'circle-opacity', opacity);
        map.setPaintProperty(BODY_ID, 'circle-stroke-opacity', opacity);
        map.setPaintProperty(LENS_ID, 'circle-opacity', opacity);
      }
    };
    const refresh = async () => {
      const meta = metaRef.current;
      if (!meta || stopped) return;
      try {
        const response = await fetch(overlayFeaturesUrl('', meta));
        if (!response.ok || stopped) return;
        dataRef.current = (await response.json()) as GeoJSON.FeatureCollection;
        (map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(
          dataRef.current,
        );
      } catch {
        // Keep the last camera list while temporarily offline.
      }
    };
    const sync = () => {
      ensure();
      void refresh();
    };
    ensure();
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    map.on('style.load', sync);
    return () => {
      stopped = true;
      clearInterval(timer);
      map.off('style.load', sync);
    };
  }, [map, active, opacity]);
}

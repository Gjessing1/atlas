import {
  LAKE_DEPTH_ID,
  LAKE_DEPTH_MINZOOM,
  LAKE_DEPTH_SOURCE,
  lakeDepthLayers,
  overlayFeaturesUrl,
} from '@atlas/core';
import { fishingLakeOutline, type FishingLake } from '@atlas/potential';
import type maplibregl from 'maplibre-gl';
import { useEffect } from 'react';
import type { ActiveOverlay } from './useOverlayLayers.js';

export function useLakeDepthLayer(map: maplibregl.Map | null, overlays: ActiveOverlay[]) {
  const active = overlays.find(({ meta }) => meta.id === LAKE_DEPTH_ID && meta.vectorFeatures);
  const url = active ? overlayFeaturesUrl('', active.meta) : null;
  const opacity = active?.opacity ?? 1;

  useEffect(() => {
    if (!map) return;
    const layers = lakeDepthLayers(opacity);
    const sync = () => {
      if (!map.getStyle()) return;
      const source = map.getSource(LAKE_DEPTH_SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (!url) {
        for (const layer of layers) if (map.getLayer(layer.id)) map.removeLayer(layer.id);
        if (source) map.removeSource(LAKE_DEPTH_SOURCE);
        return;
      }
      if (!source) {
        if (map.getZoom() < LAKE_DEPTH_MINZOOM) return;
        map.addSource(LAKE_DEPTH_SOURCE, { type: 'geojson', data: url, tolerance: 0.5 });
      } else if (source.serialize().data !== url) source.setData(url);
      for (const layer of layers) {
        if (!map.getLayer(layer.id)) {
          map.addLayer(
            { ...layer, source: LAKE_DEPTH_SOURCE },
            map.getLayer('atlas-spots-lanes')?.id,
          );
        } else {
          for (const [key, value] of Object.entries(layer.paint)) {
            if (map.getPaintProperty(layer.id, key) !== value)
              map.setPaintProperty(layer.id, key, value);
          }
        }
      }
    };
    sync();
    map.on('style.load', sync);
    map.on('zoomend', sync);
    return () => {
      map.off('style.load', sync);
      map.off('zoomend', sync);
    };
  }, [map, opacity, url]);
}

export function useFishingLakeOutline(map: maplibregl.Map | null, lake: FishingLake | null) {
  useEffect(() => {
    if (!map) return;
    const id = 'atlas-selected-lake';
    const outline = lake ? fishingLakeOutline(lake) : null;
    const sync = () => {
      if (!map.getStyle()) return;
      const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (!outline) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (source) map.removeSource(id);
        return;
      }
      if (source) source.setData(outline);
      else map.addSource(id, { type: 'geojson', data: outline });
      if (!map.getLayer(id)) {
        map.addLayer(
          {
            id,
            type: 'line',
            source: id,
            paint: { 'line-color': '#067ca4', 'line-width': 2.5, 'line-opacity': 0.95 },
          },
          map.getLayer('atlas-spots-lanes')?.id,
        );
      }
    };
    sync();
    map.on('style.load', sync);
    return () => {
      map.off('style.load', sync);
    };
  }, [map, lake]);
}

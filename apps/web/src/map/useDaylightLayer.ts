import type { DaylightController } from '@atlas/app-hooks';
import { DAYLIGHT_ID, rasterOverlayAnchor } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import type { ActiveOverlay } from './useOverlayLayers.js';

const SOURCE_ID = 'atlas-daylight';
const FILL_ID = 'atlas-daylight-bands';
const LINE_ID = 'atlas-daylight-terminator';
const SUN_ID = 'atlas-daylight-sun';
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * One band's share of the darkness. The four caps overlap, so full night (all
 * four) is ~0.45 — dark enough to read at a glance, light enough that the
 * coastline and the place names stay legible under it.
 */
export const DAYLIGHT_BAND_OPACITY = 0.14;
export const DAYLIGHT_NIGHT_COLOR = '#0b1733';
export const DAYLIGHT_SUN_COLOR = '#f59e0b';

/**
 * Day, night and twilight (`useDaylight`): the four darkness bands shading
 * the basemap beneath its labels, the sunset line, and the sun over the point
 * where it stands overhead. Pure geometry handed in from the shared hook; this
 * only draws it, and redraws when the timeline moves.
 */
export function useDaylightLayer(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
  daylight: DaylightController,
): void {
  const active = overlays.find((overlay) => overlay.meta.id === DAYLIGHT_ID);
  const present = Boolean(active);
  const opacity = active?.opacity ?? 1;
  const dataRef = useRef<GeoJSON.FeatureCollection>(EMPTY);
  dataRef.current = (daylight.features as GeoJSON.FeatureCollection | null) ?? EMPTY;

  useEffect(() => {
    if (!map) return;
    let stopped = false;
    const remove = () => {
      try {
        for (const id of [SUN_ID, LINE_ID, FILL_ID]) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
      } catch {
        // No style yet: nothing to remove.
      }
    };
    if (!present) {
      remove();
      return;
    }
    const ensure = () => {
      if (stopped) return;
      let style: maplibregl.StyleSpecification;
      try {
        style = map.getStyle();
      } catch {
        return;
      }
      try {
        if (!map.getSource(SOURCE_ID)) {
          map.addSource(SOURCE_ID, { type: 'geojson', data: dataRef.current });
        }
        const labelAnchor = rasterOverlayAnchor(style.layers ?? [], {
          extrusionsAbove: Boolean(style.terrain),
        });
        if (!map.getLayer(FILL_ID)) {
          map.addLayer(
            {
              id: FILL_ID,
              type: 'fill',
              source: SOURCE_ID,
              filter: ['==', ['get', 'kind'], 'band'],
              paint: {
                'fill-color': DAYLIGHT_NIGHT_COLOR,
                'fill-opacity': DAYLIGHT_BAND_OPACITY * opacity,
                'fill-antialias': false,
              },
            },
            labelAnchor,
          );
          map.addLayer(
            {
              id: LINE_ID,
              type: 'line',
              source: SOURCE_ID,
              filter: ['==', ['get', 'kind'], 'terminator'],
              paint: {
                'line-color': DAYLIGHT_SUN_COLOR,
                'line-width': 1.5,
                'line-opacity': 0.8 * opacity,
                'line-dasharray': [3, 2],
              },
            },
            labelAnchor,
          );
          map.addLayer({
            id: SUN_ID,
            type: 'circle',
            source: SOURCE_ID,
            filter: ['==', ['get', 'kind'], 'sun'],
            paint: {
              'circle-radius': 9,
              'circle-color': DAYLIGHT_SUN_COLOR,
              'circle-stroke-color': '#fff7d6',
              'circle-stroke-width': 3,
              'circle-opacity': opacity,
              'circle-stroke-opacity': opacity,
            },
          });
        } else {
          map.setPaintProperty(FILL_ID, 'fill-opacity', DAYLIGHT_BAND_OPACITY * opacity);
          map.setPaintProperty(LINE_ID, 'line-opacity', 0.8 * opacity);
          map.setPaintProperty(SUN_ID, 'circle-opacity', opacity);
          map.setPaintProperty(SUN_ID, 'circle-stroke-opacity', opacity);
        }
      } catch {
        // Mid style swap; style.load retries.
      }
    };
    ensure();
    map.on('style.load', ensure);
    return () => {
      stopped = true;
      map.off('style.load', ensure);
    };
  }, [map, present, opacity]);

  // The timeline moved (or now did): same layers, new shadow.
  const features = daylight.features;
  useEffect(() => {
    if (!map || !present) return;
    try {
      (map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(
        (features as GeoJSON.FeatureCollection | null) ?? EMPTY,
      );
    } catch {
      // Mid style swap: `ensure` adds the source with the newest data.
    }
  }, [map, present, features]);
}

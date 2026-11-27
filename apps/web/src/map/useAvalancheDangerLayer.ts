import { AVALANCHE_DANGER_ID } from '@atlas/conditions';
import { overlayFeaturesUrl, rasterOverlayAnchor } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';

import type { ActiveOverlay } from './useOverlayLayers.js';

const SOURCE_ID = 'atlas-avalanche-danger';
const FILL_ID = 'atlas-avalanche-danger-fill';
const LINE_ID = 'atlas-avalanche-danger-line';
const BADGE_ID = 'atlas-avalanche-danger-badge';
const BADGE_TEXT_ID = 'atlas-avalanche-danger-badge-text';
const BADGE_LABEL_ID = 'atlas-avalanche-danger-badge-label';
const ALL_LAYERS = [BADGE_LABEL_ID, BADGE_TEXT_ID, BADGE_ID, LINE_ID, FILL_ID];
/** Varsom revises during the day and publishes tomorrow around 16:00. */
const REFRESH_MS = 15 * 60_000;
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Tapping a region's badge or area describes its forecast. */
export const AVALANCHE_DANGER_IDENTIFY_LAYERS = [BADGE_ID, FILL_ID];

const isBadge: maplibregl.FilterSpecification = ['==', ['get', 'badge'], true];
const isArea: maplibregl.FilterSpecification = ['!=', ['get', 'badge'], true];
const rated: maplibregl.ExpressionSpecification = ['>', ['get', 'level'], 0];

/**
 * Fill strength by zoom: a country-scale read wants the colour, a slope-scale
 * read wants the terrain under it. Unrated regions are filled at zero opacity —
 * still hit-testable, so a tap can say "not rated" rather than nothing.
 */
const fillOpacity = (opacity: number): maplibregl.ExpressionSpecification => [
  // `zoom` must be the top-level interpolation; MapLibre rejects it inside `case`.
  'interpolate',
  ['linear'],
  ['zoom'],
  4,
  ['case', rated, 0.4 * opacity, 0],
  12,
  ['case', rated, 0.15 * opacity, 0],
];

/**
 * NVE Varsom's avalanche danger: each warning region filled in its EAWS level
 * colour with the level digit as a badge; regions without a rating for the day
 * are a grey dashed outline. Areas sit under the basemap's labels, badges over
 * everything (the same arrangement as MET's weather warnings).
 */
export function useAvalancheDangerLayer(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
): void {
  const active = overlays.find((overlay) => overlay.meta.id === AVALANCHE_DANGER_ID);
  const present = Boolean(active?.meta.vector);
  const opacity = active?.opacity ?? 1;
  const dataRef = useRef<GeoJSON.FeatureCollection>(EMPTY);
  const metaRef = useRef(active?.meta);
  metaRef.current = active?.meta;

  useEffect(() => {
    if (!map) return;
    let stopped = false;
    const remove = () => {
      try {
        for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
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
          map.addSource(SOURCE_ID, {
            type: 'geojson',
            data: dataRef.current,
            attribution: metaRef.current?.attribution,
          });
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
              filter: isArea,
              paint: { 'fill-color': ['get', 'color'], 'fill-opacity': fillOpacity(opacity) },
            },
            labelAnchor,
          );
          map.addLayer(
            {
              id: LINE_ID,
              type: 'line',
              source: SOURCE_ID,
              filter: isArea,
              paint: {
                'line-color': ['case', rated, '#3b3f45', ['get', 'color']],
                'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 10, 1.6],
                'line-dasharray': [3, 2],
                'line-opacity': 0.8 * opacity,
              },
            },
            labelAnchor,
          );
          map.addLayer({
            id: BADGE_ID,
            type: 'circle',
            source: SOURCE_ID,
            filter: isBadge,
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 8, 8, 12],
              'circle-color': ['get', 'color'],
              'circle-stroke-color': '#1f2328',
              'circle-stroke-width': 1.5,
              'circle-opacity': opacity,
              'circle-stroke-opacity': opacity,
            },
          });
          map.addLayer({
            id: BADGE_TEXT_ID,
            type: 'symbol',
            source: SOURCE_ID,
            filter: isBadge,
            layout: {
              'text-field': ['get', 'levelText'],
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 3, 11, 8, 15],
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            },
            paint: {
              // Dark on the light levels, white on high and very high.
              'text-color': ['case', ['>=', ['get', 'level'], 4], '#ffffff', '#1f2328'],
              'text-opacity': opacity,
            },
          });
          map.addLayer({
            id: BADGE_LABEL_ID,
            type: 'symbol',
            source: SOURCE_ID,
            filter: isBadge,
            minzoom: 6,
            layout: {
              'text-field': ['get', 'name'],
              'text-font': ['Noto Sans Bold'],
              'text-size': 12,
              'text-anchor': 'top',
              'text-offset': [0, 1.1],
              'text-optional': true,
            },
            paint: {
              'text-color': '#1f2328',
              'text-halo-color': '#ffffff',
              'text-halo-width': 1.5,
              'text-opacity': opacity,
            },
          });
        } else {
          map.setPaintProperty(FILL_ID, 'fill-opacity', fillOpacity(opacity));
          map.setPaintProperty(LINE_ID, 'line-opacity', 0.8 * opacity);
          map.setPaintProperty(BADGE_ID, 'circle-opacity', opacity);
          map.setPaintProperty(BADGE_ID, 'circle-stroke-opacity', opacity);
          map.setPaintProperty(BADGE_TEXT_ID, 'text-opacity', opacity);
          map.setPaintProperty(BADGE_LABEL_ID, 'text-opacity', opacity);
        }
      } catch {
        // Mid style swap; style.load retries.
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
        // Keep the last forecast drawn while offline.
      }
    };
    ensure();
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    map.on('style.load', ensure);
    return () => {
      stopped = true;
      clearInterval(timer);
      map.off('style.load', ensure);
    };
  }, [map, present, opacity]);
}

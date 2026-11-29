import { HEIGHT_RESTRICTIONS_ID, overlayFeaturesUrl } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { ActiveOverlay } from './useOverlayLayers.js';

const SOURCE_ID = 'atlas-height-restrictions';
const DISC = 'atlas-height-restrictions-disc';
const LABEL = 'atlas-height-restrictions-label';
const ALL_LAYERS = [DISC, LABEL];

/** Hit-test layers shared with the single map identify pass. */
export const HEIGHT_RESTRICTION_IDENTIFY_LAYERS = [LABEL, DISC];

/** The Norwegian height sign's red ring; grey for a clearance nobody posted. */
const SIGNED_COLOR = '#c8102e';
const MEASURED_COLOR = '#6b7280';

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * The height-restrictions overlay (Drive, off by default): NVDB's ~5000
 * bridges, tunnels and gantries as white discs ringed like the road sign, with
 * the clearance written beside them once there is room. A measured clearance
 * (no sign recorded) is ringed grey and labelled `≈`. What a tap says is
 * `heightRestrictionIdentify` in @atlas/core.
 *
 * The speed-camera hook's fetch-once discipline: one country-sized GeoJSON,
 * kept across style swaps.
 */
export function useHeightRestrictionsLayer(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
): void {
  const dataRef = useRef<GeoJSON.FeatureCollection | null>(null);
  const fetchingRef = useRef(false);

  const active = overlays.find((o) => o.meta.id === HEIGHT_RESTRICTIONS_ID && o.meta.vector);
  const rev = active?.meta.rev ?? 0;
  const opacity = active?.opacity ?? 1;
  const metaRef = useRef(active?.meta);
  metaRef.current = active?.meta;

  useEffect(() => {
    if (!map) return;
    let cancelled = false;

    const removeAll = () => {
      if (!map.getStyle()) return;
      for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
    };

    if (!active) {
      removeAll();
      return;
    }

    const ring: maplibregl.ExpressionSpecification = [
      'case',
      ['to-boolean', ['get', 'signed']],
      SIGNED_COLOR,
      MEASURED_COLOR,
    ];

    const ensure = () => {
      if (cancelled || !map.getStyle()) return;
      if (!map.getSource(SOURCE_ID)) {
        map.addSource(SOURCE_ID, { type: 'geojson', data: dataRef.current ?? EMPTY_FC });
      }
      if (!map.getLayer(DISC)) {
        map.addLayer({
          id: DISC,
          type: 'circle',
          source: SOURCE_ID,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 10, 5, 14, 8],
            'circle-color': '#ffffff',
            'circle-stroke-color': ring,
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 12, 3],
            'circle-opacity': opacity,
            'circle-stroke-opacity': opacity,
          },
        });
        map.addLayer({
          id: LABEL,
          type: 'symbol',
          source: SOURCE_ID,
          // Below z11 thousands of numbers would only be noise; the discs
          // still say where the restrictions are.
          minzoom: 11,
          layout: {
            'text-field': ['get', 'label'],
            'text-font': ['Noto Sans Bold'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 13],
            'text-anchor': 'left',
            'text-offset': [0.9, 0],
            'text-optional': true,
          },
          paint: {
            'text-color': ['case', ['to-boolean', ['get', 'signed']], '#111827', '#4b5563'],
            'text-halo-color': '#ffffff',
            'text-halo-width': 1.6,
            'text-opacity': opacity,
          },
        });
      } else {
        map.setPaintProperty(DISC, 'circle-opacity', opacity);
        map.setPaintProperty(DISC, 'circle-stroke-opacity', opacity);
        map.setPaintProperty(LABEL, 'text-opacity', opacity);
      }
    };

    const refresh = () => {
      const meta = metaRef.current;
      if (dataRef.current || fetchingRef.current || !meta) return;
      fetchingRef.current = true;
      void (async () => {
        try {
          const res = await fetch(overlayFeaturesUrl('', meta));
          if (!res.ok) return;
          const body = (await res.json()) as GeoJSON.FeatureCollection;
          dataRef.current = body;
          const source = map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
          if (source) source.setData(body);
        } catch {
          // Transient fetch failure: the next sync pass retries.
        } finally {
          fetchingRef.current = false;
        }
      })();
    };

    const sync = () => {
      ensure();
      refresh();
    };
    sync();
    map.on('style.load', sync);
    map.on('styledata', sync);
    map.on('idle', sync);
    return () => {
      cancelled = true;
      map.off('style.load', sync);
      map.off('styledata', sync);
      map.off('idle', sync);
    };
    // `overlays` stays out of the deps on purpose (fresh array every render);
    // presence, rev and opacity are what actually matter.
  }, [map, Boolean(active), rev, opacity]);
}

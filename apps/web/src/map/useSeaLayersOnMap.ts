import type { SeaLayersState } from '@atlas/app-hooks';
import { SEA_LAYERS, seaPaint } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';

const sourceId = (id: string) => `atlas-sea-${id}`;
const DRAW_ORDER = SEA_LAYERS.flatMap((layer) => layer.layers.map((spec) => spec.id));

/** Draws the "At sea" layers from the specs both clients share (@atlas/core SEA_LAYERS). */
export function useSeaLayersOnMap(map: maplibregl.Map | null, sea: SeaLayersState): void {
  const layersRef = useRef(sea.layers);
  layersRef.current = sea.layers;
  /** The data each source was last given: handing the same again makes MapLibre re-tile it. */
  const given = useRef(new Map<string, unknown>());

  useEffect(() => {
    if (!map) return;
    const sync = () => {
      try {
        const shown = new Map(layersRef.current.map((entry) => [entry.layer.id, entry]));
        for (const layer of SEA_LAYERS) {
          const source = sourceId(layer.id);
          const entry = shown.get(layer.id);
          if (!entry) {
            for (const spec of layer.layers) if (map.getLayer(spec.id)) map.removeLayer(spec.id);
            if (map.getSource(source)) map.removeSource(source);
            given.current.delete(layer.id);
            continue;
          }
          const existing = map.getSource(source) as maplibregl.GeoJSONSource | undefined;
          if (!existing) {
            map.addSource(source, {
              type: 'geojson',
              data: entry.data,
              attribution: entry.meta.attribution,
            });
          } else if (given.current.get(layer.id) !== entry.data) existing.setData(entry.data);
          given.current.set(layer.id, entry.data);
          for (const spec of layer.layers) {
            const paint = seaPaint(spec, entry.opacity);
            if (map.getLayer(spec.id)) {
              for (const [key, value] of Object.entries(paint)) {
                if (key.endsWith('-opacity')) map.setPaintProperty(spec.id, key, value);
              }
              continue;
            }
            // Switched on in any order, they lie in the order the list gives.
            const above = DRAW_ORDER.slice(DRAW_ORDER.indexOf(spec.id) + 1).find((id) =>
              map.getLayer(id),
            );
            map.addLayer(
              {
                id: spec.id,
                type: spec.type,
                source,
                ...(spec.minzoom !== undefined ? { minzoom: spec.minzoom } : {}),
                ...(spec.filter ? { filter: spec.filter } : {}),
                ...(spec.layout ? { layout: spec.layout } : {}),
                paint,
              } as unknown as maplibregl.AddLayerObject,
              above,
            );
          }
        }
      } catch {
        // The style is being swapped; `style.load` runs this again.
      }
    };
    sync();
    map.on('style.load', sync);
    return () => {
      map.off('style.load', sync);
    };
  }, [map, sea.layers]);
}

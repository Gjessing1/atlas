import {
  DEPTH_LAYER_IDS,
  DEPTH_MAXZOOM,
  DEPTH_MINZOOM,
  DEPTH_SOURCE,
  depthLayers,
  depthTilesUrl,
  NAUTICAL_CHART_ID,
  rasterOverlaySlot,
  SHALLOW_WATER_ID,
} from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect } from 'react';

import type { ActiveOverlay } from '../map/useOverlayLayers.js';

const RASTER_PREFIX = 'atlas-overlay-';

/**
 * Kartverket's depths, shaded for the draft. They lie over whole maps (the
 * nautical chart, satellite) and under everything that marks a place, whichever
 * was switched on last.
 */
export function useDepthLayers(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
  safeM: number | null,
  dark: boolean,
): void {
  const active = overlays.find(({ meta }) => meta.id === SHALLOW_WATER_ID && meta.vectorTiles);
  const url = active ? depthTilesUrl(location.origin, active.meta) : null;
  const opacity = active?.opacity ?? 1;
  const quality = active?.options?.['quality'] !== 'off';
  const attribution = active?.meta.attribution;
  const overChart = overlays.some(
    ({ meta, pictureOff }) => meta.id === NAUTICAL_CHART_ID && !pictureOff,
  );
  /** The rasters that cover the map: these lie below the depths, any other above. */
  const covers = overlays
    .filter(({ meta }) => meta.covers)
    .map(({ meta }) => RASTER_PREFIX + meta.id)
    .join(' ');

  useEffect(() => {
    if (!map) return;
    const covering = covers ? covers.split(' ') : [];
    const layers = url
      ? depthLayers({ opacity, safeM, quality, overChart, dark: dark && !overChart })
      : [];
    const wanted = new Set(layers.map(({ id }) => id));
    // A chart sheet, or another draft, can change what a layer filters on, so its
    // whole definition decides whether the one on the map still serves.
    const signature = JSON.stringify([url, layers]);

    const sync = () => {
      let style: maplibregl.StyleSpecification;
      try {
        style = map.getStyle();
      } catch {
        return; // no style yet; `style.load` runs this again
      }
      if (!style) return;
      try {
        const present = new Set(style.layers.map(({ id }) => id));
        const drawn = DRAWN.get(map);
        const source = map.getSource(DEPTH_SOURCE);
        if (drawn !== signature || !source) {
          for (const id of DEPTH_LAYER_IDS) if (present.has(id)) map.removeLayer(id);
          if (source) map.removeSource(DEPTH_SOURCE);
          if (url) {
            map.addSource(DEPTH_SOURCE, {
              type: 'vector',
              tiles: [url],
              minzoom: DEPTH_MINZOOM,
              maxzoom: DEPTH_MAXZOOM,
              ...(attribution ? { attribution } : {}),
            });
          }
          DRAWN.set(map, signature);
        }
        if (!url) return;
        const stack = map.getStyle().layers;
        const { anchor } = rasterOverlaySlot(stack, { extrusionsAbove: Boolean(style.terrain) });
        const isCover = (id: string) =>
          covering.some((cover) => id === cover || id.startsWith(`${cover}--`));
        // Below the first raster that is a mark on the map rather than a map.
        const before =
          stack.find(({ id }) => id.startsWith(RASTER_PREFIX) && !isCover(id))?.id ?? anchor;
        const at = (id: string | undefined) => stack.findIndex((layer) => layer.id === id);
        const top = before ? at(before) : stack.length;
        const lastCover = stack.findLastIndex(({ id }) => isCover(id));
        const ours = stack.flatMap(({ id }, index) => (wanted.has(id) ? [index] : []));
        const settled = ours.length === layers.length && ours[0]! > lastCover && ours.at(-1)! < top;
        if (settled) return;
        for (const layer of layers) {
          if (at(layer.id) >= 0) map.moveLayer(layer.id, before);
          else {
            map.addLayer({ ...layer, source: DEPTH_SOURCE } as maplibregl.AddLayerObject, before);
          }
        }
      } catch {
        // The style was swapped underneath: `style.load` or `idle` runs this again.
      }
    };
    sync();
    map.on('style.load', sync);
    map.on('idle', sync);
    return () => {
      map.off('style.load', sync);
      map.off('idle', sync);
    };
  }, [map, url, opacity, quality, overChart, dark, safeM, attribution, covers]);
}

/** What was last drawn on a map, to redraw only when it changes. */
const DRAWN = new WeakMap<maplibregl.Map, string>();

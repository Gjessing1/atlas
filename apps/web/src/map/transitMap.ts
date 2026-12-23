import type { LatLng } from '@atlas/core';
import type { MapBox } from '@atlas/transit';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';

/**
 * What the two public transport views share on the map: the stops of the open list
 * (`useNearbyStopLayers`) and one service's route (`useServiceRouteLayers`).
 */

/** What the open sheet leaves of the map, measured as it really is. */
function openMapPadding(map: maplibregl.Map): Required<maplibregl.PaddingOptions> {
  const view = map.getContainer().getBoundingClientRect();
  const sheet = document
    .querySelector('.transit-sheet:not([data-hidden])')
    ?.getBoundingClientRect();
  const bar = document.querySelector('.topbar')?.getBoundingClientRect();
  const controls = document.querySelector('.map-control-grid')?.getBoundingClientRect();
  const edge = 40;
  const wide = sheet !== undefined && sheet.width >= view.width * 0.6;
  // A sheet pulled right up leaves no map: frame for its half height instead.
  const below = wide ? Math.min(view.bottom - sheet.top, view.height * 0.55) : 0;
  return {
    top: edge + (bar && bar.width >= view.width * 0.6 ? bar.bottom - view.top : 0),
    // The control column stands beside a docked sheet; a phone's sheet lies over it.
    right: edge + (controls?.width && !wide ? view.right - controls.left : 0),
    bottom: edge + below,
    left: edge + (sheet && !wide ? sheet.right - view.left : 0),
  };
}

export interface MapDrawing {
  source: string;
  /** In drawing order; the last one stands for them all. */
  layers: readonly string[];
  addLayers: (map: maplibregl.Map) => void;
  /** The layers whose features answer a click, and what to do with the one hit. */
  tappable: readonly string[];
}

/** Keep one collection drawn while there is one, and report clicks on its features. */
export function useMapDrawing(
  map: maplibregl.Map | null,
  drawing: MapDrawing,
  features: GeoJSON.FeatureCollection | null,
  onTap: (properties: Record<string, unknown>) => void,
): void {
  const { source: id, layers, addLayers, tappable } = drawing;
  useEffect(() => {
    if (!map || !features) return;
    let cancelled = false;
    const sync = () => {
      // Not gated on isStyleLoaded(): see useTransitLayers.
      if (cancelled || !map.getStyle()) return;
      const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (source) source.setData(features);
      else map.addSource(id, { type: 'geojson', data: features });
      if (!map.getLayer(layers.at(-1)!)) addLayers(map);
    };
    // Only a style swap can take the layers away. Listening to every `styledata`
    // here would answer our own setData for ever.
    const restore = () => {
      if (!map.getSource(id)) sync();
    };
    sync();
    map.on('style.load', restore);
    map.on('styledata', restore);
    return () => {
      cancelled = true;
      map.off('style.load', restore);
      map.off('styledata', restore);
    };
  }, [map, features, id, layers, addLayers]);

  const tap = useRef(onTap);
  tap.current = onTap;
  const active = features !== null;
  useEffect(() => {
    if (!map || !active) return;
    const onClick = (event: maplibregl.MapMouseEvent) => {
      const { x, y } = event.point;
      const [hit] = map.queryRenderedFeatures(
        [
          [x - 10, y - 10],
          [x + 10, y + 10],
        ],
        { layers: tappable.filter((layer) => map.getLayer(layer)) },
      );
      if (hit) tap.current(hit.properties);
    };
    const point = () => (map.getCanvas().style.cursor = 'pointer');
    const rest = () => (map.getCanvas().style.cursor = '');
    map.on('click', onClick);
    for (const layer of tappable) {
      map.on('mouseenter', layer, point);
      map.on('mouseleave', layer, rest);
    }
    return () => {
      map.off('click', onClick);
      for (const layer of tappable) {
        map.off('mouseenter', layer, point);
        map.off('mouseleave', layer, rest);
      }
      rest();
      if (map.getStyle()) {
        for (const layer of layers) if (map.getLayer(layer)) map.removeLayer(layer);
        if (map.getSource(id)) map.removeSource(id);
      }
    };
  }, [map, active, id, layers, tappable]);
}

/**
 * Frame something once per `frameKey`, then leave the camera to the user. When the
 * view closes, the map goes back to how it was, unless another place has been picked
 * meanwhile and the map is on its way there. Returns a way to show one point.
 *
 * `covered`: another view stands over this one and has the camera.
 */
export function useMapFraming(
  map: maplibregl.Map | null,
  view: { frame: MapBox; frameKey: string | null } | null,
  placeKey: string | null,
  covered = false,
): (at: LatLng) => void {
  const place = useRef(placeKey);
  place.current = placeKey;
  const framed = useRef<string | null>(null);
  const active = view !== null;
  useEffect(() => {
    if (!map || !active) return;
    const { lng, lat } = map.getCenter();
    const before = { center: [lng, lat] as [number, number], zoom: map.getZoom() };
    const about = place.current;
    return () => {
      framed.current = null;
      if (place.current === about) map.easeTo({ ...before, duration: 500 });
    };
  }, [map, active]);

  const frameKey = view?.frameKey ?? null;
  const frame = useRef(view?.frame);
  frame.current = view?.frame;
  useEffect(() => {
    const box = frame.current;
    if (!map || !box || !frameKey || covered || framed.current === frameKey) return;
    framed.current = frameKey;
    map.fitBounds([box.west, box.south, box.east, box.north], {
      padding: openMapPadding(map),
      maxZoom: 16.5,
      duration: 700,
    });
  }, [map, frameKey, covered]);

  return useCallback(
    (at) => {
      if (!map) return;
      // An offset, not `padding`: the map would keep that and skew every later move.
      const open = openMapPadding(map);
      map.easeTo({
        center: [at.lng, at.lat],
        zoom: Math.max(map.getZoom(), 14),
        offset: [(open.left - open.right) / 2, (open.top - open.bottom) / 2],
        duration: 500,
      });
    },
    [map],
  );
}

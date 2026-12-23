import type { NearbyTransit } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';

const SOURCE = 'atlas-service';
const WALK = 'atlas-service-walk';
const CASING = 'atlas-service-casing';
const RIDE = 'atlas-service-ride';
const ARROWS = 'atlas-service-arrows';
const STOPS = 'atlas-service-stops';
const BOARD = 'atlas-service-board';
const PLATFORM = 'atlas-service-platform';
const NAMES = 'atlas-service-names';
const LAYERS = [WALK, CASING, RIDE, ARROWS, STOPS, BOARD, PLATFORM, NAMES];

const kind = (name: string): maplibregl.FilterSpecification => ['==', ['get', 'kind'], name];
const selected: maplibregl.ExpressionSpecification = ['to-boolean', ['get', 'selected']];
const colour: maplibregl.ExpressionSpecification = ['get', 'colour'];

function addLayers(map: maplibregl.Map) {
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({
    id: WALK,
    type: 'line',
    source: SOURCE,
    filter: kind('walk'),
    layout: { 'line-join': 'round' }, // round caps blur a dash pattern
    paint: { 'line-color': '#5c5a56', 'line-width': 3.5, 'line-dasharray': [1, 1.6] },
  });
  map.addLayer({
    id: CASING,
    type: 'line',
    source: SOURCE,
    filter: kind('ride'),
    layout: round,
    paint: { 'line-color': '#ffffff', 'line-width': 12, 'line-opacity': 0.9 },
  });
  map.addLayer({
    id: RIDE,
    type: 'line',
    source: SOURCE,
    filter: kind('ride'),
    layout: round,
    paint: { 'line-color': colour, 'line-width': 8.5 },
  });
  // Smaller than the line is wide, or they melt into its white casing. Upright text
  // would turn half of them round to point backwards.
  map.addLayer({
    id: ARROWS,
    type: 'symbol',
    source: SOURCE,
    filter: kind('ride'),
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 45,
      'text-field': '›',
      'text-font': ['Noto Sans Bold'],
      'text-size': 17,
      'text-offset': [0, -0.12],
      'text-keep-upright': false,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': '#ffffff' },
  });
  map.addLayer({
    id: STOPS,
    type: 'circle',
    source: SOURCE,
    filter: kind('stop'),
    paint: {
      'circle-radius': ['case', selected, 9, 5.5],
      'circle-color': ['case', selected, colour, '#ffffff'],
      'circle-stroke-width': 2.5,
      'circle-stroke-color': ['case', selected, '#ffffff', colour],
    },
  });
  map.addLayer({
    id: BOARD,
    type: 'circle',
    source: SOURCE,
    filter: kind('board'),
    paint: {
      'circle-radius': 12,
      'circle-color': colour,
      'circle-stroke-width': 3.5,
      'circle-stroke-color': '#ffffff',
    },
  });
  map.addLayer({
    id: PLATFORM,
    type: 'symbol',
    source: SOURCE,
    filter: kind('board'),
    layout: {
      'text-field': ['get', 'platform'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 13,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': '#ffffff' },
  });
  map.addLayer({
    id: NAMES,
    type: 'symbol',
    source: SOURCE,
    filter: ['in', ['get', 'kind'], ['literal', ['stop', 'board']]],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-offset': [0, 1.3],
      'text-anchor': 'top',
      // The chosen stop and the platform win the space over the rest.
      'symbol-sort-key': ['case', selected, 0, kind('board') as never, 1, 2],
    },
    paint: { 'text-color': '#172033', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
  });
}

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

/**
 * The chosen service on the map: the walk to its platform, its route with arrows
 * the way it runs, and its stops to tap.
 *
 * The camera frames each run once and then belongs to the user. Leaving the route
 * puts the map back where the place card had it.
 */
export function useServiceRouteLayers(
  map: maplibregl.Map | null,
  nearby: NearbyTransit,
): (at: LatLng) => void {
  const { route, selectStop } = nearby;
  const features = route?.features ?? null;

  useEffect(() => {
    if (!map || !features) return;
    let cancelled = false;
    const sync = () => {
      // Not gated on isStyleLoaded(): see useTransitLayers.
      if (cancelled || !map.getStyle()) return;
      const source = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (source) source.setData(features);
      else map.addSource(SOURCE, { type: 'geojson', data: features });
      if (!map.getLayer(NAMES)) addLayers(map);
    };
    // Only a style swap can take the layers away. Listening to every `styledata`
    // here would answer our own setData for ever.
    const restore = () => {
      if (!map.getSource(SOURCE)) sync();
    };
    sync();
    map.on('style.load', restore);
    map.on('styledata', restore);
    return () => {
      cancelled = true;
      map.off('style.load', restore);
      map.off('styledata', restore);
    };
  }, [map, features]);

  const active = features !== null;
  useEffect(() => {
    if (!map || !active) return;
    const { lng, lat } = map.getCenter();
    const before = { center: [lng, lat] as [number, number], zoom: map.getZoom() };
    const onClick = (event: maplibregl.MapMouseEvent) => {
      const layers = [BOARD, STOPS].filter((id) => map.getLayer(id));
      const { x, y } = event.point;
      const [hit] = map.queryRenderedFeatures(
        [
          [x - 10, y - 10],
          [x + 10, y + 10],
        ],
        { layers },
      );
      const index: unknown = hit?.properties['index'];
      if (typeof index === 'number') selectStop(index);
    };
    const point = () => (map.getCanvas().style.cursor = 'pointer');
    const rest = () => (map.getCanvas().style.cursor = '');
    map.on('click', onClick);
    for (const id of [BOARD, STOPS]) {
      map.on('mouseenter', id, point);
      map.on('mouseleave', id, rest);
    }
    return () => {
      map.off('click', onClick);
      for (const id of [BOARD, STOPS]) {
        map.off('mouseenter', id, point);
        map.off('mouseleave', id, rest);
      }
      rest();
      if (map.getStyle()) {
        for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(SOURCE)) map.removeSource(SOURCE);
      }
      map.easeTo({ ...before, duration: 500 });
    };
  }, [map, active, selectStop]);

  const frameKey = route?.frameKey ?? null;
  const frame = useRef(route?.frame);
  frame.current = route?.frame;
  useEffect(() => {
    const box = frame.current;
    if (!map || !frameKey || !box) return;
    map.fitBounds([box.west, box.south, box.east, box.north], {
      padding: openMapPadding(map),
      maxZoom: 16.5,
      duration: 700,
    });
  }, [map, frameKey]);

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

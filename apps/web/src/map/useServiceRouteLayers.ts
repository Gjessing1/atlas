import type { NearbyTransit } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import type maplibregl from 'maplibre-gl';

import { useMapDrawing, useMapFraming, type MapDrawing } from './transitMap.js';

const SOURCE = 'atlas-service';
const WALK = 'atlas-service-walk';
const CASING = 'atlas-service-casing';
const RIDE = 'atlas-service-ride';
const ARROWS = 'atlas-service-arrows';
const STOPS = 'atlas-service-stops';
const BOARD = 'atlas-service-board';
const PLATFORM = 'atlas-service-platform';
const NAMES = 'atlas-service-names';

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

const DRAWING: MapDrawing = {
  source: SOURCE,
  layers: [WALK, CASING, RIDE, ARROWS, STOPS, BOARD, PLATFORM, NAMES],
  addLayers,
  tappable: [BOARD, STOPS],
};

/**
 * The chosen service on the map: the walk to its platform, its route with arrows
 * the way it runs, and its stops to tap.
 *
 * The camera frames each run once and then belongs to the user. Leaving the route
 * puts the map back where the list or the place card had it.
 */
export function useServiceRouteLayers(
  map: maplibregl.Map | null,
  nearby: NearbyTransit,
): (at: LatLng) => void {
  const { route, selectStop, placeKey } = nearby;
  useMapDrawing(map, DRAWING, route?.features ?? null, ({ index }) => {
    if (typeof index === 'number') selectStop(index);
  });
  return useMapFraming(map, route, placeKey);
}

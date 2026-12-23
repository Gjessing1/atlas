import type { NearbyTransit } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { SERVICE_FALLBACK_COLOUR } from '@atlas/transit';
import type maplibregl from 'maplibre-gl';

import { useMapDrawing, useMapFraming, type MapDrawing } from './transitMap.js';

const SOURCE = 'atlas-nearby-stops';
const HALO = 'atlas-nearby-stops-halo';
const DOTS = 'atlas-nearby-stops-dots';
const NAMES = 'atlas-nearby-stops-names';

const selected: maplibregl.ExpressionSpecification = ['to-boolean', ['get', 'selected']];

function addLayers(map: maplibregl.Map) {
  map.addLayer({
    id: HALO,
    type: 'circle',
    source: SOURCE,
    filter: selected,
    paint: {
      'circle-radius': 24,
      'circle-color': SERVICE_FALLBACK_COLOUR,
      'circle-opacity': 0.25,
    },
  });
  map.addLayer({
    id: DOTS,
    type: 'circle',
    source: SOURCE,
    paint: {
      'circle-radius': ['case', selected, 13, 8],
      'circle-color': SERVICE_FALLBACK_COLOUR,
      'circle-stroke-width': ['case', selected, 4, 2.5],
      'circle-stroke-color': '#ffffff',
    },
  });
  map.addLayer({
    id: NAMES,
    type: 'symbol',
    source: SOURCE,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 13,
      'text-offset': [0, 1.3],
      'text-anchor': 'top',
      // The chosen stop's name wins the space.
      'symbol-sort-key': ['case', selected, 0, 1],
    },
    paint: { 'text-color': '#172033', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
  });
}

const DRAWING: MapDrawing = {
  source: SOURCE,
  layers: [HALO, DOTS, NAMES],
  addLayers,
  tappable: [DOTS, NAMES],
};

/**
 * The stops of the open list, to tap for their departures. Returns a way to bring one
 * into view. Call it after `useServiceRouteLayers`: when both close at once, the last
 * to put the camera back is the one that was opened first.
 */
export function useNearbyStopLayers(
  map: maplibregl.Map | null,
  nearby: NearbyTransit,
): (at: LatLng) => void {
  const { stops, revealStop, placeKey, view } = nearby;
  useMapDrawing(map, DRAWING, stops?.features ?? null, ({ id }) => {
    if (typeof id === 'string') revealStop(id);
  });
  return useMapFraming(map, stops, placeKey, view === 'route');
}

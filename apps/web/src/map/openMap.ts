import type { LatLng } from '@atlas/core';
import type maplibregl from 'maplibre-gl';

/** What the open sheet or planner leaves of the map, measured as it really is. */
export function openMapPadding(map: maplibregl.Map): Required<maplibregl.PaddingOptions> {
  const view = map.getContainer().getBoundingClientRect();
  const panel = document
    .querySelector('.transit-sheet:not([data-hidden]), .route-panel')
    ?.getBoundingClientRect();
  const bar = document.querySelector('.topbar')?.getBoundingClientRect();
  const controls = document.querySelector('.map-control-grid')?.getBoundingClientRect();
  const edge = 40;
  const wide = panel !== undefined && panel.width >= view.width * 0.6;
  // A sheet pulled right up leaves no map: frame for its half height instead.
  const below = wide ? Math.min(view.bottom - panel.top, view.height * 0.55) : 0;
  const beside = panel && !wide ? panel : null;
  const onRight = beside !== null && beside.left - view.left > view.width / 2;
  return {
    top: edge + (bar && bar.width >= view.width * 0.6 ? bar.bottom - view.top : 0),
    right:
      edge +
      Math.max(
        // The control column stands beside a docked sheet; a phone's sheet lies over it.
        controls?.width && !wide ? view.right - controls.left : 0,
        beside && onRight ? view.right - beside.left : 0,
      ),
    bottom: edge + below,
    left: edge + (beside && !onRight ? beside.right - view.left : 0),
  };
}

/** Moves to a place, in the middle of the map that is left open. */
export function showInOpenMap(map: maplibregl.Map, at: LatLng): void {
  // An offset, not `padding`: the map would keep that and skew every later move.
  const open = openMapPadding(map);
  map.easeTo({
    center: [at.lng, at.lat],
    zoom: Math.max(map.getZoom(), 14),
    offset: [(open.left - open.right) / 2, (open.top - open.bottom) / 2],
    duration: 500,
  });
}

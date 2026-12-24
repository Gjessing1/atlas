import type { BoatController } from '@atlas/app-hooks';
import type { FeatureCollection } from 'geojson';
import maplibregl, { type LayerSpecification } from 'maplibre-gl';
import { useEffect, useRef } from 'react';

type BoatShapes = Pick<
  BoatController,
  'phase' | 'fix' | 'status' | 'mob' | 'courseLine' | 'routeShape' | 'mobShape'
>;

const ROUTE = 'atlas-boat-route';
const COURSE = 'atlas-boat-course';
const MOB = 'atlas-boat-mob';
const SOURCES = [ROUTE, COURSE, MOB];

// The planner's violet, so the plan and the route being steered are one line.
const ROUTE_COLOR = '#7048c9';
const COURSE_COLOR = '#0b4fc4';
const MOB_COLOR = '#b3261e';
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

const kind = (...kinds: string[]): maplibregl.ExpressionSpecification => [
  'in',
  ['get', 'kind'],
  ['literal', kinds],
];
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;

/** A text beside a mark. The halo has to hold over chart ink as well as open water. */
const label = (
  id: string,
  source: string,
  filter: maplibregl.ExpressionSpecification,
  color: string,
  size = 14,
): LayerSpecification => ({
  id,
  type: 'symbol',
  source,
  filter,
  layout: {
    'text-field': ['get', 'text'],
    'text-font': ['Noto Sans Bold'],
    'text-size': size,
    'text-anchor': 'left',
    'text-offset': [0.9, 0],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: { 'text-color': color, 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
});

// Every line wears a white casing: the chart below is buff, blue, green and white,
// and the dark basemap nearly black.
const LAYERS: LayerSpecification[] = [
  {
    id: 'atlas-boat-route-casing',
    type: 'line',
    source: ROUTE,
    filter: kind('route', 'route-active', 'route-done'),
    layout: ROUND,
    paint: {
      'line-color': '#ffffff',
      'line-width': ['match', ['get', 'kind'], 'route-active', 11, 8],
      'line-opacity': 0.9,
    },
  },
  {
    id: 'atlas-boat-route-line',
    type: 'line',
    source: ROUTE,
    filter: kind('route', 'route-active', 'route-done'),
    layout: ROUND,
    paint: {
      'line-color': ['match', ['get', 'kind'], 'route-done', '#7d8590', ROUTE_COLOR],
      'line-width': ['match', ['get', 'kind'], 'route-active', 7, 4],
    },
  },
  {
    id: 'atlas-boat-route-points',
    type: 'circle',
    source: ROUTE,
    filter: kind('route-point'),
    paint: {
      'circle-radius': ['match', ['get', 'state'], 'next', 9, 6],
      'circle-color': ['match', ['get', 'state'], 'next', ROUTE_COLOR, '#ffffff'],
      'circle-stroke-width': 3,
      'circle-stroke-color': [
        'match',
        ['get', 'state'],
        'next',
        '#ffffff',
        'done',
        '#7d8590',
        ROUTE_COLOR,
      ],
    },
  },
  label(
    'atlas-boat-route-names',
    ROUTE,
    ['all', kind('route-point'), ['!=', ['get', 'state'], 'done']],
    '#3d2380',
  ),
  {
    id: 'atlas-boat-course-casing',
    type: 'line',
    source: COURSE,
    filter: kind('course', 'course-ahead'),
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': '#ffffff',
      'line-width': ['match', ['get', 'kind'], 'course', 7, 4],
      'line-opacity': ['match', ['get', 'kind'], 'course', 0.9, 0.6],
    },
  },
  {
    id: 'atlas-boat-course-line',
    type: 'line',
    source: COURSE,
    filter: kind('course'),
    paint: { 'line-color': COURSE_COLOR, 'line-width': 3.5 },
  },
  {
    id: 'atlas-boat-course-ahead',
    type: 'line',
    source: COURSE,
    filter: kind('course-ahead'),
    paint: { 'line-color': COURSE_COLOR, 'line-width': 2, 'line-dasharray': [4, 3] },
  },
  {
    id: 'atlas-boat-course-marks',
    type: 'circle',
    source: COURSE,
    filter: kind('course-mark'),
    paint: {
      'circle-radius': 5,
      'circle-color': '#ffffff',
      'circle-stroke-width': 3,
      'circle-stroke-color': COURSE_COLOR,
    },
  },
  label('atlas-boat-course-times', COURSE, kind('course-mark'), COURSE_COLOR, 13),
  {
    id: 'atlas-boat-mob-casing',
    type: 'line',
    source: MOB,
    filter: kind('mob-line'),
    layout: ROUND,
    paint: { 'line-color': '#ffffff', 'line-width': 11, 'line-opacity': 0.95 },
  },
  {
    id: 'atlas-boat-mob-line',
    type: 'line',
    source: MOB,
    filter: kind('mob-line'),
    layout: ROUND,
    paint: { 'line-color': MOB_COLOR, 'line-width': 6 },
  },
  {
    id: 'atlas-boat-mob-mark',
    type: 'circle',
    source: MOB,
    filter: kind('mob'),
    paint: {
      'circle-radius': 12,
      'circle-color': MOB_COLOR,
      'circle-stroke-width': 4,
      'circle-stroke-color': '#ffffff',
    },
  },
  label('atlas-boat-mob-label', MOB, kind('mob'), MOB_COLOR, 18),
];

/** What each source was last given, so putting the layers back does not redraw them. */
const applied = new WeakMap<object, FeatureCollection>();

function show(map: maplibregl.Map, shapes: Record<string, FeatureCollection>): void {
  for (const id of SOURCES) {
    const data = shapes[id]!;
    let source = map.getSource<maplibregl.GeoJSONSource>(id);
    if (!source) {
      map.addSource(id, { type: 'geojson', data });
      source = map.getSource<maplibregl.GeoJSONSource>(id)!;
    } else if (applied.get(source) !== data) source.setData(data);
    applied.set(source, data);
  }
  for (const layer of LAYERS) if (!map.getLayer(layer.id)) map.addLayer(layer);
}

function hide(map: maplibregl.Map): void {
  for (const { id } of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
}

/** Bow up; turned by the marker. Drawn with a white edge like every other mark at sea. */
const HULL =
  '<svg viewBox="0 0 32 44" width="32" height="44" aria-hidden="true">' +
  '<path d="M16 2.5c6.4 6.8 9.8 14.4 9.8 23.2 0 5.2-.9 10-2.3 14.3H8.5C7.1 35.7 6.2 30.9 6.2 25.7 6.2 16.9 9.6 9.3 16 2.5z"/>' +
  '</svg>';

/**
 * The boat, its course line, the route being steered and a person overboard, on
 * the map. Mounted after the other layer hooks, so it is drawn over them.
 */
export function useBoatLayers(map: maplibregl.Map | null, boat: BoatShapes): void {
  const { phase, fix, status, mob, courseLine, routeShape, mobShape } = boat;
  const on = phase === 'on';
  const marked = mob !== null;

  useEffect(() => {
    if (!map || !on) return;
    const shapes = {
      // With somebody in the water the only line to follow is the one back (B20).
      [ROUTE]: marked ? EMPTY : routeShape,
      [COURSE]: courseLine,
      [MOB]: mobShape,
    };
    // Not gated on `isStyleLoaded`: that is false while any tile is on its way,
    // which under way is most of the time.
    const sync = () => {
      try {
        show(map, shapes);
      } catch {
        // No style yet; `style.load` comes.
      }
    };
    sync();
    map.on('style.load', sync);
    map.on('styledata', sync);
    map.on('idle', sync);
    return () => {
      map.off('style.load', sync);
      map.off('styledata', sync);
      map.off('idle', sync);
    };
  }, [map, on, marked, routeShape, courseLine, mobShape]);

  useEffect(() => {
    if (!map || !on) return;
    return () => {
      // The map may be gone already when the whole app unmounts.
      if (map.style) hide(map);
    };
  }, [map, on]);

  const markerRef = useRef<maplibregl.Marker | null>(null);
  const live = status.state === 'live';
  useEffect(() => {
    if (!map || !on || !fix) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'boat-marker';
      el.innerHTML = `${HULL}<span class="boat-marker-dot"></span>`;
      markerRef.current = new maplibregl.Marker({ element: el, rotationAlignment: 'map' })
        .setLngLat(fix)
        .addTo(map);
    }
    const marker = markerRef.current;
    marker.setLngLat(fix).setRotation(fix.courseDeg ?? 0);
    const el = marker.getElement();
    // Without a course there is no way it points (B4), so it is only a dot.
    el.dataset['course'] = fix.courseDeg === null ? 'unknown' : 'known';
    el.dataset['live'] = String(live);
  }, [map, on, fix, live]);
  useEffect(
    () => () => {
      markerRef.current?.remove();
      markerRef.current = null;
    },
    [map],
  );
}

import { waypointLabel, type LatLng, tr } from '@atlas/core';
import { BoatPlanFraming } from '@atlas/navigation';
import { viaInsertIndex, type RoutePath } from '@atlas/routing';
import type { Feature, FeatureCollection } from 'geojson';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';
import { reverseGeocode } from '../routing/reverseGeocode.js';
import type { RoutePlanner } from '../routing/useRoute.js';

const SOURCE_ID = 'atlas-route';
const ALT_CASING = 'atlas-route-alt-casing';
const ALT_LINE = 'atlas-route-alt-line';
const SEL_CASING = 'atlas-route-sel-casing';
const SEL_LINE = 'atlas-route-sel-line';
const SEL_STRAIGHT = 'atlas-route-sel-straight';
const SEL_ARROWS = 'atlas-route-sel-arrows';
const ROUTE_LAYERS = [ALT_CASING, ALT_LINE, SEL_CASING, SEL_LINE, SEL_STRAIGHT, SEL_ARROWS];
const ROUTE_COLOR = '#7048c9';
/** How near a leg of a boat plan a press may land and still take hold of it. */
const LEG_GRAB_PX = 8;
const LEG_DRAFT = 'atlas-route-leg-draft';

function routeCollection(paths: RoutePath[], selected: number): FeatureCollection {
  const features: Feature[] = paths.flatMap((path, index) => {
    const straightEdges = new Set<number>();
    for (const range of path.straightRanges ?? []) {
      for (let i = range.start; i < range.end; i++) straightEdges.add(i);
    }
    const pieces: Feature[] = [];
    let start = 0;
    while (start < path.points.length - 1) {
      const straight = straightEdges.has(start);
      let end = start + 1;
      while (end < path.points.length - 1 && straightEdges.has(end) === straight) end++;
      pieces.push({
        type: 'Feature',
        properties: { index, selected: index === selected, straight },
        geometry: {
          type: 'LineString',
          coordinates: path.points.slice(start, end + 1).map((p) => [p.lng, p.lat]),
        },
      });
      start = end;
    }
    return pieces;
  });
  // Draw the selected path last within each layer so it wins overlaps.
  features.sort((a, b) => Number(a.properties!['selected']) - Number(b.properties!['selected']));
  return { type: 'FeatureCollection', features };
}

/**
 * Renders the planned route on the map: alternative paths (muted, clickable),
 * the selected path on top, and draggable numbered waypoint markers. Also
 * owns route-mode click handling — click to append a stop, click on the
 * selected line to insert a via point into that section.
 */
export function useRouteLayers(
  map: maplibregl.Map | null,
  route: RoutePlanner,
  /**
   * Hide the routed line while another travel mode owns the map — public
   * transport draws its own journey, and two lines answering "how do I get
   * there" at once is one too many. The waypoint markers stay: they are the
   * plan's endpoints whichever mode is answering.
   */
  hideLine = false,
  /** While `.current` is true (e.g. the measure tool is open), route-mode clicks yield. */
  suppressClicks?: { readonly current: boolean },
): void {
  // Handlers are registered once per map; latest state flows through a ref.
  const routeRef = useRef(route);
  routeRef.current = route;
  const draggingRef = useRef(false);

  const boat = route.profile === 'boat' && !hideLine;
  const boatRef = useRef(boat);
  boatRef.current = boat;

  // Label a stop the user placed by hand (click or drag) with whatever is
  // there. In-flight lookups are aborted when the hook unmounts.
  const pendingLabels = useRef(new Set<AbortController>());
  const labelStop = useCallback((id: number, at: LatLng) => {
    // The nearest address is ashore, and asking would send a point at sea out.
    if (boatRef.current) return;
    const controller = new AbortController();
    pendingLabels.current.add(controller);
    void reverseGeocode(at, controller.signal)
      .then((name) => {
        if (name) routeRef.current.nameWaypoint(id, name, at);
      })
      .finally(() => pendingLabels.current.delete(controller));
  }, []);
  useEffect(() => {
    const pending = pendingLabels.current;
    return () => {
      for (const controller of pending) controller.abort();
      pending.clear();
    };
  }, []);

  // ---- route lines (geojson source + 4 layers, style-swap resilient) ----
  useEffect(() => {
    if (!map) return;
    const paths = route.active && !hideLine ? (route.paths ?? []) : [];
    const data = routeCollection(paths, route.selectedPath);
    let cancelled = false;
    let shown: maplibregl.GeoJSONSource | undefined;

    const sync = () => {
      if (cancelled) return;
      // Not gated on isStyleLoaded(): that is false while any tile is on its way,
      // which left the line a point behind for as long as the overlays loaded.
      // getStyle() fails only before a style exists; style.load comes then.
      try {
        if (!map.getStyle()) return;
      } catch {
        return;
      }
      if (paths.length === 0) {
        for (const id of ROUTE_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
        return;
      }
      const source = map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (!source) {
        map.addSource(SOURCE_ID, { type: 'geojson', data });
        shown = map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      } else if (source !== shown) {
        // Once per source: setting it again on every idle would cause the next idle.
        source.setData(data);
        shown = source;
      }
      if (!map.getLayer(ALT_CASING)) {
        const line = { 'line-cap': 'round', 'line-join': 'round' } as const;
        const selected: maplibregl.ExpressionSpecification = ['to-boolean', ['get', 'selected']];
        const selectedFollow: maplibregl.ExpressionSpecification = [
          'all',
          selected,
          ['!', ['to-boolean', ['get', 'straight']]],
        ];
        const unselected: maplibregl.ExpressionSpecification = ['!', selected];
        map.addLayer({
          id: ALT_CASING,
          type: 'line',
          source: SOURCE_ID,
          filter: unselected,
          layout: line,
          paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.7 },
        });
        map.addLayer({
          id: ALT_LINE,
          type: 'line',
          source: SOURCE_ID,
          filter: unselected,
          layout: line,
          paint: { 'line-color': '#8f8f9d', 'line-width': 4, 'line-opacity': 0.8 },
        });
        map.addLayer({
          id: SEL_CASING,
          type: 'line',
          source: SOURCE_ID,
          filter: selected,
          layout: line,
          paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.85 },
        });
        map.addLayer({
          id: SEL_LINE,
          type: 'line',
          source: SOURCE_ID,
          filter: selectedFollow,
          layout: line,
          paint: { 'line-color': ROUTE_COLOR, 'line-width': 4.5 },
        });
        map.addLayer({
          id: SEL_STRAIGHT,
          type: 'line',
          source: SOURCE_ID,
          filter: ['all', selected, ['to-boolean', ['get', 'straight']]],
          layout: line,
          paint: { 'line-color': ROUTE_COLOR, 'line-width': 4.5, 'line-dasharray': [2, 2] },
        });
        // Travel-direction chevrons along the selected path — the only cue to
        // which way a round trip runs (its Reverse button flips these).
        // keep-upright must stay off or right-to-left segments would flip the
        // glyph "upright" and point it backwards.
        map.addLayer({
          id: SEL_ARROWS,
          type: 'symbol',
          source: SOURCE_ID,
          filter: selectedFollow,
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 80,
            'text-field': '›',
            'text-font': ['Noto Sans Bold'],
            'text-size': 20,
            'text-offset': [0, -0.12],
            'text-keep-upright': false,
            'text-allow-overlap': true,
            'text-ignore-placement': true,
          },
          paint: { 'text-color': '#ffffff' },
        });
      }
    };

    sync();
    map.on('style.load', sync);
    map.on('idle', sync);
    return () => {
      cancelled = true;
      map.off('style.load', sync);
      map.off('idle', sync);
    };
  }, [map, route.active, route.paths, route.selectedPath, hideLine]);

  // A planner is a map viewport constraint, not merely a card painted over the
  // map. Frame the selected route inside the part that remains visible: beside
  // the desktop panel, or above the phone sheet.
  const boatFraming = useRef(new BoatPlanFraming());
  useEffect(() => {
    if (!map || !route.active || hideLine || draggingRef.current) return;
    const path = route.paths?.[route.selectedPath];
    if (!path || path.points.length < 2) return;
    if (boat) {
      const view = map.getBounds();
      const inView = ({ lng, lat }: LatLng) => view.contains([lng, lat]);
      if (!boatFraming.current.shouldFrame(routeRef.current.waypoints, inView)) return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const point of path.points) bounds.extend([point.lng, point.lat]);
    if (bounds.isEmpty()) return;
    const compact = window.matchMedia('(max-width: 640px)').matches;
    map.fitBounds(bounds, {
      padding: compact
        ? { top: 48, right: 36, bottom: Math.min(380, window.innerHeight * 0.46), left: 36 }
        : { top: 48, right: boat ? 420 : 360, bottom: 48, left: 48 },
      maxZoom: 15,
      duration: 650,
    });
  }, [map, route.active, route.paths, route.selectedPath, hideLine, boat]);

  // A single point has no path, so the effect above never sees it.
  useEffect(() => {
    if (route.waypoints.length < 2) boatFraming.current.shouldFrame(route.waypoints, () => true);
  }, [route.waypoints]);

  // ---- route-mode clicks: select an alternative / insert via / add stop ----
  useEffect(() => {
    if (!map) return;
    const onClick = (e: maplibregl.MapMouseEvent) => {
      if (suppressClicks?.current) return;
      const r = routeRef.current;
      if (!r.active) return;
      const present = ROUTE_LAYERS.filter((id) => map.getLayer(id));
      const { x, y } = e.point;
      const near = boatRef.current ? LEG_GRAB_PX : 0;
      const hit = present.length
        ? map.queryRenderedFeatures(
            [
              [x - near, y - near],
              [x + near, y + near],
            ],
            { layers: present },
          )[0]
        : undefined;
      const at = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      if (hit) {
        const index = hit.properties?.['index'] as number | undefined;
        if (index !== undefined && index !== r.selectedPath) {
          r.selectPath(index); // clicked an alternative: make it the route
          return;
        }
        // Clicked the selected line: insert a via point into that section.
        const path = r.paths?.[r.selectedPath];
        if (path && !r.roundTrip && r.waypoints.length >= 2) {
          const insertAt = viaInsertIndex(
            path.points,
            r.waypoints.map((w) => w.pos),
            at,
          );
          labelStop(r.insertWaypoint(insertAt, at), at);
          return;
        }
      }
      labelStop(r.addWaypoint(at), at);
    };
    const setPointer = () => (map.getCanvas().style.cursor = 'pointer');
    const clearPointer = () => (map.getCanvas().style.cursor = '');
    map.on('click', onClick);
    map.on('mouseenter', ALT_LINE, setPointer);
    map.on('mouseleave', ALT_LINE, clearPointer);
    return () => {
      map.off('click', onClick);
      map.off('mouseenter', ALT_LINE, setPointer);
      map.off('mouseleave', ALT_LINE, clearPointer);
    };
  }, [map, labelStop, suppressClicks]);

  // ---- boat plans: take hold of a leg and pull a new point out of it ----
  useEffect(() => {
    if (!map || !route.active || !boat) return;
    const grab = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      const r = routeRef.current;
      const path = r.paths?.[0];
      const { originalEvent } = e;
      const touch = 'touches' in originalEvent;
      if (!path || r.waypoints.length < 2 || suppressClicks?.current) return;
      if (touch ? originalEvent.touches.length !== 1 : originalEvent.button !== 0) return;
      // A point lies on the line too, and is dragged as itself.
      if (originalEvent.target instanceof Element) {
        if (originalEvent.target.closest('.maplibregl-marker')) return;
      }
      const { x, y } = e.point;
      if (!map.getLayer(SEL_LINE)) return;
      const box: [[number, number], [number, number]] = [
        [x - LEG_GRAB_PX, y - LEG_GRAB_PX],
        [x + LEG_GRAB_PX, y + LEG_GRAB_PX],
      ];
      if (map.queryRenderedFeatures(box, { layers: [SEL_LINE] }).length === 0) return;
      e.preventDefault(); // the map stays put under the hand
      const stops = r.waypoints.map((w) => w.pos);
      const insertAt = viaInsertIndex(path.points, stops, e.lngLat);
      const from = stops[insertAt - 1]!;
      const to = stops[insertAt]!;
      let at: LatLng | null = null;
      const move = (m: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
        // Less than this is a click, which puts the point where it was made.
        if (!at && Math.hypot(m.point.x - x, m.point.y - y) <= 3) return;
        at = { lat: m.lngLat.lat, lng: m.lngLat.lng };
        const data: Feature = {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [from, at, to].map((p) => [p.lng, p.lat]),
          },
        };
        const source = map.getSource<maplibregl.GeoJSONSource>(LEG_DRAFT);
        if (source) source.setData(data);
        else {
          map.addSource(LEG_DRAFT, { type: 'geojson', data });
          map.addLayer({
            id: LEG_DRAFT,
            type: 'line',
            source: LEG_DRAFT,
            layout: { 'line-join': 'round' },
            paint: { 'line-color': ROUTE_COLOR, 'line-width': 4, 'line-dasharray': [1.5, 1] },
          });
        }
      };
      const drop = () => {
        end();
        if (at) routeRef.current.insertWaypoint(insertAt, at);
      };
      const end = () => {
        map.off('mousemove', move);
        map.off('touchmove', move);
        map.off('touchend', drop);
        map.off('touchcancel', end);
        // On the window: the button may be let go over the panel.
        window.removeEventListener('mouseup', drop);
        if (map.getLayer(LEG_DRAFT)) map.removeLayer(LEG_DRAFT);
        if (map.getSource(LEG_DRAFT)) map.removeSource(LEG_DRAFT);
      };
      if (touch) {
        map.on('touchmove', move);
        map.on('touchend', drop);
        map.on('touchcancel', end);
      } else {
        map.on('mousemove', move);
        window.addEventListener('mouseup', drop);
      }
    };
    const setPointer = () => (map.getCanvas().style.cursor = 'grab');
    const clearPointer = () => (map.getCanvas().style.cursor = '');
    map.on('mousedown', grab);
    map.on('touchstart', grab);
    map.on('mouseenter', SEL_CASING, setPointer);
    map.on('mouseleave', SEL_CASING, clearPointer);
    return () => {
      map.off('mousedown', grab);
      map.off('touchstart', grab);
      map.off('mouseenter', SEL_CASING, setPointer);
      map.off('mouseleave', SEL_CASING, clearPointer);
      clearPointer();
    };
  }, [map, route.active, boat, suppressClicks]);

  // ---- waypoint markers (DOM overlays survive style swaps by themselves) ----
  const markersRef = useRef(new Map<number, maplibregl.Marker>());
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const showPointActions = useCallback(
    (id: number, at: LatLng) => {
      if (!map) return;
      const r = routeRef.current;
      const index = r.waypoints.findIndex((w) => w.id === id);
      if (index < 0) return;
      const waypoint = r.waypoints[index]!;
      popupRef.current?.remove();
      const content = document.createElement('div');
      content.className = 'route-point-actions';
      const title = document.createElement('strong');
      title.textContent = waypoint.name ?? tr('Point {index}', { index: index + 1 });
      content.append(title);
      const action = (label: string, run: () => void) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          run();
          popupRef.current?.remove();
        });
        content.append(button);
      };
      action(tr('Remove'), () => routeRef.current.removeWaypoint(id));
      if (index > 0) action(tr('Make start'), () => routeRef.current.makeStart(id));
      if (index < r.waypoints.length - 1) {
        action(tr('Make finish'), () => routeRef.current.makeFinish(id));
        if (boatRef.current) {
          if (waypoint.trackAfter)
            action(tr('Straight leg to next'), () => routeRef.current.setLegStraight(id, false));
        } else if (!r.roundTrip) {
          action(
            waypoint.straightAfter ? tr('Follow paths to next') : tr('Straight line to next'),
            () => routeRef.current.setLegStraight(id, !waypoint.straightAfter),
          );
          // A saved-line leg is neither routed nor direct: offer routing it too.
          if (waypoint.trackAfter)
            action(tr('Route along paths to next'), () =>
              routeRef.current.setLegStraight(id, false),
            );
        }
      }
      const nameButton = document.createElement('button');
      nameButton.type = 'button';
      nameButton.textContent = tr('Name it');
      nameButton.addEventListener('click', (event) => {
        event.stopPropagation();
        nameButton.remove();
        const input = document.createElement('input');
        input.type = 'text';
        input.value = waypoint.name ?? '';
        input.placeholder = tr('Point name');
        input.setAttribute('aria-label', tr('Point name'));
        const save = document.createElement('button');
        save.type = 'button';
        save.textContent = tr('Save name');
        const commit = () => {
          routeRef.current.renameWaypoint(id, input.value);
          popupRef.current?.remove();
        };
        input.addEventListener('keydown', (key) => {
          if (key.key === 'Enter') commit();
        });
        save.addEventListener('click', commit);
        content.append(input, save);
        input.focus();
      });
      content.append(nameButton);
      popupRef.current = new maplibregl.Popup({ closeButton: false, offset: 22 })
        .setLngLat([at.lng, at.lat])
        .setDOMContent(content)
        .addTo(map);
    },
    [map],
  );
  useEffect(() => {
    if (!map) return;
    const markers = markersRef.current;
    const wanted = route.active ? route.waypoints : [];
    const wantedIds = new Set(wanted.map((w) => w.id));

    for (const [id, marker] of markers) {
      if (!wantedIds.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }
    wanted.forEach((waypoint, index) => {
      // The panel's row and this pin must say the same thing, so both read the
      // one label function rather than each spelling the alphabet out.
      const label = boat ? String(index + 1) : waypointLabel(index, route.roundTrip, wanted.length);
      let marker = markers.get(waypoint.id);
      if (!marker) {
        const el = document.createElement('div');
        el.className = 'route-waypoint-marker';
        marker = new maplibregl.Marker({ element: el, draggable: true });
        marker.setLngLat(waypoint.pos).addTo(map);
        const id = waypoint.id;
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          showPointActions(
            id,
            routeRef.current.waypoints.find((w) => w.id === id)?.pos ?? waypoint.pos,
          );
        });
        marker.on('dragstart', () => {
          draggingRef.current = true;
          popupRef.current?.remove();
        });
        marker.on('drag', () => {
          const point = marker!.getLngLat();
          routeRef.current.previewWaypointMove(id, { lat: point.lat, lng: point.lng });
        });
        marker.on('dragend', () => {
          draggingRef.current = false;
          const lngLat = marker!.getLngLat();
          const at = { lat: lngLat.lat, lng: lngLat.lng };
          // The move drops the old label (it described the old spot); look up
          // what is at the new one.
          routeRef.current.finishWaypointMove(id, at);
          labelStop(id, at);
        });
        markers.set(id, marker);
      } else {
        marker.setLngLat(waypoint.pos);
      }
      marker.getElement().textContent = label;
    });
  }, [map, route.active, route.waypoints, route.roundTrip, boat, labelStop, showPointActions]);

  // Drop all markers when the map goes away or route mode ends entirely.
  useEffect(() => {
    const markers = markersRef.current;
    return () => {
      for (const marker of markers.values()) marker.remove();
      markers.clear();
      popupRef.current?.remove();
    };
  }, [map]);
}

export type { LatLng };

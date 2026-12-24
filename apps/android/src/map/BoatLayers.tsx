import type { LatLng } from '@atlas/core';
import { GeoJSONSource, ViewAnnotation } from '@maplibre/maplibre-react-native';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BOAT_COLOR, BOAT_IMAGE_ID } from '../boat/boatShape';
import type { BoatView } from '../boat/useBoatView';
import { LucideIcon } from '../ui/LucideIcon';
import { TopLayer, useTopLayerGeneration } from './topLayers';

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const of = (shape: GeoJSON.FeatureCollection, keep: (kind: string) => boolean) => ({
  type: 'FeatureCollection' as const,
  features: shape.features.filter((feature) => keep(String(feature.properties?.['kind']))),
});

const is = (kind: string) => ['==', ['get', 'kind'], kind] as ['==', ['get', string], string];
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
const FONT = ['Noto Sans Bold'];
const ALARM = '#d32f2f';
const WATCH = '#0f766e';
/** Every line has a white edge: the chart under it is blue, buff, green or black. */
const EDGE = '#ffffff';

const LABEL = {
  'text-field': ['get', 'text'] as ['get', string],
  'text-font': FONT,
  'text-size': 14,
  'text-anchor': 'left',
  'text-offset': [0.9, 0] as [number, number],
  'text-optional': true,
} as const;
const LABEL_PAINT = {
  'text-color': '#0b1117',
  'text-halo-color': '#ffffff',
  'text-halo-width': 2,
} as const;

/**
 * What the boat screen and the anchor watch draw on the chart: the route steered
 * (docs/BOAT.md B9–B13), the course line, the way back to somebody overboard and
 * the watch circle.
 *
 * Text has sources of its own. MapLibre Native holds a whole source back while the
 * letters for one of its layers are missing, and offline they can be: the lines
 * and points must not wait for their names.
 */
export function BoatLayers({ view }: { view: BoatView }) {
  const top = useTopLayerGeneration();
  const { boat, anchor, on, mark } = view;
  // Overboard, the route is in the way of the only line that matters (B20).
  const steering = on && !boat.mob;
  const route = steering ? boat.routeShape : EMPTY;
  const course = on ? boat.courseLine : EMPTY;
  const mob = on ? boat.mobShape : EMPTY;
  const routeLines = useMemo(() => of(route, (kind) => kind !== 'route-point'), [route]);
  const routePoints = useMemo(() => of(route, (kind) => kind === 'route-point'), [route]);
  const courseLines = useMemo(() => of(course, (kind) => kind !== 'course-mark'), [course]);
  const courseMarks = useMemo(() => of(course, (kind) => kind === 'course-mark'), [course]);
  const mobPoint = useMemo(() => of(mob, (kind) => kind === 'mob'), [mob]);
  // No native watch in this build, no circle.
  const lastFix =
    !on && anchor.status && !anchor.status.endedBySystem ? anchor.status.lastFix : null;
  const boats = useMemo(() => {
    const at: (LatLng & { courseDeg: number | null; live: boolean }) | null = mark
      ? { ...mark.at, courseDeg: mark.courseDeg, live: mark.live }
      : lastFix && { lat: lastFix.lat, lng: lastFix.lng, courseDeg: null, live: true };
    if (!at) return EMPTY;
    return {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: { live: at.live, bow: at.courseDeg !== null, course: at.courseDeg ?? 0 },
          geometry: { type: 'Point' as const, coordinates: [at.lng, at.lat] },
        },
      ],
    };
  }, [mark, lastFix]);
  const bow = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: boats.features.filter((feature) => feature.properties?.['bow']),
    }),
    [boats],
  );
  const { draft } = anchor;

  return (
    <>
      <GeoJSONSource id="atlas-boat-anchor" data={anchor.shape}>
        <TopLayer
          key={`atlas-boat-anchor-fill-${top}`}
          type="fill"
          id="atlas-boat-anchor-fill"
          filter={is('anchor-circle')}
          paint={{ 'fill-color': alarmed(WATCH), 'fill-opacity': 0.14 }}
        />
        <TopLayer
          key={`atlas-boat-anchor-edge-${top}`}
          type="line"
          id="atlas-boat-anchor-edge"
          filter={is('anchor-circle')}
          paint={{ 'line-color': EDGE, 'line-width': 6, 'line-opacity': 0.85 }}
        />
        <TopLayer
          key={`atlas-boat-anchor-circle-${top}`}
          type="line"
          id="atlas-boat-anchor-circle"
          filter={is('anchor-circle')}
          paint={{ 'line-color': alarmed(WATCH), 'line-width': 3 }}
        />
        <TopLayer
          key={`atlas-boat-anchor-line-${top}`}
          type="line"
          id="atlas-boat-anchor-line"
          filter={is('anchor-line')}
          paint={{ 'line-color': alarmed(WATCH), 'line-width': 2.5, 'line-dasharray': [2, 1.5] }}
        />
        <TopLayer
          key={`atlas-boat-anchor-drop-${top}`}
          type="circle"
          id="atlas-boat-anchor-drop"
          filter={is('anchor')}
          paint={{
            'circle-radius': 7,
            'circle-color': alarmed(WATCH),
            'circle-stroke-color': EDGE,
            'circle-stroke-width': 3,
          }}
        />
      </GeoJSONSource>

      <GeoJSONSource id="atlas-boat-route" data={routeLines}>
        <TopLayer
          key={`atlas-boat-route-done-${top}`}
          type="line"
          id="atlas-boat-route-done"
          filter={is('route-done')}
          layout={ROUND}
          paint={{ 'line-color': '#6b7280', 'line-width': 3, 'line-opacity': 0.7 }}
        />
        <TopLayer
          key={`atlas-boat-route-edge-${top}`}
          type="line"
          id="atlas-boat-route-edge"
          filter={['!=', ['get', 'kind'], 'route-done']}
          layout={ROUND}
          paint={{ 'line-color': EDGE, 'line-width': 9, 'line-opacity': 0.9 }}
        />
        <TopLayer
          key={`atlas-boat-route-ahead-${top}`}
          type="line"
          id="atlas-boat-route-ahead"
          filter={is('route')}
          layout={ROUND}
          paint={{ 'line-color': '#8b5cf6', 'line-width': 4 }}
        />
        <TopLayer
          key={`atlas-boat-route-active-${top}`}
          type="line"
          id="atlas-boat-route-active"
          filter={is('route-active')}
          layout={ROUND}
          paint={{ 'line-color': '#6d28d9', 'line-width': 6 }}
        />
      </GeoJSONSource>
      <GeoJSONSource id="atlas-boat-route-points" data={routePoints}>
        <TopLayer
          key={`atlas-boat-route-points-${top}`}
          type="circle"
          id="atlas-boat-route-points"
          paint={{
            'circle-radius': ['match', ['get', 'state'], 'next', 9, 6],
            'circle-color': ['match', ['get', 'state'], 'done', '#6b7280', '#6d28d9'],
            'circle-stroke-color': EDGE,
            'circle-stroke-width': 3,
          }}
        />
      </GeoJSONSource>

      <GeoJSONSource id="atlas-boat-course" data={courseLines}>
        <TopLayer
          key={`atlas-boat-course-edge-${top}`}
          type="line"
          id="atlas-boat-course-edge"
          layout={ROUND}
          paint={{ 'line-color': EDGE, 'line-width': 6, 'line-opacity': 0.85 }}
        />
        <TopLayer
          key={`atlas-boat-course-line-${top}`}
          type="line"
          id="atlas-boat-course-line"
          filter={is('course')}
          layout={ROUND}
          paint={{ 'line-color': '#111827', 'line-width': 3 }}
        />
        <TopLayer
          key={`atlas-boat-course-ahead-${top}`}
          type="line"
          id="atlas-boat-course-ahead"
          filter={is('course-ahead')}
          paint={{ 'line-color': '#111827', 'line-width': 2.5, 'line-dasharray': [2.5, 2] }}
        />
      </GeoJSONSource>
      <GeoJSONSource id="atlas-boat-course-marks" data={courseMarks}>
        <TopLayer
          key={`atlas-boat-course-marks-${top}`}
          type="circle"
          id="atlas-boat-course-marks"
          paint={{
            'circle-radius': 4.5,
            'circle-color': '#111827',
            'circle-stroke-color': EDGE,
            'circle-stroke-width': 2,
          }}
        />
      </GeoJSONSource>

      <GeoJSONSource id="atlas-boat-mob" data={mob}>
        <TopLayer
          key={`atlas-boat-mob-edge-${top}`}
          type="line"
          id="atlas-boat-mob-edge"
          filter={is('mob-line')}
          paint={{ 'line-color': EDGE, 'line-width': 9 }}
        />
        <TopLayer
          key={`atlas-boat-mob-line-${top}`}
          type="line"
          id="atlas-boat-mob-line"
          filter={is('mob-line')}
          paint={{ 'line-color': ALARM, 'line-width': 5 }}
        />
        <TopLayer
          key={`atlas-boat-mob-point-${top}`}
          type="circle"
          id="atlas-boat-mob-point"
          filter={is('mob')}
          paint={{
            'circle-radius': 13,
            'circle-color': ALARM,
            'circle-stroke-color': EDGE,
            'circle-stroke-width': 4,
          }}
        />
      </GeoJSONSource>

      <Names id="atlas-boat-route-names" data={routePoints} top={top} />
      <Names id="atlas-boat-course-names" data={courseMarks} top={top} />
      <Names id="atlas-boat-mob-name" data={mobPoint} top={top} />

      {/* The boat itself while the map is the user's. A dot always, and the hull over
          it once there is a course, from a source of its own (see above). */}
      <GeoJSONSource id="atlas-boat-self" data={boats}>
        <TopLayer
          key={`atlas-boat-self-${top}`}
          type="circle"
          id="atlas-boat-self"
          paint={{
            'circle-radius': 9,
            'circle-color': ['case', ['get', 'live'], BOAT_COLOR, '#6b7280'],
            'circle-stroke-color': EDGE,
            'circle-stroke-width': 4,
          }}
        />
      </GeoJSONSource>
      <GeoJSONSource id="atlas-boat-bow" data={bow}>
        <TopLayer
          key={`atlas-boat-bow-${top}`}
          type="symbol"
          id="atlas-boat-bow"
          layout={{
            'icon-image': BOAT_IMAGE_ID,
            'icon-rotate': ['get', 'course'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          }}
          paint={{ 'icon-opacity': ['case', ['get', 'live'], 1, 0.5] }}
        />
      </GeoJSONSource>

      {/* A handle to drag, with the same place set by a tap for wet fingers. */}
      {draft?.at ? (
        <ViewAnnotation
          id="boat-anchor-handle"
          lngLat={[draft.at.lng, draft.at.lat]}
          anchor="center"
          draggable
          onDragEnd={(event) => {
            const [lng, lat] = event.nativeEvent.lngLat;
            anchor.moveTo({ lat, lng });
          }}
        >
          <View style={styles.handle} collapsable={false}>
            <LucideIcon id="anchor" size={26} color="#ffffff" />
          </View>
        </ViewAnnotation>
      ) : null}
    </>
  );
}

/** Red once the watch raises any alarm. */
const alarmed = (color: string) =>
  ['match', ['get', 'alarm'], 'none', color, ALARM] as [
    'match',
    ['get', string],
    string,
    string,
    string,
  ];

function Names({ id, data, top }: { id: string; data: GeoJSON.FeatureCollection; top: number }) {
  return (
    <GeoJSONSource id={id} data={data}>
      <TopLayer key={`${id}-${top}`} type="symbol" id={id} layout={LABEL} paint={LABEL_PAINT} />
    </GeoJSONSource>
  );
}

const styles = StyleSheet.create({
  handle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: WATCH,
    borderWidth: 3,
    borderColor: '#ffffff',
  },
});

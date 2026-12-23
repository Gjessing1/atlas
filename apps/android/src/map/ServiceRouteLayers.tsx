import type { NearbyTransitRoute } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { GeoJSONSource, Layer, type CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import type { SideInsets } from '../ui/insets';

/**
 * The chosen service on the map: the walk to its platform, its route with arrows
 * the way it runs, and its stops to tap. The same drawing as the web's
 * `useServiceRouteLayers`, from the same shared features.
 */
export function ServiceRouteLayers({
  features,
  onSelectStop,
}: {
  features: NearbyTransitRoute['features'];
  onSelectStop: (index: number) => void;
}) {
  return (
    <GeoJSONSource
      id="atlas-service"
      data={features}
      hitbox={{ top: 14, right: 14, bottom: 14, left: 14 }}
      onPress={(event) => {
        const hit = event.nativeEvent.features.find(
          (feature) => typeof feature.properties?.['index'] === 'number',
        );
        if (!hit) return;
        event.stopPropagation();
        onSelectStop(hit.properties!['index'] as number);
      }}
    >
      <Layer
        type="line"
        id="atlas-service-walk"
        filter={['==', ['get', 'kind'], 'walk']}
        layout={{ 'line-join': 'round' }}
        paint={{ 'line-color': '#5f6773', 'line-width': 4, 'line-dasharray': [1, 1.6] }}
      />
      <Layer
        type="line"
        id="atlas-service-casing"
        filter={['==', ['get', 'kind'], 'ride']}
        layout={{ 'line-cap': 'round', 'line-join': 'round' }}
        paint={{ 'line-color': '#ffffff', 'line-width': 12, 'line-opacity': 0.9 }}
      />
      <Layer
        type="line"
        id="atlas-service-ride"
        filter={['==', ['get', 'kind'], 'ride']}
        layout={{ 'line-cap': 'round', 'line-join': 'round' }}
        paint={{ 'line-color': ['get', 'colour'], 'line-width': 8.5 }}
      />
      {/* Smaller than the line is wide, or they melt into its white casing. Upright text
          would turn half of them round to point backwards. */}
      <Layer
        type="symbol"
        id="atlas-service-arrows"
        filter={['==', ['get', 'kind'], 'ride']}
        layout={{
          'symbol-placement': 'line',
          'symbol-spacing': 45,
          'text-field': '›',
          'text-font': ['Noto Sans Bold'],
          'text-size': 17,
          'text-offset': [0, -0.12],
          'text-keep-upright': false,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        }}
        paint={{ 'text-color': '#ffffff' }}
      />
      <Layer
        type="circle"
        id="atlas-service-stops"
        filter={['==', ['get', 'kind'], 'stop']}
        paint={{
          'circle-radius': ['case', ['to-boolean', ['get', 'selected']], 9, 5.5],
          'circle-color': [
            'case',
            ['to-boolean', ['get', 'selected']],
            ['get', 'colour'],
            '#ffffff',
          ],
          'circle-stroke-width': 2.5,
          'circle-stroke-color': [
            'case',
            ['to-boolean', ['get', 'selected']],
            '#ffffff',
            ['get', 'colour'],
          ],
        }}
      />
      <Layer
        type="circle"
        id="atlas-service-board"
        filter={['==', ['get', 'kind'], 'board']}
        paint={{
          'circle-radius': 12,
          'circle-color': ['get', 'colour'],
          'circle-stroke-width': 3.5,
          'circle-stroke-color': '#ffffff',
        }}
      />
      <Layer
        type="symbol"
        id="atlas-service-platform"
        filter={['==', ['get', 'kind'], 'board']}
        layout={{
          'text-field': ['get', 'platform'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 13,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        }}
        paint={{ 'text-color': '#ffffff' }}
      />
      <Layer
        type="symbol"
        id="atlas-service-names"
        filter={['in', ['get', 'kind'], ['literal', ['stop', 'board']]]}
        layout={{
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 12,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          // The chosen stop and the platform win the space over the rest.
          'symbol-sort-key': [
            'case',
            ['to-boolean', ['get', 'selected']],
            0,
            ['==', ['get', 'kind'], 'board'],
            1,
            2,
          ],
        }}
        paint={{ 'text-color': '#172033', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 }}
      />
    </GeoJSONSource>
  );
}

const EDGE = 40;

/**
 * Frames the chosen service in the map its sheet leaves open, once per run, and
 * puts the map back where the place card had it afterwards. In between the map is
 * the user's: neither a refresh nor a drag of the sheet moves it.
 */
export function useServiceRouteCamera(
  cameraRef: RefObject<CameraRef | null>,
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>,
  route: NearbyTransitRoute | null,
  insets: { top: number; bottom: number; side: SideInsets; dockWidth?: number },
): { showStop: (at: LatLng) => void; onCover: (height: number) => void } {
  const { height } = useWindowDimensions();
  const cover = useRef(0);
  const padding = () => ({
    top: insets.top + EDGE,
    right: insets.side.right + EDGE,
    // A sheet pulled right up leaves no map: frame for its half height instead.
    bottom:
      EDGE +
      (insets.dockWidth === undefined
        ? Math.max(insets.bottom, Math.min(cover.current, height * 0.6))
        : insets.bottom),
    left: EDGE + (insets.dockWidth ?? insets.side.left),
  });
  const paddingRef = useRef(padding);
  paddingRef.current = padding;

  const active = route !== null;
  useEffect(() => {
    if (!active) return;
    const before = viewRef.current;
    const camera = cameraRef.current;
    return () => {
      if (!before) return;
      camera?.easeTo({
        center: [before.center.lng, before.center.lat],
        zoom: before.zoom,
        duration: 500,
      });
    };
  }, [active, cameraRef, viewRef]);

  const frameKey = route?.frameKey ?? null;
  const frame = useRef(route?.frame);
  frame.current = route?.frame;
  useEffect(() => {
    const box = frame.current;
    if (!frameKey || !box) return;
    cameraRef.current?.fitBounds([box.west, box.south, box.east, box.north], {
      padding: paddingRef.current(),
      duration: 700,
    });
  }, [frameKey, cameraRef]);

  const showStop = useCallback(
    (at: LatLng) => {
      // A box round the stop rather than its centre, so the padding applies.
      const lat = 0.0035;
      const lng = lat / Math.cos((at.lat * Math.PI) / 180);
      cameraRef.current?.fitBounds([at.lng - lng, at.lat - lat, at.lng + lng, at.lat + lat], {
        padding: paddingRef.current(),
        duration: 500,
      });
    },
    [cameraRef],
  );
  const onCover = useCallback((next: number) => {
    // Closing reports 0; the next route's first frame should not use that.
    if (next > 0) cover.current = next;
  }, []);
  return { showStop, onCover };
}

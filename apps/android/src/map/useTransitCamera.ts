import type { LatLng } from '@atlas/core';
import type { MapBox } from '@atlas/transit';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import type { SideInsets } from '../ui/insets';

const EDGE = 40;

/**
 * Frames a public transport view in the map its sheet leaves open, once per
 * `frameKey`, and puts the map back how it was when the view closes, unless another
 * place has been picked meanwhile and the map is on its way there. In between the map
 * is the user's: neither a refresh nor a drag of the sheet moves it.
 *
 * `covered`: another view stands over this one and has the camera.
 */
export function useTransitCamera(
  cameraRef: RefObject<CameraRef | null>,
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>,
  view: { frame: MapBox; frameKey: string | null } | null,
  placeKey: string | null,
  insets: { top: number; bottom: number; side: SideInsets; dockWidth?: number },
  covered = false,
): { show: (at: LatLng) => void; onCover: (height: number) => void } {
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

  const place = useRef(placeKey);
  place.current = placeKey;
  const framed = useRef<string | null>(null);
  const active = view !== null;
  useEffect(() => {
    if (!active) return;
    const before = viewRef.current;
    const camera = cameraRef.current;
    const about = place.current;
    return () => {
      framed.current = null;
      if (!before || place.current !== about) return;
      camera?.easeTo({
        center: [before.center.lng, before.center.lat],
        zoom: before.zoom,
        duration: 500,
      });
    };
  }, [active, cameraRef, viewRef]);

  const frameKey = view?.frameKey ?? null;
  const frame = useRef(view?.frame);
  frame.current = view?.frame;
  useEffect(() => {
    const box = frame.current;
    if (!box || !frameKey || covered || framed.current === frameKey) return;
    framed.current = frameKey;
    cameraRef.current?.fitBounds([box.west, box.south, box.east, box.north], {
      padding: paddingRef.current(),
      duration: 700,
    });
  }, [frameKey, covered, cameraRef]);

  const show = useCallback(
    (at: LatLng) => {
      // A box round the point rather than its centre, so the padding applies.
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
    // Closing reports 0; the next first frame should not use that.
    if (next > 0) cover.current = next;
  }, []);
  return { show, onCover };
}

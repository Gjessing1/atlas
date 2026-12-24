import type { BoatController } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { FOLLOW_CAMERA_EASE_MS } from '@atlas/navigation';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import type { BoatViewport } from './boatViewport';
import { anchorZoom, boatZoom, mobZoom, pinchedZoom, steadyZoom } from './boatZoom';

export interface BoatCamera {
  /** The map is the user's: a drag or pinch took it until Re-centre is pressed. */
  freed: boolean;
  recentre: () => void;
  /** Every drag, pinch and turn of the map is reported here. */
  onUserGesture: () => void;
  /** The camera keeps the boat at the drawn marker's place on the screen. */
  following: boolean;
}

export interface BoatCameraInput {
  cameraRef: RefObject<CameraRef | null>;
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>;
  boat: BoatController;
  viewport: BoatViewport;
  /** The anchor panel's circle, which has the map while that panel is open. */
  anchor: { at: LatLng | null; radiusM: number } | null;
}

/**
 * Keeps the boat in view (docs/BOAT.md B8): low on the screen with the course up,
 * so that most of the map is water ahead, and in the middle with north up.
 *
 * A pan frees the map for good, not for some seconds as in a car: looking ahead
 * along a chart takes longer than looking round a corner. One press returns it, at
 * the scale the user pinched to if they changed it.
 */
export function useBoatCamera(input: BoatCameraInput): BoatCamera {
  const { cameraRef, viewRef, boat, viewport, anchor } = input;
  const on = boat.phase === 'on';
  const [freed, setFreed] = useState(false);
  /** The user's own scale; null follows the speed. */
  const [scale, setScale] = useState<number | null>(null);
  const framedZoom = useRef<number | null>(null);
  const lastCenter = useRef<[number, number] | null>(null);
  const anchorOpen = anchor !== null;
  const mobMarked = boat.mob !== null;

  const onUserGesture = useCallback(() => {
    if (on || anchorOpen) setFreed(true);
  }, [on, anchorOpen]);
  const recentre = useCallback(() => {
    const shown = viewRef.current?.zoom;
    if (shown !== undefined) {
      const pinched = pinchedZoom(framedZoom.current, shown);
      if (pinched !== null) setScale(pinched);
    }
    setFreed(false);
  }, [viewRef]);

  // Each new job of the map starts framed: the trip, somebody overboard, the anchor.
  useEffect(() => {
    setFreed(false);
    setScale(null);
    framedZoom.current = null;
  }, [on, mobMarked, anchorOpen]);

  const { fix, mapBearing, orientation } = boat;
  const mobDistanceM = boat.mob?.distanceM ?? null;
  const centred = mobMarked || orientation === 'north-up';
  useEffect(() => {
    if (!on || freed || anchorOpen || !fix) return;
    const zoom =
      scale ??
      steadyZoom(
        framedZoom.current,
        mobMarked
          ? mobZoom(mobDistanceM, fix.lat, viewport.halfSpanDp)
          : boatZoom(
              fix.averageMps ?? fix.speedMps,
              fix.lat,
              centred ? viewport.halfSpanDp : viewport.aheadDp,
            ),
      );
    framedZoom.current = zoom;
    lastCenter.current = [fix.lng, fix.lat];
    cameraRef.current?.easeTo({
      center: [fix.lng, fix.lat],
      zoom,
      // A chart tilted away cannot be measured by eye.
      pitch: 0,
      padding: centred ? viewport.centredPadding : viewport.coursePadding,
      // No course yet: the map stays as the user left it (B4).
      ...(mapBearing === null ? {} : { bearing: mapBearing }),
      duration: FOLLOW_CAMERA_EASE_MS,
      easing: 'linear',
    });
  }, [
    cameraRef,
    on,
    freed,
    scale,
    anchorOpen,
    fix,
    mapBearing,
    centred,
    mobMarked,
    mobDistanceM,
    viewport,
  ]);

  // The anchor circle, whole, until the user takes the map. Moving the drop point
  // does not move the map: the next tap would land somewhere else than it was aimed.
  const dropRef = useRef(anchor?.at ?? null);
  dropRef.current = anchor?.at ?? null;
  const placed = dropRef.current !== null;
  const radiusM = anchor?.radiusM;
  useEffect(() => {
    const drop = dropRef.current;
    if (freed || !placed || !drop || radiusM === undefined) return;
    lastCenter.current = [drop.lng, drop.lat];
    cameraRef.current?.easeTo({
      center: [drop.lng, drop.lat],
      zoom: anchorZoom(radiusM, drop.lat, viewport.halfSpanDp),
      pitch: 0,
      padding: viewport.centredPadding,
      duration: 500,
    });
  }, [cameraRef, freed, placed, radiusM, viewport]);

  // Hand the map back as the rest of the app expects it: north up and unpadded.
  // Padding only resets on a move that carries a centre.
  const active = on || anchorOpen;
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) {
      const center = viewRef.current?.center;
      cameraRef.current?.easeTo({
        center: lastCenter.current ?? (center ? [center.lng, center.lat] : [0, 0]),
        bearing: 0,
        pitch: 0,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        duration: 600,
      });
      lastCenter.current = null;
      framedZoom.current = null;
    }
    wasActive.current = active;
  }, [active, cameraRef, viewRef]);

  return { freed, recentre, onUserGesture, following: on && !freed && !anchorOpen && fix !== null };
}

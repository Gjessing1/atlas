import { centredOn, locateTapZoom, type LatLng } from '@atlas/core';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { useCallback, type RefObject } from 'react';

/**
 * The my-position button. While navigating it re-engages the follow camera
 * after a manual pan. Idle, it follows `locateTapZoom`: the first tap reveals
 * the puck and centres it at the current zoom; a second tap, with the map
 * still centred on you, flies in close. Both are one-shot fly-tos, so the
 * camera never locks and fights a pan.
 */
export function useMyPosition({
  cameraRef,
  viewRef,
  showPuck,
  revealPuck,
  following,
  resumeFollow,
}: {
  cameraRef: RefObject<CameraRef | null>;
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>;
  showPuck: boolean;
  revealPuck: () => void;
  following: boolean;
  resumeFollow: () => void;
}): () => Promise<void> {
  return useCallback(async () => {
    if (following) {
      resumeFollow();
      return;
    }
    try {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (!fg.granted) return;
      revealPuck();
      const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const here = { lat: cur.coords.latitude, lng: cur.coords.longitude };
      const view = viewRef.current;
      const zoom = view
        ? locateTapZoom({ showing: showPuck, centred: centredOn(view, here), zoom: view.zoom })
        : undefined;
      cameraRef.current?.flyTo({
        center: [here.lng, here.lat],
        duration: 700,
        // Omitted (not `undefined`) unless it changes, so the native stop keeps the zoom.
        ...(zoom !== undefined && view && zoom !== view.zoom ? { zoom } : {}),
      });
    } catch {
      // Location unavailable — nothing to recentre on.
    }
  }, [cameraRef, viewRef, showPuck, revealPuck, following, resumeFollow]);
}

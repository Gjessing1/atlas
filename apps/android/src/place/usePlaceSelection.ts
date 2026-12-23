import { savedPlaceAt, type LatLng, type NearbyPlaceArticle } from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import type { LinkPin } from '../map/useBootCamera';
import { useSelectionCamera } from '../map/useSelectionCamera';
import type { ScreenInsets } from '../ui/insets';
import type { PrimarySurfaceController } from '../ui/primarySurface';
import type { ShareTarget } from '../ui/ShareSheet';
import { useDestination } from '../ui/useDestination';

export interface PlaceSelectionInput {
  cameraRef: RefObject<CameraRef | null>;
  mapRef: RefObject<MapRef | null>;
  insets: ScreenInsets;
  places: PlaceRecord[];
  primary: PrimarySurfaceController;
  /** The planner has a plan, whether or not it is on screen. */
  routeActive: boolean;
  closeMeasure: () => void;
}

/**
 * The one picked point: its card, the camera that keeps it in view, the links that name one,
 * and whether the planner has to step aside for it.
 */
export function usePlaceSelection(input: PlaceSelectionInput) {
  const { cameraRef, mapRef, insets, places, primary, routeActive, closeMeasure } = input;
  // Bring a picked point into the map its card leaves open. `minZoom` is a
  // floor, never a target: with it, a place picked from a search or a list is
  // guaranteed to be readable; without it the zoom is left exactly where the
  // user set it (see pickOnMap — a long-press used to snap the whole map to z14
  // under the user's finger).
  const selectedRef = useRef<LatLng | null>(null);
  const camera = useSelectionCamera(
    cameraRef,
    mapRef,
    selectedRef,
    insets.top,
    insets.bottom,
    insets.side,
  );
  const { focus } = camera;
  const flyTo = useCallback((p: LatLng, minZoom?: number) => focus(p, { minZoom }), [focus]);

  // Every picked point — map tap, long-press, search hit, favorite, link pin.
  const dest = useDestination(flyTo);
  const { destination, pickPoint, pickQuiet, pickOnMap, clear } = dest;
  selectedRef.current = destination;

  // Route planning owns the bottom of the screen and repurposes map taps to add
  // stops, so it can't share the screen with a destination card or search. A
  // place another app hands over still has to be seen: the plan steps aside,
  // unchanged, until that card or search is gone. Directions on the card adds
  // the place to the plan. Set even with no plan open yet, because the plan
  // saved on the device is restored after the link that launched the app.
  const [planAside, setPlanAside] = useState(false);
  const planning = routeActive && !planAside;
  const { surface, clear: clearSurface, open: openSurface, aimWeather } = primary;
  const linkShowing = surface !== null || destination !== null;
  useEffect(() => {
    if (!linkShowing) setPlanAside(false);
  }, [linkShowing]);
  // A pin carried by a launch/deep link opens its card. The map starts at the
  // view of a link that launched the app, and moves only if the card covers the
  // pin; a link arriving later flies to its pin at the zoom it names.
  // A `geo:` hand-off may name its point ("Fars hytte"); the card then opens
  // under that name rather than under the coordinates.
  const onLinkPin = useCallback(
    (pin: LatLng, { label, zoom, withPlan }: LinkPin) => {
      // The card is what the link asked for; a sheet left open would cover it.
      clearSurface();
      setPlanAside(!withPlan);
      if (label) pickQuiet({ lat: pin.lat, lng: pin.lng, name: label, canSave: true });
      else pickPoint(pin, false);
      focus(pin, zoom === undefined ? { launch: true } : { zoom });
    },
    [clearSurface, pickPoint, pickQuiet, focus],
  );
  // Another app handed over an address instead of a position (a contact's
  // street address, a calendar location): open search on it, as if typed.
  const onLinkQuery = useCallback(
    (query: string) => {
      // A card or the ruler would otherwise share the bottom of the screen with it.
      clear();
      closeMeasure();
      setPlanAside(true);
      openSurface({ kind: 'search', query });
    },
    [clear, closeMeasure, openSurface],
  );

  // The saved place the card's spot already *is*, if any — the identity it was
  // picked with when it has one, otherwise the shared proximity match. Deciding
  // from `canSave` alone offered "Save pin" a second time when the user tapped
  // the POI rather than the pin they had saved on it, and made a duplicate; web
  // has keyed off `savedPlaceAt` since the card shipped.
  const saved = useMemo(() => {
    if (!destination) return undefined;
    if (destination.placeId) {
      const byId = places.find((place) => place.id === destination.placeId);
      if (byId) return byId;
    }
    return savedPlaceAt(places, { lat: destination.lat, lng: destination.lng });
  }, [destination, places]);

  // With the weather sheet open, picking or dragging a pin re-aims the forecast.
  // Placing a pin somewhere is the user pointing at a place; leaving the sheet
  // describing the previous one is simply the wrong answer. Only while it is
  // open — this never opens the sheet by itself.
  const pickedLat = destination?.lat;
  const pickedLng = destination?.lng;
  useEffect(() => {
    if (pickedLat === undefined || pickedLng === undefined) return;
    aimWeather({ lat: pickedLat, lng: pickedLng });
  }, [pickedLat, pickedLng, aimWeather]);

  // A described place picked from the card's nearby list becomes the card's new
  // subject — the same treatment as a search hit, so the article, its photo and
  // the actions all follow it. Panned into view without changing the zoom, like
  // every other pick that comes from the map surface.
  const pickNearby = useCallback(
    (place: NearbyPlaceArticle) => {
      pickOnMap({
        lat: place.position.lat,
        lng: place.position.lng,
        name: place.title,
        canSave: true,
      });
    },
    [pickOnMap],
  );

  // Point whose share-format chooser is open (null = closed).
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);

  return {
    dest,
    destination,
    camera,
    flyTo,
    /** The planner is on screen. */
    planning,
    saved,
    onLinkPin,
    onLinkQuery,
    pickNearby,
    shareTarget,
    setShareTarget,
  };
}

export type PlaceSelection = ReturnType<typeof usePlaceSelection>;

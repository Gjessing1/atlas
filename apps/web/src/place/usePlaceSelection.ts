import {
  poiResultTarget,
  searchKindLabel,
  type LatLng,
  type NearbyPlaceArticle,
  type OverlayIdentifyGroup,
  type PlaceTarget,
  type PoiResult,
  type SearchResult,
} from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useSelectionCamera, type FocusOptions } from '../map/useSelectionCamera.js';
import { useWeatherTarget } from '../weather/useWeatherTarget.js';

/**
 * How near an overlay's answer must land, on screen, to belong to the card that
 * is already open. A finger/cursor-sized radius — the same idea as Android's
 * pin tap tolerance.
 */
const IDENTIFY_SAME_SPOT_PX = 40;

/**
 * The spot the app is about: the pin, the place card, and the forecast that follows a pin.
 * Every pick, from wherever, goes through here, and lands in the map the card leaves open.
 *
 * `initialPin`: the pin of the link that opened the page. `cameraHeld`: see `useSelectionCamera`.
 */
export function usePlaceSelection(
  map: maplibregl.Map | null,
  initialPin: LatLng | null,
  fallback: LatLng,
  cameraHeld?: { readonly current: boolean },
) {
  const [pin, setPin] = useState<LatLng | null>(initialPin);
  // The spot the place card is describing — a pin, saved place, POI or search
  // hit, all normalised to one PlaceTarget. Null = no card.
  const [target, setTarget] = useState<PlaceTarget | null>(
    initialPin ? { source: 'pin', position: initialPin } : null,
  );
  const focus = useSelectionCamera(map, target?.position ?? null, cameraHeld);
  // A link's own view stands, unless the card it opens would cover its pin.
  const linkPin = useRef(initialPin);
  useEffect(() => {
    if (map && linkPin.current) focus(linkPin.current, { mode: 'ifHidden' });
  }, [map, focus]);

  const mapRef = useRef(map);
  mapRef.current = map;
  const getCenter = useCallback((): LatLng | null => {
    const center = mapRef.current?.getCenter();
    return center ? { lat: center.lat, lng: center.lng } : null;
  }, []);
  const weatherAt = useWeatherTarget(pin, getCenter, fallback);
  const { followPin } = weatherAt;

  const closeCard = useCallback(() => setTarget(null), []);
  const clear = useCallback(() => {
    setPin(null);
    setTarget(null);
  }, []);
  /** Open the card on a spot that has a marker of its own, so no pin is dropped. */
  const open = useCallback(
    (next: PlaceTarget, options?: FocusOptions) => {
      setPin(null);
      setTarget(next);
      focus(next.position, options);
    },
    [focus],
  );

  // Dropping, dragging or removing the pin keeps the card — and an open weather
  // panel — in step with it.
  const movePin = useCallback(
    (next: LatLng | null) => {
      setPin(next);
      setTarget(next ? { source: 'pin', position: next } : null);
      followPin(next);
    },
    [followPin],
  );
  // Dropping a pin selects the spot; dragging one leaves the map alone, since
  // the user has just put it where they want it.
  const dropPin = useCallback(
    (at: LatLng) => {
      movePin(at);
      focus(at, { mode: 'tap' });
    },
    [movePin, focus],
  );
  const pickOnMap = useCallback(
    (picked: PlaceTarget) => {
      setTarget(picked);
      focus(picked.position, { mode: 'tap' });
    },
    [focus],
  );

  // A picked search result becomes a pin plus the same card a POI tap opens.
  const pickSearch = useCallback(
    (result: SearchResult) => {
      setPin(result.position);
      setTarget({
        source: 'search',
        position: result.position,
        name: result.name,
        address: result.address,
        category: result.address ? undefined : result.label || undefined,
        kind: searchKindLabel(result.kind),
        transitStopId: result.transitStopId,
      });
      followPin(result.position);
      focus(result.position, { minZoom: 13 });
    },
    [followPin, focus],
  );

  const pickPoi = useCallback(
    (result: PoiResult, from: 'map' | 'list' = 'map') => {
      const picked = poiResultTarget(result);
      setTarget(picked);
      // A row was picked from a snapshot the map may have been panned away from
      // since; a row still in the open part of a wide map leaves it where it is.
      focus(result.position, { mode: from === 'list' ? 'tap' : 'center' });
      if (picked.address) return;
      const params = new URLSearchParams({
        lat: String(result.position.lat),
        lon: String(result.position.lng),
      });
      void fetch(`/api/search/reverse?${params}`)
        .then(async (response) =>
          response.ok ? ((await response.json()) as { result: SearchResult | null }).result : null,
        )
        .then((reverse) => {
          if (!reverse?.address) return;
          const address = reverse.address;
          setTarget((current) =>
            !current || current.osmUrl !== picked.osmUrl ? current : { ...current, address },
          );
        })
        .catch(() => undefined);
    },
    [focus],
  );
  const pickPoiFromList = useCallback((result: PoiResult) => pickPoi(result, 'list'), [pickPoi]);

  // A described place picked from the card's nearby list becomes the card's
  // new subject: same treatment as a search hit (pin, card, camera), so the
  // article, its photo and the actions all follow. The card then looks the
  // place up by name, which for a title that came *from* Wikipedia matches.
  const pickNearby = useCallback(
    (place: NearbyPlaceArticle) => {
      setPin(place.position);
      setTarget({ source: 'search', position: place.position, name: place.title });
      followPin(place.position);
      focus(place.position, { minZoom: 15 });
    },
    [followPin, focus],
  );

  const showSaved = useCallback(
    (place: PlaceRecord) => {
      focus({ lat: place.lat, lng: place.lng }, { minZoom: 14 });
      setTarget({
        source: 'place',
        position: { lat: place.lat, lng: place.lng },
        name: place.name,
        address: place.address || undefined,
        category: place.category || place.notes.split('\n')[0] || undefined,
        placeId: place.id,
      });
    },
    [focus],
  );

  // What the overlays say is under a click goes onto the card that click
  // opened — or opens one for the bare point, since a lake with a surveyed
  // depth is worth a card of its own. Same rule as Android's `showIdentify`,
  // and the reason the answers no longer get a popup of their own.
  //
  // The answers only join a card that is about *that* point, measured on
  // screen so the test means the same thing at every zoom. A POI's own
  // coordinate sits a few pixels from the click that opened it and belongs
  // together; the next lake along does not, and merging there would relabel a
  // card with another place's depth.
  const showIdentify = useCallback(
    (at: LatLng, groups: OverlayIdentifyGroup[]) => {
      const current = mapRef.current;
      if (target && current) {
        const a = current.project(target.position);
        const b = current.project(at);
        if (Math.hypot(a.x - b.x, a.y - b.y) <= IDENTIFY_SAME_SPOT_PX) {
          setTarget({ ...target, identify: groups });
          return;
        }
      }
      setPin(at);
      followPin(at);
      setTarget({ source: 'pin', position: at, identify: groups });
      focus(at, { mode: 'tap' });
    },
    [target, followPin, focus],
  );

  return {
    pin,
    target,
    /** Where the map is looking; null before it is up. */
    getCenter,
    weatherAt,
    clear,
    closeCard,
    open,
    movePin,
    dropPin,
    pickOnMap,
    pickSearch,
    pickPoi,
    pickPoiFromList,
    pickNearby,
    showSaved,
    showIdentify,
  };
}

export type PlaceSelection = ReturnType<typeof usePlaceSelection>;

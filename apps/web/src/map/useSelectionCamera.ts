import {
  openMapOffset,
  pinNeedsRoom,
  pinWasMoved,
  type LatLng,
  type MapInsets,
  type MapOffset,
  type MapSize,
} from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';

const PICK_MS = 700;
const ADJUST_MS = 300;
/** A card or bar this wide covers the edge it sits on; a narrower one covers its side. */
const SPANS_WIDTH = 0.6;
/** Half a teardrop's width and a little air, kept between a pin and a floating card. */
const PIN_ROOM = 24;

export interface FocusOptions {
  /** Zoom in to at least this; left out, the zoom stays exactly where it is. */
  minZoom?: number;
  /**
   * `center`: a pick from a list or a search. `tap`: the user pointed at the map
   * itself, so beside a floating card it only moves when that card hides the
   * pin; above a phone's bottom card it is centred like any other pick.
   * `ifHidden`: only ever out from under the card.
   */
  mode?: 'center' | 'tap' | 'ifHidden';
}

interface Focused {
  at: LatLng;
  offset: MapOffset;
  zoom: number;
  /** When the move that puts the pin at `offset` is over. */
  until: number;
}

interface Cover {
  size: MapSize;
  insets: MapInsets;
  /** The card spans the bottom edge, as on a phone, instead of floating at the side. */
  bottomCard: boolean;
  /** Whether a pin at this offset is hidden or crowded. */
  hides: (at: MapOffset) => boolean;
}

/** What covers the map while the place card is open, as the elements really are. */
function measureCover(map: maplibregl.Map): Cover {
  const view = map.getContainer().getBoundingClientRect();
  const size = { width: view.width, height: view.height };
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const card = document.querySelector('.place-card')?.getBoundingClientRect();
  const bar = document.querySelector('.topbar')?.getBoundingClientRect();
  if (bar && bar.width >= view.width * SPANS_WIDTH) insets.top = bar.bottom - view.top;
  const bottomCard = card !== undefined && card.width >= view.width * SPANS_WIDTH;
  if (card && bottomCard) insets.bottom = view.bottom - card.top;
  else if (card) insets.left = card.right - view.left;
  const hides = (at: MapOffset) => {
    if (!card || bottomCard) return pinNeedsRoom(at, size, insets);
    // A floating card leaves map above it, where a pin is perfectly visible.
    const x = view.left + size.width / 2 + at.x;
    const y = view.top + size.height / 2 + at.y;
    const under =
      x > card.left - PIN_ROOM &&
      x < card.right + PIN_ROOM &&
      y > card.top - 8 &&
      y < card.bottom + 48;
    return under || pinNeedsRoom(at, size, { ...insets, left: 0 });
  };
  return { size, insets, bottomCard, hides };
}

/**
 * Keeps the selected place in the part of the map the place card leaves open.
 *
 * A pick moves the camera once, after the card is on the page and can be
 * measured. After that only the card (or the window) changing size may move it
 * again, and only when the pin would be hidden. Any move of the map that did
 * not come from here — a drag, a zoom, "my position" — ends that: the map is
 * the user's again until the next pick.
 */
export function useSelectionCamera(
  map: maplibregl.Map | null,
  selected: LatLng | null,
  /** While `.current` is true something else owns the camera: a card opens without moving it. */
  held?: { readonly current: boolean },
): (at: LatLng, options?: FocusOptions) => void {
  const [request, setRequest] = useState<{ at: LatLng; options: FocusOptions } | null>(null);
  const focused = useRef<Focused | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const cardOpen = selected !== null;

  // Runs after the commit that opened the card, so the card is measurable.
  useEffect(() => {
    if (!map || !request || held?.current) return;
    const { at, options } = request;
    const { mode = 'center', minZoom } = options;
    // During guidance a tap opens no card, and the follow camera owns the map.
    if (mode !== 'center' && !document.querySelector('.place-card')) return;
    const { size, insets, bottomCard, hides } = measureCover(map);
    const previous = focused.current;
    // Mid-flight the map reports a zoom it is only passing through.
    const current = previous && Date.now() < previous.until ? previous.zoom : map.getZoom();
    const zoom = Math.max(current, minZoom ?? current);
    if (mode === 'ifHidden' || (mode === 'tap' && !bottomCard)) {
      const point = map.project(at);
      const offset = { x: point.x - size.width / 2, y: point.y - size.height / 2 };
      if (!hides(offset)) {
        focused.current = { at, offset, zoom, until: 0 };
        return;
      }
    }
    const offset = openMapOffset(size, insets) ?? { x: 0, y: 0 };
    map.flyTo({ center: at, zoom, offset: [offset.x, offset.y], duration: PICK_MS });
    focused.current = { at, offset, zoom, until: Date.now() + PICK_MS };
  }, [map, request, held]);

  useEffect(() => {
    if (!map || !cardOpen) return;
    const card = document.querySelector('.place-card');
    if (!card) return;
    const adjust = () => {
      if (held?.current) return;
      const focus = focused.current;
      const now = selectedRef.current;
      if (!focus || !now || now.lat !== focus.at.lat || now.lng !== focus.at.lng) return;
      const { size, insets, hides } = measureCover(map);
      if (Date.now() >= focus.until) {
        const point = map.project(focus.at);
        const at = { x: point.x - size.width / 2, y: point.y - size.height / 2 };
        if (pinWasMoved(focus.offset, at)) {
          focused.current = null;
          return;
        }
      }
      if (!hides(focus.offset)) return;
      const offset = openMapOffset(size, insets);
      if (!offset) return;
      map.easeTo({
        center: focus.at,
        zoom: focus.zoom,
        offset: [offset.x, offset.y],
        duration: ADJUST_MS,
      });
      focused.current = { ...focus, offset, until: Date.now() + ADJUST_MS };
    };
    const release = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) focused.current = null;
    };
    const observer = new ResizeObserver(adjust);
    observer.observe(card);
    map.on('resize', adjust);
    map.on('movestart', release);
    return () => {
      observer.disconnect();
      map.off('resize', adjust);
      map.off('movestart', release);
    };
  }, [map, cardOpen, held]);

  return useCallback((at, options = {}) => setRequest({ at, options }), []);
}

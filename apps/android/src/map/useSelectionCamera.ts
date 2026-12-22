import {
  centerWithPointAt,
  offsetOfPoint,
  openMapOffset,
  pinNeedsRoom,
  pinWasMoved,
  type LatLng,
  type MapInsets,
  type MapOffset,
} from '@atlas/core';
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import type { SideInsets } from '../ui/insets';

const PICK_MS = 900;
const ADJUST_MS = 300;

export interface FocusOptions {
  /** Zoom in to at least this; left out, the zoom stays exactly where it is. */
  minZoom?: number;
  /** Go to this zoom, out as well as in: a link that names one. */
  zoom?: number;
  /**
   * The pin the app was launched on. The link's own view stands unless the card
   * covers the pin, and the map must have drawn once before it can be asked.
   */
  launch?: boolean;
}

interface Focused {
  at: LatLng;
  offset: MapOffset;
  zoom: number;
  /** When the move that puts the pin at `offset` is over. */
  until: number;
}

export interface SelectionCamera {
  focus: (at: LatLng, options?: FocusOptions) => void;
  /** The place card covers this much of the bottom, or 0 when closed. */
  onCoverChange: (height: number) => void;
  /** The user took hold of the map: leave it to them until the next pick. */
  release: () => void;
  /** The map has reported its first view. */
  onMapReady: () => void;
  /** Width of the place card in landscape, where it docks to the left. */
  dockWidth: number | undefined;
}

/**
 * Keeps the selected place in the part of the map the place card leaves open.
 *
 * A pick moves the camera once, to clear the height the card reports as it
 * opens. After that only the card or the screen changing size may move it
 * again, and only when the pin would be hidden. A map moved by anything else —
 * a drag, "my position", a framed track — is the user's until the next pick.
 */
export function useSelectionCamera(
  cameraRef: RefObject<CameraRef | null>,
  mapRef: RefObject<MapRef | null>,
  /** What the place card shows now; a pin dragged elsewhere is not followed. */
  selectedRef: RefObject<LatLng | null>,
  topInset: number,
  bottomInset: number,
  side: SideInsets,
): SelectionCamera {
  const { width, height } = useWindowDimensions();
  const dockWidth =
    width > height ? side.left + Math.min(420, Math.round(width * 0.45)) : undefined;
  const [request, setRequest] = useState<{ at: LatLng; options: FocusOptions } | null>(null);
  const [ready, setReady] = useState(false);
  const cover = useRef(0);
  const focused = useRef<Focused | null>(null);
  // Reading the camera is a round trip; only the newest move may act on its answer.
  const move = useRef(0);

  const screen = { size: { width, height }, topInset, bottomInset, side, dockWidth };
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const measure = () => {
    const { size, dockWidth: dock, ...edge } = screenRef.current;
    const docked = cover.current > 0 && dock !== undefined;
    const insets: MapInsets = {
      top: edge.topInset,
      right: edge.side.right,
      bottom: docked ? edge.bottomInset : Math.max(edge.bottomInset, cover.current),
      left: docked ? dock : edge.side.left,
    };
    return { size, insets };
  };

  // Runs after the commit that opened the card, whose own effect has by then
  // reported its height.
  useEffect(() => {
    if (!request || (request.options.launch && !ready)) return;
    const { at, options } = request;
    const id = ++move.current;
    const previous = focused.current;
    focused.current = null;
    void (async () => {
      const view = await mapRef.current?.getViewState().catch(() => undefined);
      if (!view || id !== move.current) return;
      const { size, insets } = measure();
      // Mid-flight the map reports a zoom it is only passing through.
      const current = previous && Date.now() < previous.until ? previous.zoom : view.zoom;
      const zoom = options.zoom ?? Math.max(current, options.minZoom ?? current);
      if (options.launch) {
        const center = { lng: view.center[0], lat: view.center[1] };
        const offset = offsetOfPoint(at, { ...view, center }, size);
        if (offset && !pinNeedsRoom(offset, size, insets)) {
          focused.current = { at, offset, zoom, until: 0 };
          return;
        }
      }
      const offset = openMapOffset(size, insets) ?? { x: 0, y: 0 };
      const center = centerWithPointAt(at, offset, { ...view, zoom }, size);
      cameraRef.current?.flyTo({
        center: [center.lng, center.lat],
        zoom,
        // The offset is only true for the heading and tilt it was worked out with.
        bearing: view.bearing,
        pitch: view.pitch,
        duration: PICK_MS,
      });
      focused.current = { at, offset, zoom, until: Date.now() + PICK_MS };
    })();
  }, [request, ready, cameraRef, mapRef]);

  const adjust = useCallback(() => {
    const focus = focused.current;
    const now = selectedRef.current;
    if (!focus || !now || now.lat !== focus.at.lat || now.lng !== focus.at.lng) return;
    const open = measure();
    if (!pinNeedsRoom(focus.offset, open.size, open.insets)) return;
    const id = ++move.current;
    void (async () => {
      const view = await mapRef.current?.getViewState().catch(() => undefined);
      if (!view || id !== move.current) return;
      const { size, insets } = measure();
      if (Date.now() >= focus.until) {
        const center = { lng: view.center[0], lat: view.center[1] };
        if (pinWasMoved(focus.offset, offsetOfPoint(focus.at, { ...view, center }, size))) {
          focused.current = null;
          return;
        }
      }
      const offset = openMapOffset(size, insets);
      if (!offset) return;
      const { zoom } = focus;
      const center = centerWithPointAt(focus.at, offset, { ...view, zoom }, size);
      cameraRef.current?.easeTo({
        center: [center.lng, center.lat],
        zoom,
        bearing: view.bearing,
        pitch: view.pitch,
        duration: ADJUST_MS,
      });
      focused.current = { ...focus, offset, until: Date.now() + ADJUST_MS };
    })();
  }, [cameraRef, mapRef, selectedRef]);

  // Turning the screen moves the card to another edge.
  useEffect(adjust, [adjust, width, height]);

  const focus = useCallback(
    (at: LatLng, options: FocusOptions = {}) => setRequest({ at, options }),
    [],
  );
  const onCoverChange = useCallback(
    (next: number) => {
      cover.current = next;
      if (next > 0) adjust();
    },
    [adjust],
  );
  const release = useCallback(() => {
    move.current += 1;
    focused.current = null;
    setRequest(null);
  }, []);
  const onMapReady = useCallback(() => setReady(true), []);

  return { focus, onCoverChange, release, onMapReady, dockWidth };
}

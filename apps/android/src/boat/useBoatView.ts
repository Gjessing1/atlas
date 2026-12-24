import type { BoatController } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BackHandler, useWindowDimensions } from 'react-native';

import type { ScreenInsets } from '../ui/insets';
import { boatBack } from './boatBack';
import { boatViewport, type BoatViewport } from './boatViewport';
import { useAnchorWatch, type AnchorWatchView } from './useAnchorWatch';
import { useBoatCamera, type BoatCamera } from './useBoatCamera';

export type BoatAsk = 'end' | 'mob' | 'trip' | 'anchor-stop' | 'steer' | 'depth' | null;

/** The boat on the map when the camera does not hold it at one place on the screen. */
export interface BoatMark {
  at: LatLng;
  courseDeg: number | null;
  live: boolean;
}

export interface BoatView {
  boat: BoatController;
  anchor: AnchorWatchView;
  /** The boat screen is up. */
  on: boolean;
  /** The anchor panel is up, over the boat screen or over the idle map. */
  anchorOpen: boolean;
  /** Either of them has the bottom of the screen. */
  owns: boolean;
  viewport: BoatViewport;
  camera: BoatCamera;
  mark: BoatMark | null;
  ask: BoatAsk;
  setAsk: (ask: BoatAsk) => void;
  setDockHeight: (height: number) => void;
  /** Take a map tap for the anchor's place. True when it was taken. */
  takeTap: (at: LatLng) => boolean;
}

export interface BoatViewInput {
  boat: BoatController;
  cameraRef: RefObject<CameraRef | null>;
  viewRef: RefObject<{ center: LatLng; zoom: number } | null>;
  insets: ScreenInsets;
  /** Planning or guidance has the map, so the anchor panel must wait. */
  busy: boolean;
  /** A tapped spot's card is open on the boat screen. */
  cardOpen: boolean;
  closeCard: () => void;
}

/** The boat screen's own state on Android: layout, camera, the anchor panel, Back. */
export function useBoatView(input: BoatViewInput): BoatView {
  const { boat, cameraRef, viewRef, insets, busy, cardOpen, closeCard } = input;
  const on = boat.phase === 'on';
  const mob = boat.mob !== null;
  const live = boat.status.state === 'live';
  const anchor = useAnchorWatch(on && live ? boat.fix : null);
  const [ask, setAsk] = useState<BoatAsk>(null);
  const [dockHeight, setDockHeight] = useState(0);

  // Somebody overboard comes before the anchor.
  const { hide: hideAnchor } = anchor;
  const anchorOpen = anchor.open && !mob && (on || !busy);
  useEffect(() => {
    if (mob) hideAnchor();
  }, [mob, hideAnchor]);
  // A question belongs to the panel it was asked on.
  useEffect(() => setAsk(null), [on, mob, anchorOpen]);

  const { width, height } = useWindowDimensions();
  const { side, top, bottom } = insets;
  const viewport = useMemo(
    () => boatViewport(width, height, side, top, bottom, dockHeight),
    [width, height, side, top, bottom, dockHeight],
  );
  const circle = anchor.draft
    ? { at: anchor.draft.at, radiusM: anchor.draft.radiusM }
    : anchor.status
      ? { at: anchor.status.anchor, radiusM: anchor.status.radiusM }
      : null;
  const camera = useBoatCamera({
    cameraRef,
    viewRef,
    boat,
    viewport,
    anchor: anchorOpen ? circle : null,
  });

  const { fix } = boat;
  const mark = useMemo<BoatMark | null>(
    () =>
      on && fix && !camera.following
        ? { at: { lat: fix.lat, lng: fix.lng }, courseDeg: fix.courseDeg, live }
        : null,
    [on, fix, camera.following, live],
  );

  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const back = boatBack({ mob, asking: ask !== null, anchor: anchorOpen, card: cardOpen, on });
  const backRef = useRef({ back, closeCard });
  backRef.current = { back, closeCard };
  const owns = on || anchorOpen;
  useEffect(() => {
    if (!owns) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const now = backRef.current;
      switch (now.back) {
        case 'cancel-ask':
          setAsk(null);
          return true;
        case 'close-card':
          now.closeCard();
          return true;
        case 'close-anchor': {
          // Out of the settings first when a watch stands behind them.
          const { draft, status, cancel, hide } = anchorRef.current;
          if (draft && status) cancel();
          else hide();
          return true;
        }
        case 'ask-end':
          setAsk('end');
          return true;
        case 'stay':
          return true;
        case null:
          return false;
      }
    });
    return () => sub.remove();
  }, [owns]);

  const takeTap = useCallback(
    (at: LatLng) => {
      if (!anchorOpen) return false;
      const { draft, moveTo } = anchorRef.current;
      if (draft) moveTo(at);
      return true;
    },
    [anchorOpen],
  );

  return {
    boat,
    anchor,
    on,
    anchorOpen,
    owns,
    viewport,
    camera,
    mark,
    ask,
    setAsk,
    setDockHeight,
    takeTap,
  };
}

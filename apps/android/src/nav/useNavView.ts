import {
  useGuidanceStart,
  useNavSession,
  type FetchNearbyFn,
  type MapProfileController,
  type NavController,
} from '@atlas/app-hooks';
import type { BoatRoute } from '@atlas/navigation';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import { pipWindowSize } from '../../modules/pip';
import type { RoutePlanner } from '../routing/useRoute';
import type { ScreenInsets } from '../ui/insets';
import type { UserData } from '../useUserData';
import { useNavPuck } from './NavChrome';
import { navViewport } from './navViewport';
import { pipCardMetrics } from './pipGuidance';
import { useNavCamera } from './useNavCamera';
import { useNavigationPip } from './useNavigationPip';
import { useTunnelDim } from './useTunnelDim';

/** A picture-in-picture window has no system bars to clear. */
const NO_SIDE_INSETS = { left: 0, right: 0 };

export interface NavViewInput {
  nav: NavController;
  route: RoutePlanner;
  data: UserData;
  profiles: MapProfileController;
  cameraRef: RefObject<CameraRef | null>;
  insets: ScreenInsets;
  fetchNearby: FetchNearbyFn;
  /** Where Start and "follow my position" lead with the planner in Boat. */
  startBoat: (route: BoatRoute | null) => void;
}

/**
 * Turn-by-turn navigation on screen: the room it has, its follow camera and position marker,
 * the mini window, the trip's preferences and leftovers, and the ways to start one.
 */
export function useNavView(input: NavViewInput) {
  const { nav, route, data, profiles, cameraRef, insets, fetchNearby, startBoat } = input;
  const { top, bottom, side } = insets;
  // While a trip is active the nav banner owns the top of the screen.
  const active = nav.phase !== 'idle';
  const guiding = nav.phase === 'navigating' || nav.phase === 'rerouting';
  // `following` also turns the map course-up.
  const following = nav.phase === 'exploring' || guiding;

  const win = useWindowDimensions();
  // Leaving Atlas mid-trip shrinks it into a floating mini window instead of
  // hiding guidance. That window is its own tiny screen: no system bars, no
  // guidance rail, and only the compact card at the bottom to keep clear of.
  const pip = useNavigationPip(nav, data);
  const inPip = pip.inPictureInPicture;
  // Android's configuration stays in dp when React Native briefly reports the
  // physical PiP task bounds. Both camera and card must use the same real size.
  const { width, height } = inPip ? pipWindowSize(win) : win;
  const viewport = useMemo(
    () =>
      inPip
        ? navViewport(
            width,
            height,
            NO_SIDE_INSETS,
            0,
            // Keep the puck clear of the guidance strip, whose height is the
            // window's own (NavPipCard scales with the size the user gave it).
            pipCardMetrics(width, height).height,
            true,
          )
        : navViewport(width, height, side, top, bottom),
    [width, height, side, top, bottom, inPip],
  );

  const session = useNavSession({
    settings: data,
    nav,
    profileId: profiles.profile.id,
    setProfile: profiles.setProfile,
    fetchNearby,
  });
  const { followMode } = session.prefs;
  // The banner's measured height, which the camera and the credits keep clear of.
  const [bannerHeight, setBannerHeight] = useState(0);
  // The follow camera uses the same responsive viewport as the visible puck:
  // centred in portrait, or in the unobstructed right pane in landscape.
  const camera = useNavCamera(cameraRef, nav, followMode, viewport, inPip ? 0 : bannerHeight);
  // Shrinking into the mini window re-engages the follow camera. A map left
  // panned aside or in route overview would otherwise fold into a floating
  // window that never moves — the one thing that window exists to show — and
  // at that size there is no re-centre control to get it back.
  const { resumeFollow } = camera;
  useEffect(() => {
    if (inPip) resumeFollow();
  }, [inPip, resumeFollow]);
  const puck = useNavPuck(nav, camera, followMode, viewport);
  const tunnelDim = useTunnelDim(nav.state?.fix, nav.state?.tunnel != null);
  const start = useGuidanceStart(nav, route, undefined, startBoat);

  // The map credits stand under the banner. Route-choice preview has none: the choice card
  // owns the bottom of the screen and map taps switch between the drawn choices.
  const attributionPosition =
    active && nav.phase !== 'preview'
      ? viewport.landscape
        ? { top: top + 8, left: viewport.mapLeft + 8 }
        : { top: top + bannerHeight + 20, left: side.left + 8 }
      : { top: top + 8, left: side.left + 8 };

  return {
    nav,
    active,
    guiding,
    following,
    pip,
    inPip,
    window: { width, height, fontScale: win.fontScale },
    viewport,
    camera,
    puck,
    tunnelDim,
    setBannerHeight,
    attributionPosition,
    ...session,
    ...start,
  };
}

export type NavView = ReturnType<typeof useNavView>;

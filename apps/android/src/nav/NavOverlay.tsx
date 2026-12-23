import { Animated, StyleSheet } from 'react-native';

import type { ScreenInsets } from '../ui/insets';
import { NavBanner } from './NavBanner';
import { NavChrome } from './NavChrome';
import type { NavView } from './useNavView';

/** Guidance over the map: the tunnel dim, the banner, and the marker with its controls. */
export function NavOverlay({
  view,
  insets,
  onMark,
}: {
  view: NavView;
  insets: ScreenInsets;
  /** Mark this moment in the diagnostics log; absent while that is off. */
  onMark: (() => void) | undefined;
}) {
  const { nav, viewport, camera, prefs, addStop } = view;
  return (
    <>
      {/* Sustained dead reckoning ≈ inside a tunnel: dim the map (the UI on
          top stays bright) until live GPS returns. */}
      {nav.state !== null ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.tunnelDim, { opacity: view.tunnelDim }]}
        />
      ) : null}
      <NavBanner
        nav={nav}
        topInset={insets.top}
        bottomInset={insets.bottom}
        viewport={viewport}
        navCam={camera}
        followMode={prefs.followMode}
        onToggleFollowMode={prefs.toggleFollowMode}
        widgets={prefs.widgets}
        onAddStop={() => addStop.setOpen(!addStop.open)}
        onMark={onMark}
        onHeight={view.setBannerHeight}
      />
      {/* Position chevron, orientation/overview buttons, road chip, re-centre. */}
      <NavChrome
        nav={nav}
        navCam={camera}
        puck={view.puck}
        bottomInset={insets.bottom}
        viewport={viewport}
      />
    </>
  );
}

const styles = StyleSheet.create({
  tunnelDim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(4, 8, 16, 0.4)',
  },
});

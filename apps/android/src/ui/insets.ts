import { useMemo } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Horizontal safe-area insets, in dp. Both are 0 in portrait. */
export interface SideInsets {
  left: number;
  right: number;
}

/**
 * The left/right safe-area insets, for chrome anchored to a vertical screen
 * edge.
 *
 * In landscape Android moves the system navigation bar to one side of the
 * screen (and a display cut-out can take the other), so anything positioned
 * against that edge lands underneath it — both hidden and untappable. Portrait
 * reports 0 on both sides, which is why only the bottom inset was ever needed
 * before.
 *
 * Unlike the top/bottom insets — which App passes down with a fallback height,
 * because a missing inset there would hide controls — these are read straight
 * from the provider wherever they are needed: there is no safe guess for which
 * side a bar is on, and 0 is exactly the old behaviour.
 */
export function useSideInsets(): SideInsets {
  const insets = useSafeAreaInsets();
  const { left, right } = insets;
  // Stable identity: these end up in effect/memo dependency lists.
  return useMemo(() => ({ left, right }), [left, right]);
}

/** What the system covers on each edge of the screen. */
export interface ScreenInsets {
  top: number;
  bottom: number;
  side: SideInsets;
}

/**
 * Fallback system-bar sizes (dp) used only when the measured safe-area inset is
 * 0 — a defence against Android edge-to-edge occasionally not delivering the
 * window insets to JS, which would otherwise leave our controls hidden under the
 * system navigation bar. A real gesture/3-button bar always reports a non-zero
 * inset, so these never over-pad a correctly-measured layout.
 */
const NAV_BAR_FALLBACK = 48;
const STATUS_BAR_FALLBACK = 28;

/** All four edges, for the app shell and the cameras that frame things clear of them. */
export function useScreenInsets(): ScreenInsets {
  const insets = useSafeAreaInsets();
  const bottom = insets.bottom || NAV_BAR_FALLBACK;
  const top = insets.top || STATUS_BAR_FALLBACK;
  // Landscape moves the system navigation bar to a side of the screen, so
  // edge-anchored chrome has to clear it there too.
  const side = useSideInsets();
  return useMemo(() => ({ top, bottom, side }), [top, bottom, side]);
}

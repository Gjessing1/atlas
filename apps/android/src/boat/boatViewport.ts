import type { SideInsets } from '../ui/insets';

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Where the boat panel stands and what it leaves of the map. */
export interface BoatViewport {
  landscape: boolean;
  /** The panel: along the bottom in portrait, down the leading side in landscape. */
  dock: { left: number; width: number; top: number | undefined; bottom: number; maxHeight: number };
  /** Edges of the uncovered map, in window dp. */
  map: { top: number; right: number; bottom: number; left: number };
  /** Camera padding, and the screen point it puts the boat at: low, for the water ahead. */
  coursePadding: Padding;
  courseAnchor: { x: number; y: number };
  /** The same with the target in the middle: north up, somebody overboard, the anchor circle. */
  centredPadding: Padding;
  centredAnchor: { x: number; y: number };
  /** Water shown ahead of a boat at `courseAnchor`, in dp. */
  aheadDp: number;
  /** From the middle of the map to its nearest edge, in dp. */
  halfSpanDp: number;
}

const GAP = 12;
/** How far down the open map the boat stands with the course up. */
const COURSE_FRACTION = 0.74;

/**
 * Lay the boat screen out around the map that stays visible. `dockHeight` is the
 * panel's measured height, the system bar under it included; it matters only in
 * portrait, where the panel takes the map's bottom edge.
 */
export function boatViewport(
  width: number,
  height: number,
  side: SideInsets,
  topInset: number,
  bottomInset: number,
  dockHeight: number,
): BoatViewport {
  const landscape = width > height;
  const dockWidth = landscape ? Math.min(380, Math.max(320, Math.round(width * 0.42))) : width;
  const dock = landscape
    ? {
        left: side.left + GAP,
        width: dockWidth,
        top: topInset + 8,
        bottom: bottomInset + 8,
        maxHeight: Math.max(0, height - topInset - bottomInset - 16),
      }
    : {
        left: 0,
        width: dockWidth,
        top: undefined,
        bottom: 0,
        // A strip of map always stays, however large the user's text is.
        maxHeight: Math.round((height - topInset) * 0.66),
      };
  const covered = landscape ? bottomInset : Math.max(bottomInset, dockHeight);
  const map = {
    top: topInset,
    right: width - side.right,
    bottom: height - covered,
    left: landscape ? dock.left + dock.width + GAP : side.left,
  };
  const open = Math.max(0, map.bottom - map.top);
  const courseY = map.top + open * COURSE_FRACTION;
  const x = (map.left + map.right) / 2;
  const centredY = map.top + open / 2;
  const edges = { right: side.right, bottom: covered, left: map.left };
  return {
    landscape,
    dock,
    map,
    // The camera's target is the middle of the padded box, so the top edge that
    // puts it at `courseY` lies as far above it as the bottom edge lies below.
    coursePadding: { ...edges, top: Math.max(map.top, 2 * courseY - map.bottom) },
    courseAnchor: { x, y: courseY },
    centredPadding: { ...edges, top: map.top },
    centredAnchor: { x, y: centredY },
    aheadDp: Math.max(80, courseY - map.top - GAP),
    halfSpanDp: Math.max(60, Math.min(open, map.right - map.left) / 2 - GAP),
  };
}

import type { NavController } from '@atlas/app-hooks';
import type { RoutePath } from '@atlas/routing';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useEffect, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import type { ScreenInsets } from '../ui/insets';

type Bounds = [west: number, south: number, east: number, north: number];

/** The box round a route; null for one with no extent to frame. */
function pathBounds(path: RoutePath): Bounds | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const { lat, lng } of path.points) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  if (!Number.isFinite(west) || west === east || south === north) return null;
  return [west, south, east, north];
}

/**
 * Keeps the route being chosen in the map its panel leaves open: a choice in guidance's
 * preview, or `planned`, the planner's selected route while the planner is on screen.
 */
export function useRouteFraming(
  cameraRef: RefObject<CameraRef | null>,
  nav: NavController,
  planned: RoutePath | undefined,
  landscape: boolean,
  insets: ScreenInsets,
): void {
  const { width, height } = useWindowDimensions();
  const { top, bottom, side } = insets;

  // Entering the route-choice preview (or switching choice): fit the whole
  // selected route on screen, clear of the top inset and the choice card.
  const choice = nav.phase === 'preview' ? nav.previewPaths?.[nav.previewIndex] : undefined;
  useEffect(() => {
    const bounds = choice && pathBounds(choice);
    if (!bounds) return;
    // The choice card covers the bottom in portrait but the left in landscape
    // (a 300 dp bottom pad would swallow a landscape screen whole).
    // Mirrors the RoutePreview card width so the fit clears it exactly.
    const cardWidth = Math.min(420, Math.round(width * 0.45));
    cameraRef.current?.fitBounds(bounds, {
      padding: {
        top: top + 48,
        right: side.right + 48,
        bottom: bottom + (landscape ? 48 : 300),
        left: side.left + (landscape ? cardWidth + 40 : 48),
      },
      duration: 700,
    });
  }, [cameraRef, choice, top, bottom, side, landscape, width]);

  // Keep the selected route in the map that remains above/beside the planner,
  // instead of fitting it to pixels hidden behind the sheet.
  useEffect(() => {
    const bounds = planned && planned.points.length >= 2 ? pathBounds(planned) : null;
    if (!bounds) return;
    cameraRef.current?.fitBounds(bounds, {
      padding: landscape
        ? {
            top: top + 40,
            right: side.right + 40,
            bottom: bottom + 40,
            left: side.left + Math.min(430, Math.round(width * 0.5)),
          }
        : {
            top: top + 40,
            right: side.right + 36,
            bottom: bottom + Math.min(390, Math.round(height * 0.48)),
            left: side.left + 36,
          },
      duration: 650,
    });
  }, [cameraRef, planned, landscape, top, bottom, side, width, height]);
}

/**
 * Where a selected pin should stand on a map that a card or sheet partly
 * covers. Both apps measure what covers their map and share these rules, so a
 * place picked anywhere lands in the middle of the map that is still showing.
 *
 * Screen positions are offsets in px (dp) from the centre of the whole map,
 * x right and y down. A pin's position is its tip: the coordinate itself.
 */

import type { LatLng } from './geo.js';

export interface MapSize {
  width: number;
  height: number;
}

/** How far each edge of the map is covered. */
export interface MapInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MapOffset {
  x: number;
  y: number;
}

export interface MapCameraView {
  center: LatLng;
  zoom: number;
  bearing: number;
  pitch: number;
}

/** The teardrop stands this far above the coordinate it marks. */
const PIN_HEIGHT_PX = 40;
/** Less open map than this shows no pin: a sheet pulled up to full height. */
const MIN_OPEN_PX = 64;
/** Room a comfortably visible pin keeps to every edge. */
const COMFORT_PX = 24;

/** The open part of the map as edges relative to its centre; null when too little is left. */
function openArea(size: MapSize, insets: MapInsets) {
  const left = insets.left - size.width / 2;
  const right = size.width / 2 - insets.right;
  const top = insets.top - size.height / 2;
  const bottom = size.height / 2 - insets.bottom;
  if (right - left < MIN_OPEN_PX || bottom - top < MIN_OPEN_PX) return null;
  return { left, right, top, bottom };
}

/** Where a pin's tip goes for the pin to stand in the middle of the open map. */
export function openMapOffset(size: MapSize, insets: MapInsets): MapOffset | null {
  const area = openArea(size, insets);
  if (!area) return null;
  return {
    x: (area.left + area.right) / 2,
    y: (area.top + area.bottom + PIN_HEIGHT_PX) / 2,
  };
}

/**
 * Whether a pin is covered, off screen or crowded against an edge. False when
 * there is no open map to move it to.
 */
export function pinNeedsRoom(at: MapOffset, size: MapSize, insets: MapInsets): boolean {
  const area = openArea(size, insets);
  if (!area) return false;
  // A short strip cannot give full margins; never ask for more than it has.
  const marginX = Math.min(COMFORT_PX, (area.right - area.left) / 4);
  const marginY = Math.min(COMFORT_PX, (area.bottom - area.top - PIN_HEIGHT_PX) / 4);
  return (
    at.x < area.left + marginX ||
    at.x > area.right - marginX ||
    at.y - PIN_HEIGHT_PX < area.top + marginY ||
    at.y > area.bottom - marginY
  );
}

const DEG = Math.PI / 180;
/** MapLibre's fixed field of view puts the camera 1.5 map heights from the centre. */
const CAMERA_DISTANCE = 1.5;

const worldPx = (zoom: number) => 512 * 2 ** zoom;
const mercator = ({ lat, lng }: LatLng): MapOffset => ({
  x: lng / 360 + 0.5,
  y: 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) / (2 * Math.PI),
});

/**
 * The camera centre that draws `at` at `offset`. For the Android map, whose
 * camera takes no offset and whose padding would stay behind after the move
 * and shift every later one. Terrain height is ignored.
 */
export function centerWithPointAt(
  at: LatLng,
  offset: MapOffset,
  view: Omit<MapCameraView, 'center'>,
  size: MapSize,
): LatLng {
  const distance = CAMERA_DISTANCE * size.height;
  const pitch = view.pitch * DEG;
  // The ground point under the offset, in px at the centre's scale.
  const y = (offset.y * distance) / (distance * Math.cos(pitch) + offset.y * Math.sin(pitch));
  const x = (offset.x * (distance - y * Math.sin(pitch))) / distance;
  const cos = Math.cos(view.bearing * DEG);
  const sin = Math.sin(view.bearing * DEG);
  const world = worldPx(view.zoom);
  const point = mercator(at);
  const center = {
    x: point.x - (x * cos - y * sin) / world,
    y: point.y - (x * sin + y * cos) / world,
  };
  return {
    lat: (2 * Math.atan(Math.exp((0.5 - center.y) * 2 * Math.PI)) - Math.PI / 2) / DEG,
    lng: (((center.x % 1) + 1) % 1) * 360 - 180,
  };
}

/** Where a camera draws `at`; null when it is behind the camera. Inverse of the above. */
export function offsetOfPoint(at: LatLng, view: MapCameraView, size: MapSize): MapOffset | null {
  const distance = CAMERA_DISTANCE * size.height;
  const pitch = view.pitch * DEG;
  const world = worldPx(view.zoom);
  const point = mercator(at);
  const center = mercator(view.center);
  const wrapped = point.x - center.x;
  const dx = (wrapped - Math.round(wrapped)) * world;
  const dy = (point.y - center.y) * world;
  const cos = Math.cos(view.bearing * DEG);
  const sin = Math.sin(view.bearing * DEG);
  const x = dx * cos + dy * sin;
  const y = dy * cos - dx * sin;
  const depth = distance - y * Math.sin(pitch);
  if (depth <= 0) return null;
  return { x: (x * distance) / depth, y: (y * Math.cos(pitch) * distance) / depth };
}

/** The pin was put at `placed` and is at `now`: has anything moved the map since? */
export function pinWasMoved(placed: MapOffset, now: MapOffset | null): boolean {
  return !now || Math.hypot(now.x - placed.x, now.y - placed.y) > 12;
}

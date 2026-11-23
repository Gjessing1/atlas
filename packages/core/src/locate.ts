import { haversineM, type LatLng } from './geo.js';

/**
 * The map's "my position" button, as one rule both clients follow: the first
 * tap shows where you are without touching the zoom you chose; a second tap,
 * once the map is centred on you, brings you close. The button never hides the
 * location dot — it used to on the web, where MapLibre's stock control treats a
 * second click as "stop tracking".
 */

/** Where a second tap lands: street level, close enough to see which side of the road. */
export const LOCATE_CLOSE_ZOOM = 16;

/** How far from the centre, in screen pixels, still counts as "centred on me". */
const CENTRED_PX = 48;

/** Metres per screen pixel at a zoom (MapLibre's 512 px tiles). */
export function metresPerPixel(zoom: number, latitude: number): number {
  return (40_075_016.686 * Math.cos((latitude * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** Whether the camera is centred on a position, within a thumb's width on screen. */
export function centredOn(view: { center: LatLng; zoom: number }, at: LatLng): boolean {
  return haversineM(view.center, at) <= CENTRED_PX * metresPerPixel(view.zoom, at.lat);
}

/**
 * The zoom a locate tap moves to: unchanged when it is the tap that reveals or
 * re-centres the position, close in when the map already shows you centred.
 * Never zooms *out* — a user already closer than street level stays there.
 */
export function locateTapZoom(state: { showing: boolean; centred: boolean; zoom: number }): number {
  return state.showing && state.centred ? Math.max(state.zoom, LOCATE_CLOSE_ZOOM) : state.zoom;
}

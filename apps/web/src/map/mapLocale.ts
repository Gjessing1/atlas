import { tr } from '@atlas/core/i18n';

/** The map library's own button names and tooltips, which it keeps in English by default. */
export const MAP_LOCALE: Record<string, string> = {
  'AttributionControl.ToggleAttribution': tr('Toggle attribution'),
  'GeolocateControl.FindMyLocation': tr('Find my location'),
  'GeolocateControl.LocationNotAvailable': tr('Location not available'),
  'Map.Title': tr('Map'),
  'Marker.Title': tr('Map marker'),
  'NavigationControl.ResetBearing': tr('Drag to rotate map, click to reset north'),
  'NavigationControl.ZoomIn': tr('Zoom in'),
  'NavigationControl.ZoomOut': tr('Zoom out'),
  'Popup.Close': tr('Close popup'),
};

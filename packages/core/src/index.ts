/**
 * `@atlas/core` — shared domain types and utilities, imported by both apps and
 * the backend.
 *
 * This file is the package's barrel and nothing else: every symbol lives in a
 * domain module beside it, and every consumer keeps importing from
 * `@atlas/core`. Add new shared concepts to the module they belong to (or a new
 * one re-exported here), not to this file — it used to be a 941-line catch-all,
 * which is how nine unrelated domains ended up sharing one test file.
 */

export const APP_NAME = 'Atlas';

export * from './api.js';
export * from './coverage.js';
export * from './format.js';
export * from './i18n/index.js';
export * from './explore.js';
export * from './geo.js';
export * from './geolink.js';
export * from './inatur.js';
export * from './layers.js';
export * from './depth.js';
export * from './depthText.js';
export * from './lakeDepth.js';
export * from './maphash.js';
export * from './map-focus.js';
export * from './map-images.js';
export * from './layer-glyphs.js';
export * from './map-order.js';
export * from './marine.js';
export * from './measure.js';
export * from './nav-widgets.js';
export * from './nauticalChart.js';
export * from './opening-hours.js';
export * from './packs.js';
export * from './persisted.js';
export * from './pack-spec.js';
export * from './pin-labels.js';
export * from './places.js';
export * from './poi.js';
export * from './place-content.js';
export * from './satellite-article.js';
export * from './profiles.js';
export * from './recent-searches.js';
export * from './lucide-icons.js';
export * from './search-shortcuts.js';
export * from './routelabels.js';
export * from './sea/index.js';
export * from './search.js';
export * from './settings.js';
export * from './settings-search.js';
export * from './share.js';
export * from './stands.js';
export * from './terrain.js';
export * from './serverSentences.js';
export * from './toilets.js';
export * from './heightRestrictions.js';
export * from './wiki-language.js';

export {
  applyMapAppearance,
  DEFAULT_MAP_STYLE_OVERRIDES,
  isThemeMode,
  POI_ICON_IMAGE,
  sanitizeMapStyleOverrides,
  type ColorScheme,
  type MapAppearance,
  type MapStyleOverrides,
  type ThemeMode,
} from './appearance.js';
export {
  bboxToUtm33,
  polygonLabelPoint,
  snapLabelBbox,
  utm33ToWgs84,
  insetBbox,
  viewportBbox,
  wgs84ToUtm33,
  OVERLAY_LABEL_SNAP_DEG,
  type LngLatBbox,
  type Ring,
} from './geoproject.js';
export { centredOn, LOCATE_CLOSE_ZOOM, locateTapZoom, metresPerPixel } from './locate.js';
export * from './parking.js';
export * from './steps.js';

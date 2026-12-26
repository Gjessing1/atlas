import {
  libraryMatchFeatures,
  type NavController,
  type NearbyTransitRoute,
  type NearbyTransitStops,
  type SeaLayerData,
} from '@atlas/app-hooks';
import {
  bboxOutlinesFeatureCollection,
  exploreResultsFeatureCollection,
  exploreSpiderLegsFeatureCollection,
  lineStringFeature,
  LAKE_DEPTH_ID,
  LAKE_DEPTH_SOURCE,
  lakeDepthLayers,
  overlayFeaturesUrl,
  MAP_3D_PITCH_DEG,
  MARKER_SCALE_ICON_SIZE,
  PIN_LABEL_LAYOUT,
  PIN_LABEL_MINZOOM,
  PIN_LABEL_PAINT,
  POI_ICON_IMAGE,
  poiResultsFeatureCollection,
  routeDeltaLabel,
  savedStandFeatures,
  waypointLabel,
  type BBox,
  type LatLng,
  type PinLabelFeature,
  type PoiResult,
  type SearchResult,
  tr,
} from '@atlas/core';
import {
  Camera,
  GeoJSONSource,
  Images,
  Map as MapLibreMap,
  NativeUserLocation,
  RasterSource,
  UserLocation,
  ViewAnnotation,
  type CameraRef,
  type GeoJSONSourceRef,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { WEATHER_FRAME_FADE } from '@atlas/conditions';
import {
  cumulativeDistances,
  maneuverArrowsGeoJSON,
  routeDigest,
  subPolyline,
} from '@atlas/navigation';
import type { PlaceRecord } from '@atlas/storage';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Pressable';
import { TextInput } from 'react-native';
import type { RoutePath } from '@atlas/routing';

import { boatStyleImage } from '../boat/boatShape';
import type { BoatView } from '../boat/useBoatView';
import type { HuntingFields } from '../layers/useHuntingFields';
import type { OverlayLabelData } from '../layers/useOverlayLabels';
import type { ActiveOverlay } from '../layers/useOverlays';
import type { SatelliteLayerData } from '../layers/useSatellites';
import type { SpeedCameras } from '../layers/useSpeedCameras';
import type { VectorOverlayData } from '../layers/useVectorOverlay';
import type { WeatherLayers } from '../layers/useWeatherLayers';
import {
  LIGHTNING_CORE_LAYER_ID,
  LIGHTNING_DOT_LAYER_ID,
  LightningLayers,
} from './LightningLayers';
import { SeaLayersOnMap } from './SeaLayersOnMap';
import {
  fishingLakeOutline,
  spotsFeatureCollection,
  type FishingLake,
  type PotentialSpot,
} from '@atlas/potential';
import { isRideMode, type TransitTrip } from '@atlas/transit';
import type { LocalPack } from '../regions/packs';
import type { RoutePlanner } from '../routing/useRoute';
import type { TransitPlan } from '../routing/useTransit';
import type { DestinationTarget } from '../ui/DestinationCard';
import { PlacePin } from '../ui/icons';
import { atlasStyleImages } from './atlasImages';
import { BoatLayers } from './BoatLayers';
import { PIN_IMAGE_SCALE, PIN_TIP_PAD, pinImageId, pinImageUri, type PinLook } from './pinImages';
import { DepthLayers } from '../depth/DepthLayers';
import type { DepthDraw } from '../depth/useDepths';
import { Layer, TopLayer, useTopLayerGeneration } from './topLayers';
import { useSideInsets } from '../ui/insets';
import { Map3dToggle } from './Map3dToggle';
import { MapCompass } from './MapCompass';
import { ScaleBar } from './ScaleBar';
import { NearbyStopLayers } from './NearbyStopLayers';
import { ServiceRouteLayers } from './ServiceRouteLayers';
import type { TrackGeometry } from '../useTrackGeometry';
import { logNavigationDiagnostic } from '../nav/diagnostics';

/** Dashed rectangles showing what the downloaded offline packs cover. */
function packOutlinesGeoJSON(packs: LocalPack[]) {
  return bboxOutlinesFeatureCollection(
    packs.map((p) => ({ name: p.manifest.name, bbox: p.manifest.bbox })),
  );
}

/** Translucent rectangle while the user chooses a custom offline region. */
function selectedRegionGeoJSON(bbox: BBox) {
  const { sw, ne } = bbox;
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [sw.lng, sw.lat],
              [ne.lng, sw.lat],
              [ne.lng, ne.lat],
              [sw.lng, ne.lat],
              [sw.lng, sw.lat],
            ],
          ],
        },
      },
    ],
  };
}

/** Layer id of the planned-route line — App hit-tests taps on it to insert vias. */
export const PLAN_LINE_LAYER_ID = 'atlas-plan-line';

function plannedRouteSections(path: RoutePath): GeoJSON.FeatureCollection {
  const straightEdges = new Set<number>();
  for (const range of path.straightRanges ?? []) {
    for (let i = range.start; i < range.end; i++) straightEdges.add(i);
  }
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  let start = 0;
  while (start < path.points.length - 1) {
    const straight = straightEdges.has(start);
    let end = start + 1;
    while (end < path.points.length - 1 && straightEdges.has(end) === straight) end++;
    features.push(lineStringFeature(path.points.slice(start, end + 1).map((p) => [p.lng, p.lat])));
    features[features.length - 1]!.properties = { straight };
    start = end;
  }
  return { type: 'FeatureCollection', features };
}

/** Fill layer of the Statskog jaktfelt overlay — tapped for the field's identify card. */
export const HUNT_FIELDS_FILL_LAYER_ID = 'atlas-jaktfelt-fill';

/** The public-toilets overlay's icon and disc — tapped for the toilet's card. */
export const PUBLIC_TOILET_LAYER_IDS = ['atlas-public-toilets-icon', 'atlas-public-toilets-disc'];

/** The height-restrictions overlay's label and disc — tapped for the clearance card. */
export const HEIGHT_RESTRICTION_LAYER_IDS = [
  'atlas-height-restrictions-label',
  'atlas-height-restrictions-disc',
];

/**
 * Layers of the ATK speed-camera overlay a tap can land on — the dot and the
 * average-speed line (its white casing is the wider target, so it is listed
 * too). Order matters: a point camera sitting on a section should identify as
 * the camera.
 */
export const SPEED_CAMERA_LAYER_IDS = [
  'atlas-cameras-point',
  'atlas-cameras-section',
  'atlas-cameras-section-casing',
];

/** Live DATEX markers hit-tested for their verbatim NPRA message. */
export const TRAFFIC_LAYER_IDS = ['atlas-traffic-symbol', 'atlas-traffic-dot'];

/** Feature properties of the place-pin source. */
interface PinProps {
  image: string;
  /** 0 a saved place, 1 the selected one, 2 the navigation destination. */
  rank: number;
}
const NAV_DESTINATION_PIN: PinLook = { color: '#16324f', icon: '🏁' };
/** Tail tip on the coordinate; every pin drawn, as the marker views were. */
const PIN_LAYOUT: {
  'icon-image': ['get', string];
  'icon-anchor': 'bottom';
  'icon-offset': [number, number];
  'icon-size': typeof MARKER_SCALE_ICON_SIZE;
  'icon-allow-overlap': boolean;
  'icon-ignore-placement': boolean;
  'icon-pitch-alignment': 'viewport';
  'icon-rotation-alignment': 'viewport';
} = {
  'icon-image': ['get', 'image'],
  'icon-anchor': 'bottom',
  // The image carries PIN_TIP_PAD below the tail tip; shift it back down.
  'icon-offset': [0, PIN_TIP_PAD],
  'icon-size': MARKER_SCALE_ICON_SIZE,
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
  'icon-pitch-alignment': 'viewport',
  'icon-rotation-alignment': 'viewport',
};
const PIN_TOP_LAYOUT = { ...PIN_LAYOUT, 'symbol-sort-key': ['get', 'rank'] as ['get', string] };

function pointCollection<P extends GeoJSON.GeoJsonProperties>(
  points: { at: LatLng; props: P }[],
): GeoJSON.FeatureCollection<GeoJSON.Point, P> {
  return {
    type: 'FeatureCollection',
    features: points.map(({ at, props }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
      properties: props,
    })),
  };
}

export const ROAD_WEATHER_LAYER_IDS = ['atlas-road-weather-symbol', 'atlas-road-weather-dot'];
export const ROAD_CAMERA_LAYER_IDS = ['atlas-road-cameras-lens', 'atlas-road-cameras-body'];
const packSourceId = ({ sourceId, offlineBase: base }: ActiveOverlay) =>
  `${sourceId}--pack-${base?.kind === 'pmtiles' ? base.url.split('/').pop() : base?.kind}`;
const COVER_ANCHOR_ID = 'atlas-cover-anchor';
const COVER_ANCHOR_LAYER_ID = 'atlas-cover-anchor-layer';
const DEPTH_ANCHOR_ID = 'atlas-under-marks-anchor';
const DEPTH_ANCHOR_LAYER_ID = 'atlas-under-marks-anchor-layer';
const WEATHER_ANCHOR_ID = 'atlas-weather-anchor';
const WEATHER_ANCHOR_LAYER_ID = 'atlas-weather-anchor-layer';
const EMPTY_ANCHOR: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const EMPTY_MATCHES = libraryMatchFeatures(null, new Map());
const EMPTY_TRACKS: TrackGeometry = { type: 'FeatureCollection', features: [] };
/** A region's level badge or area answers a tap. */
export const AVALANCHE_DANGER_LAYER_IDS = [
  'atlas-avalanche-danger-badge',
  'atlas-avalanche-danger-fill',
];
/** A warning's badge or area answers a tap. */
export const WEATHER_WARNING_LAYER_IDS = [
  'atlas-weather-warnings-badge',
  'atlas-weather-warnings-fill',
];

/** Live Entur vehicles hit-tested for line, delay and occupancy. */
export const TRANSIT_VEHICLE_LAYER_IDS = [
  'atlas-transit-vehicles-label',
  'atlas-transit-vehicles-dot',
];

/** Regobs marker layers hit-tested for exact observation time and details. */
export const ICE_OBSERVATION_LAYER_IDS = [
  'atlas-ice-observations-symbol',
  'atlas-ice-observations-dot',
];

/** Frost strike dots answer with observation time, age, polarity and peak current. */
export const LIGHTNING_LAYER_IDS = [LIGHTNING_CORE_LAYER_ID, LIGHTNING_DOT_LAYER_ID];

/** Moving satellite dots hit-tested by useMapPress. */
export const SATELLITE_LAYER_IDS = [
  'atlas-satellites-label',
  'atlas-satellites-dot',
  'atlas-starlink-label',
  'atlas-starlink-dot',
];

/**
 * The numbered "best spots" discs. Drawn last of the overlay sources so they
 * sit above the derived surface they came from — a marker in the ramp's own hot
 * colour is invisible on top of it without the white halo *and* the ordering.
 */
export const SPOT_LAYER_ID = 'atlas-spots-disc';

/** Numbered nearby-result discs; App hit-tests these with a finger-sized radius. */
export const EXPLORE_RESULT_LAYER_ID = 'atlas-explore-results-disc';

/** Layer ids of the nav route-choice preview — App hit-tests taps to switch choice. */
export const NAV_PREVIEW_LAYER_IDS = ['atlas-nav-preview-alt', 'atlas-nav-preview-sel'];

/** Grey in-drive route branches and their relative-time badges. */
export const NAV_ALTERNATIVE_LAYER_IDS = [
  'atlas-nav-alternatives-casing',
  'atlas-nav-alternatives-line',
  'atlas-nav-alternatives-label',
];

/** All route choices as one collection; `index` rides on each feature for tap pick. */
function previewRoutesGeoJSON(paths: { points: LatLng[] }[], selected: number) {
  return {
    type: 'FeatureCollection' as const,
    features: paths
      .map((path, index) => ({
        type: 'Feature' as const,
        properties: { index, selected: index === selected },
        geometry: {
          type: 'LineString' as const,
          coordinates: path.points.map((p) => [p.lng, p.lat]),
        },
      }))
      // Selected drawn last so it wins overlaps with the muted alternatives.
      .sort((a, b) => Number(a.properties.selected) - Number(b.properties.selected)),
  };
}

function navigationAlternativesGeoJSON(alternatives: NavController['routeAlternatives']) {
  return {
    type: 'FeatureCollection' as const,
    features: alternatives.flatMap((alternative, index) => [
      {
        type: 'Feature' as const,
        properties: { kind: 'line', index },
        geometry: {
          type: 'LineString' as const,
          coordinates: alternative.path.points.map((point) => [point.lng, point.lat]),
        },
      },
      {
        type: 'Feature' as const,
        properties: { kind: 'label', index, label: routeDeltaLabel(alternative.deltaMs) },
        geometry: {
          type: 'Point' as const,
          coordinates: [alternative.labelAt.lng, alternative.labelAt.lat],
        },
      },
    ]),
  };
}

/**
 * The selected journey as one collection: each leg carries its own colour and
 * whether it is a walk, so rides draw in the line's official colour and walks
 * draw dashed. A journey has no single geometry, so this is per-leg by nature.
 */
function transitLegsGeoJSON(trip: TransitTrip) {
  return {
    type: 'FeatureCollection' as const,
    features: trip.legs
      .filter((leg) => leg.points.length > 1)
      .map((leg) => ({
        type: 'Feature' as const,
        properties: {
          walk: !isRideMode(leg.mode),
          // No official colour means "we were not told one" — fall back to the
          // planned-route purple rather than inventing a brand colour.
          colour: leg.line?.colour ?? '#7c3aed',
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: leg.points.map((p) => [p.lng, p.lat]),
        },
      })),
  };
}

/** Boarding/alighting points — where the traveller actually changes vehicle. */
function transitStopsGeoJSON(trip: TransitTrip) {
  return {
    type: 'FeatureCollection' as const,
    features: trip.legs
      .filter((leg) => isRideMode(leg.mode))
      .map((leg) => ({
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'Point' as const,
          coordinates: [leg.from.position.lng, leg.from.position.lat],
        },
      })),
  };
}

/** The measure tool's cyan — deliberately neither the route purple nor the
 *  enforcement amber, and the same value the web tool draws with. */
const MEASURE_COLOR = '#0e7490';

/** The default boot view (Oslo) when no camera has been persisted yet. */
export const DEFAULT_VIEW = { center: { lat: 59.91, lng: 10.75 }, zoom: 10 };

interface MapSceneProps {
  mapRef: RefObject<MapRef | null>;
  cameraRef: RefObject<CameraRef | null>;
  mapStyle: string;
  bottomInset: number;
  /** Native attribution button, kept outside whichever nav region is active. */
  attributionPosition: { top: number; left: number };
  packs: LocalPack[];
  /** Enabled catalog overlays (WMS rasters proxied by the backend). */
  overlays: ActiveOverlay[];
  overlayOrigin: string;
  /** Where the charted depths are drawn from; null while that layer is off. */
  depthDraw: DepthDraw | null;
  /** Draft plus margin; null while the draft is unknown. */
  safeDepthM: number | null;
  dark: boolean;
  /** Per-overlay label GeoJSON for the current viewport (see useOverlayLabels). */
  overlayLabels: OverlayLabelData;
  /** Statskog hunting-fields coverage to draw (null = overlay off / not loaded). */
  huntingFields: HuntingFields | null;
  /** Road-side + Oslo/Bergen/Stavanger public toilets (null = overlay off / not loaded). */
  publicToilets: VectorOverlayData | null;
  /** NVDB bridge/tunnel clearances, Drive (null = overlay off / not loaded). */
  heightRestrictions: VectorOverlayData | null;
  /** Rolling Regobs markers for the current viewport. */
  iceObservations: VectorOverlayData | null;
  /** Rolling Frost lightning strikes for the current viewport. */
  lightning: VectorOverlayData | null;
  /** Stations + naked-eye catalog, propagated on the device. */
  satellites: SatelliteLayerData;
  /** Starlink constellation, kept behind its own catalog switch. */
  starlink: SatelliteLayerData;
  /** ATK speed-camera coverage to draw (null = overlay off / not loaded). */
  speedCameras: SpeedCameras | null;
  /** Live DATEX traffic markers (null when the layer is off/offline). */
  traffic: VectorOverlayData | null;
  /** Measured road temperature and surface condition. */
  roadWeather: VectorOverlayData | null;
  /** NPRA road-camera sites; the stills load only on a tap. */
  roadCameras: VectorOverlayData | null;
  /** Vegvesen's registered parking areas; a tap asks the backend for counts. */
  parkingAreas: VectorOverlayData | null;
  /** Live public-transport vehicles in the current viewport. */
  transitVehicles: VectorOverlayData | null;
  /** The switched-on weather field: its frames, opacity and grid labels. */
  weather: WeatherLayers;
  /** MET's warning areas while that layer is on. */
  weatherWarnings: VectorOverlayData | null;
  /** Day & night bands for the timeline's instant (`useDaylight`); null while off. */
  daylight: VectorOverlayData | null;
  /** NVE Varsom's avalanche danger regions while that layer is on. */
  avalancheDanger: VectorOverlayData | null;
  /** The switched-on "At sea" layers, drawn from their shared specs. */
  seaLayers: readonly SeaLayerData[];
  /** How far the weather dock lifts the scale bar and compass off the bottom edge. */
  chromeLift: number;
  /** Numbered "best spots in view" markers; empty while the shortlist is closed. */
  spots: readonly PotentialSpot[];
  /** The spot whose card is open, so its stretch of water stands out. */
  selectedSpotId?: string | null;
  fishingLake: FishingLake | null;
  /** Numbered category-browse results, retained while the picked card is open. */
  exploreResults: readonly SearchResult[];
  /** Explicit category pins queried for the settled viewport. */
  poiResults: readonly PoiResult[];
  /** The measure tool's ruler/rings while it is open, else null. */
  measure: GeoJSON.FeatureCollection | null;
  /** Geometry of the visible tracks (see useTrackGeometry). */
  trackGeo: TrackGeometry;
  /** A narrowed Collections list, marked on the map; empty while it is closed or whole. */
  libraryMatches: ReturnType<typeof libraryMatchFeatures>;
  onPickLibraryMatch: (kind: 'track' | 'place', id: string) => void;
  selectedTrackId: string | null;
  /** The selected track's full geometry, drawn above the others; null when none. */
  selectedTrackGeo: TrackGeometry | null;
  onSelectTrack: (id: string) => void;
  /** First corner and completed rectangle while drawing a custom offline region. */
  offlineRegionCorner: LatLng | null;
  offlineRegionBbox: BBox | null;
  nav: NavController;
  route: RoutePlanner;
  /** The boat screen and the anchor watch. */
  boat: BoatView;
  /** Public transport plan — draws the selected journey instead of a road line. */
  transit: TransitPlan;
  /** The service opened from the place card's departures, or null. */
  serviceRoute: NearbyTransitRoute | null;
  nearbyStops: NearbyTransitStops['features'];
  onPickNearbyStop: (stopId: string) => void;
  onSelectServiceStop: (index: number) => void;
  /** Picked destination awaiting the travel-mode card (red pin). */
  destination: DestinationTarget | null;
  visiblePlaces: PlaceRecord[];
  /** Names for the pins of labelled folders/tags (`usePinLabels`), drawn as a colliding symbol layer. */
  pinLabels: { type: 'FeatureCollection'; features: PinLabelFeature[] };
  showPuck: boolean;
  /** App is drawing its own nav puck — hide the native one. */
  suppressPuck: boolean;
  /**
   * Snapped position to draw the map-anchored nav dot at, for the stretches of
   * a trip when the follow camera isn't framing it (paused pan, overview) and
   * the screen-fixed chevron would therefore point at the wrong place. Null
   * whenever App is drawing the chevron instead.
   */
  navDot: LatLng | null;
  /** Boot camera (persisted last view, falling back to DEFAULT_VIEW). */
  initialView: { center: LatLng; zoom: number };
  /**
   * Whether the idle map chrome (locate, map setup row) is showing. The
   * reset-to-north compass joins that stack, so it comes and goes with it —
   * during navigation the guidance rail owns map orientation instead.
   */
  showIdleChrome: boolean;
  /** The map's 3D view (extruded buildings, tilted camera) — see Map3dToggle. */
  view3d: boolean;
  onToggleView3d: () => void;
  /**
   * True while the app is showing as a picture-in-picture window. Nothing but
   * the map itself belongs in a window that size, so the native attribution
   * button (the only map ornament that survives navigation) goes too — the full
   * app one tap away still carries it.
   */
  inPip: boolean;
  /** Full-screen map rectangle used as Android's PiP transition source. */
  onMapRect?: (rect: { x: number; y: number; width: number; height: number }) => void;
  /** Every map tap (menu dismissal, plan stops, pin/POI hit-tests live in the app). */
  onMapPress: (point: LatLng, pixel: { x: number; y: number }) => void;
  /** Long-press outside route planning: pick the point as a destination. */
  onPickPoint: (point: LatLng) => void;
  /** The camera moved (persist-last-view + search bias read the latest value). */
  onViewChange: (view: { center: LatLng; zoom: number }) => void;
  /** A manual pan/zoom/rotate gesture (the nav follow camera pauses on it). */
  onUserGesture: () => void;
  /** The red destination pin was dragged to a new point. */
  onDestinationMoved: (point: LatLng) => void;
}

/**
 * The full-screen MapLibre scene: basemap, overlay line sources (pack
 * outlines, tracks, active nav route, planned route), the camera and every
 * marker. Interaction *policy* stays in App — the scene only reports presses.
 */
export function MapScene({
  mapRef,
  cameraRef,
  mapStyle,
  bottomInset,
  attributionPosition,
  packs,
  overlays,
  overlayOrigin,
  depthDraw,
  safeDepthM,
  dark,
  overlayLabels,
  huntingFields,
  publicToilets,
  heightRestrictions,
  iceObservations,
  lightning,
  satellites,
  starlink,
  speedCameras,
  traffic,
  roadWeather,
  roadCameras,
  parkingAreas,
  transitVehicles,
  weather,
  weatherWarnings,
  daylight,
  avalancheDanger,
  seaLayers,
  chromeLift,
  spots,
  selectedSpotId,
  fishingLake,
  exploreResults,
  poiResults,
  measure,
  trackGeo,
  libraryMatches,
  onPickLibraryMatch,
  selectedTrackId,
  selectedTrackGeo,
  onSelectTrack,
  offlineRegionCorner,
  offlineRegionBbox,
  nav,
  route,
  boat,
  transit,
  serviceRoute,
  nearbyStops,
  onPickNearbyStop,
  onSelectServiceStop,
  destination,
  visiblePlaces,
  pinLabels,
  showPuck,
  suppressPuck,
  navDot,
  initialView,
  showIdleChrome,
  view3d,
  onToggleView3d,
  inPip,
  onMapRect,
  onMapPress,
  onPickPoint,
  onViewChange,
  onUserGesture,
  onDestinationMoved,
}: MapSceneProps) {
  const mapViewportRef = useRef<View>(null);
  const exploreSourceRef = useRef<GeoJSONSourceRef>(null);
  const exploreMarkers = useMemo(
    () => exploreResultsFeatureCollection(exploreResults),
    [exploreResults],
  );
  const exploreLegs = useMemo(
    () => exploreSpiderLegsFeatureCollection(exploreResults),
    [exploreResults],
  );
  const poiSourceRef = useRef<GeoJSONSourceRef>(null);
  const measureMapViewport = useCallback(() => {
    requestAnimationFrame(() => {
      mapViewportRef.current?.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) onMapRect?.({ x, y, width, height });
      });
    });
  }, [onMapRect]);
  // The follow camera itself lives in useNavCamera (App drives it through
  // cameraRef) — the scene only renders the puck and reports gestures.
  const following =
    nav.phase === 'exploring' || nav.phase === 'navigating' || nav.phase === 'rerouting';
  // The trip isn't over until the traveller taps Done: the arrival card stays
  // up while they finish the last few metres on foot or hunt for the entrance,
  // and a position marker that vanishes the moment we say "you have arrived"
  // is exactly when it is missed. The trip's own fix watch stays up through
  // arrival too, so `navDot` normally carries this and the native puck is only
  // the fallback for a trip that never got a position at all.
  const locating = following || showPuck || nav.phase === 'arrived';

  // On-map turn arrows for the active route; turns already passed are hidden
  // by the alongM filter below rather than by rebuilding the geometry.
  const navArrows = useMemo(
    () => (nav.activePath ? maneuverArrowsGeoJSON(nav.activePath) : null),
    [nav.activePath],
  );
  // Arrow filters can move in coarse metre steps. The travelled stretch uses
  // its exact matched distance and ends behind the latency-compensated puck.
  const traveledM = Math.round((nav.state?.traveledM ?? 0) / 10) * 10;
  const routeDistances = useMemo(
    () => (nav.activePath ? cumulativeDistances(nav.activePath.points) : []),
    [nav.activePath],
  );
  const trailPoints = useMemo(
    () =>
      nav.activePath
        ? subPolyline(nav.activePath.points, routeDistances, 0, nav.state?.trailM ?? 0).map((p) => [
            p.lng,
            p.lat,
          ])
        : [],
    [nav.activePath, nav.state?.trailM, routeDistances],
  );
  useEffect(() => {
    if (!nav.activePath) return;
    // Route geometry is logged for the active path, but the map can also draw
    // alternatives over the same road. Record which lines the map received so
    // a screenshot of a grey road can be distinguished from a travelled trail.
    void logNavigationDiagnostic({
      event: 'map-route-layers',
      activeDigest: routeDigest(nav.activePath.points),
      lineDigest: routeDigest(nav.routeCoords.map(([lng, lat]) => ({ lat, lng }))),
      alternatives: nav.routeAlternatives.map((alternative) => ({
        digest: routeDigest(alternative.path.points),
        start: alternative.path.points[0] ?? null,
        labelAt: alternative.labelAt,
      })),
    });
  }, [nav.activePath, nav.routeAlternatives, nav.routeCoords]);

  // A plan left open when the boat screen came up waits behind it.
  const planning = route.active && !boat.on;
  const boatPlan = planning && route.profile === 'boat';
  // The map itself stays edge-to-edge under the system bars, but the controls
  // drawn on top of it start inside the landscape navigation bar (0 in portrait).
  const side = useSideInsets();
  // In transit mode the road line stands down so the map shows one answer.
  const transitTrip = transit.guidanceTrip ?? (transit.enabled ? transit.trip : null);
  // The routed line to draw while planning (selected path, primary or alt).
  const planPath = route.paths?.[route.selectedPath] ?? null;
  const planSections = useMemo(
    () => (planPath ? plannedRouteSections(planPath) : null),
    [planPath],
  );
  const [selectedWaypointId, setSelectedWaypointId] = useState<number | null>(null);
  const [pointName, setPointName] = useState('');
  const selectedWaypoint = route.waypoints.find((waypoint) => waypoint.id === selectedWaypointId);
  const selectedWaypointIndex = route.waypoints.findIndex(
    (waypoint) => waypoint.id === selectedWaypointId,
  );
  useEffect(() => {
    if (!planning || (selectedWaypointId !== null && !selectedWaypoint))
      setSelectedWaypointId(null);
  }, [planning, selectedWaypointId, selectedWaypoint]);

  // Scale-bar inputs, quantized so the continuous region events only re-render
  // on real change: zoom to 0.25 (the rounded
  // bar length only changes at whole steps anyway) and latitude to 1°, across
  // which cos(lat) moves well under a percent.
  const [scaleAt, setScaleAt] = useState({ lat: DEFAULT_VIEW.center.lat, zoom: 10 });
  // Which way the camera faces, for the reset-to-north compass. Quantized to
  // 2°, like the values above, so a rotate gesture re-renders the scene a few
  // times instead of on every frame; below 2° the map reads as north-up and the
  // compass takes itself away.
  const [bearing, setBearing] = useState(0);
  const onRegionChange = useCallback((zoom: number, lat: number, mapBearing: number) => {
    setScaleAt((cur) => {
      const next = { lat: Math.round(lat), zoom: Math.round(zoom * 4) / 4 };
      return next.lat === cur.lat && next.zoom === cur.zoom ? cur : next;
    });
    setBearing((cur) => {
      const next = (Math.round(mapBearing / 2) * 2 + 360) % 360;
      return next === cur ? cur : next;
    });
  }, []);
  // Reset to north, keeping the view otherwise exactly as it is: the centre is
  // read back and handed to the same centre-anchored camera stop the locate
  // button uses (a stop with no centre at all is a less-travelled path in the
  // native camera queue, and this control must not move the map sideways).
  const faceNorth = useCallback(() => {
    void (async () => {
      const center = await mapRef.current?.getCenter().catch(() => undefined);
      if (!center) return;
      cameraRef.current?.easeTo({
        center,
        bearing: 0,
        pitch: view3d ? MAP_3D_PITCH_DEG : 0,
        duration: 400,
      });
    })();
  }, [cameraRef, mapRef, view3d]);
  // Switching the 3D view tilts the camera to match (the web does the same):
  // standing buildings seen from straight above are only roofs. Not on first
  // mount — a scene remounted for a theme change keeps the camera it had.
  const previousView3d = useRef(view3d);
  useEffect(() => {
    if (previousView3d.current === view3d) return;
    previousView3d.current = view3d;
    if (nav.phase !== 'idle') return;
    void (async () => {
      const center = await mapRef.current?.getCenter().catch(() => undefined);
      if (!center) return;
      cameraRef.current?.easeTo({ center, pitch: view3d ? MAP_3D_PITCH_DEG : 0, duration: 600 });
    })();
  }, [view3d, nav.phase, cameraRef, mapRef]);
  // The marker-like layers (see the top group at the end of the map). Pins
  // scale with zoom in the style itself (MARKER_SCALE_ICON_SIZE), so zooming
  // no longer re-renders the scene to resize them.
  const topGeneration = useTopLayerGeneration();
  const selectedPlaceId = destination?.placeId;
  // A saved place on the map is already drawn (selected) by the pin layer; a
  // second, picked-point pin under it showed as a square-cut halo.
  const destinationIsPin =
    selectedPlaceId !== undefined && visiblePlaces.some((place) => place.id === selectedPlaceId);
  const pins = useMemo(() => {
    const list: { lngLat: [number, number]; look: PinLook; rank: number }[] = [];
    if (inPip) return list;
    for (const place of visiblePlaces) {
      const selected = selectedPlaceId === place.id;
      list.push({
        lngLat: [place.lng, place.lat],
        look: { color: place.color, icon: place.icon, selected },
        rank: selected ? 1 : 0,
      });
    }
    if (nav.destination) {
      list.push({
        lngLat: [nav.destination.lng, nav.destination.lat],
        look: NAV_DESTINATION_PIN,
        rank: 2,
      });
    }
    return list;
  }, [inPip, visiblePlaces, selectedPlaceId, nav.destination]);
  const placePins = useMemo(
    (): GeoJSON.FeatureCollection<GeoJSON.Point, PinProps> => ({
      type: 'FeatureCollection',
      features: pins.map(({ lngLat, look, rank }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: lngLat },
        properties: { image: pinImageId(look), rank },
      })),
    }),
    [pins],
  );
  // One style image per distinct look. Rebuilt only when the set of looks
  // changes, and the native side only decodes ids it has not seen, so adding
  // a place costs one image, not all of them again.
  const pinLookKey = [...new Set(placePins.features.map((f) => f.properties.image))].join('\n');
  const pinImages = useMemo(() => {
    // Atlas's own style images (marsh tufts, flow arrows, shooting ranges)
    // ride along: one <Images> owns every image the style and pins read.
    const images: Record<string, { source: { uri: string; scale: number } }> = {
      ...atlasStyleImages(),
      ...boatStyleImage(),
    };
    for (const { look } of pins) {
      images[pinImageId(look)] ??= { source: { uri: pinImageUri(look), scale: PIN_IMAGE_SCALE } };
    }
    return images;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pins` changes on every place edit; only a new look needs a new image map.
  }, [pinLookKey]);
  const markerDots = useMemo((): GeoJSON.FeatureCollection<GeoJSON.Point> => {
    const dots: { at: LatLng; radius: number; color: string }[] = [];
    if (!inPip && offlineRegionCorner && !offlineRegionBbox) {
      dots.push({ at: offlineRegionCorner, radius: 6, color: '#7c3aed' });
    }
    // Each via disappears once passed.
    if (!inPip && nav.destination) {
      for (const via of nav.viaPoints.slice(nav.state?.viasPassed ?? 0)) {
        dots.push({ at: via, radius: 4, color: '#1557b0' });
      }
    }
    return pointCollection(dots.map(({ at, ...props }) => ({ at, props })));
  }, [
    inPip,
    offlineRegionCorner,
    offlineRegionBbox,
    nav.destination,
    nav.viaPoints,
    nav.state?.viasPassed,
  ]);
  const navDotData = useMemo(
    () => pointCollection(navDot ? [{ at: navDot, props: {} }] : []),
    [navDot],
  );
  // Memoised because it is a source's `data`: rebuilding the collection on every
  // render of the place list would re-upload the geometry on every render too.
  const savedStands = useMemo(
    () => savedStandFeatures(visiblePlaces.filter((place) => place.stand)),
    [visiblePlaces],
  );
  const lakeDepth = overlays.find(({ meta }) => meta.id === LAKE_DEPTH_ID && meta.vectorFeatures);
  const lakeDepthUrl = lakeDepth ? overlayFeaturesUrl(overlayOrigin, lakeDepth.meta) : null;
  const lakeOutline = useMemo(
    () => (fishingLake ? fishingLakeOutline(fishingLake) : null),
    [fishingLake],
  );

  return (
    <View ref={mapViewportRef} style={styles.map} onLayout={measureMapViewport}>
      <MapLibreMap
        ref={mapRef}
        style={styles.map}
        mapStyle={mapStyle}
        // Keep the attribution control in the quiet top-left map corner. At
        // the bottom it competed with Atlas's menu, scale and locate controls.
        // The MapLibre logo watermark is off (attribution remains available).
        logo={false}
        attribution={!inPip}
        attributionPosition={attributionPosition}
        // Track the zoom for zoom-proportional pin sizes; a user-driven move
        // additionally pauses the nav follow camera (free look-around).
        onRegionIsChanging={(e) => {
          onRegionChange(e.nativeEvent.zoom, e.nativeEvent.center[1], e.nativeEvent.bearing);
          if (e.nativeEvent.userInteraction) onUserGesture();
        }}
        // Render events are how the weather layers know a frame's tiles have
        // loaded; listened to only while a weather field is on.
        onDidFinishRenderingFrame={
          weather.maps.frame ? () => weather.onRenderedFrame(false) : undefined
        }
        onDidFinishRenderingFrameFully={
          weather.maps.frame ? () => weather.onRenderedFrame(true) : undefined
        }
        onRegionDidChange={(e) => {
          const [lng, lat] = e.nativeEvent.center;
          onRegionChange(e.nativeEvent.zoom, lat, e.nativeEvent.bearing);
          onViewChange({ center: { lat, lng }, zoom: e.nativeEvent.zoom });
        }}
        // The native ScaleBarPlugin is off for good: it reads metric vs imperial
        // from the device locale with no way to override through this library, so
        // an en-US phone showed feet. Atlas draws its own metric bar instead —
        // see ScaleBar below, positioned where this one used to sit.
        scaleBar={false}
        // The native compass ornament is off for the same kind of reason: it
        // only appears in a screen corner (top-right by default, i.e. behind
        // the navigation banner for a whole trip) and is drawn from a fixed
        // bitmap that ignores light/dark. MapCompass below is the Atlas one.
        compass={false}
        // While planning a route, a tap drops a stop; otherwise a tap dismisses
        // the ☰ menu or picks a saved pin (see App.onMapPress). Long-press picks
        // any point as a destination. Both gestures add a stop in plan mode so it
        // feels the same as the web map click.
        onPress={(e) => {
          const [lng, lat] = e.nativeEvent.lngLat;
          const [x, y] = e.nativeEvent.point;
          onMapPress({ lat, lng }, { x, y });
        }}
        onLongPress={(e) => {
          const [lng, lat] = e.nativeEvent.lngLat;
          if (planning) {
            route.addWaypoint({ lat, lng });
            return;
          }
          onPickPoint({ lat, lng });
        }}
      >
        {/* Where whole maps go (satellite, topographic, nautical: `meta.covers`).
          Native MapLibre stacks a new layer on top, so one switched on last would
          hide every overlay already drawn. Mounted once, before them all. */}
        <GeoJSONSource id={COVER_ANCHOR_ID} data={EMPTY_ANCHOR}>
          <Layer type="circle" id={COVER_ANCHOR_LAYER_ID} paint={{ 'circle-opacity': 0 }} />
        </GeoJSONSource>
        {/* The charted depths lie over those whole maps and under every mark,
          whichever was switched on last. */}
        <GeoJSONSource id={DEPTH_ANCHOR_ID} data={EMPTY_ANCHOR}>
          <Layer type="circle" id={DEPTH_ANCHOR_LAYER_ID} paint={{ 'circle-opacity': 0 }} />
        </GeoJSONSource>
        {!inPip && depthDraw ? (
          <DepthLayers
            draw={depthDraw}
            overlays={overlays}
            safeM={safeDepthM}
            dark={dark}
            beforeId={DEPTH_ANCHOR_LAYER_ID}
          />
        ) : null}
        {/* Catalog overlays (hillshade, depths, trails, …): mounted first so
          they sit under every Atlas line/marker layer. maxzoom from the
          catalog caps requests — the map overzooms beyond it instead of
          hammering limited-depth upstreams. Vector overlays (the jaktfelt
          polygons) draw as their own GeoJSON source below, not as rasters. */}
        {!inPip
          ? overlays
              // Weather fields are rasters too, but one per time step (below).
              .filter(
                (overlay) =>
                  !overlay.pictureOff &&
                  !overlay.meta.vector &&
                  !overlay.meta.vectorFeatures &&
                  !overlay.meta.weather,
              )
              .flatMap((overlay) => [
                // The downloaded stand-in, mounted *before* the live layer so it
                // sits under it: with a connection it is completely covered,
                // and with none it is what is left on screen. Its own zoom
                // range, not the catalog's — a PMTiles archive states it in its
                // header, a loose-tile slab in its manifest — so MapLibre
                // overzooms from the deepest tile that exists. The kind is in
                // the id because a native source cannot swap `tiles` for `url`,
                // and so is the file, so a refreshed chart is opened afresh.
                ...(overlay.offlineBase
                  ? [
                      <RasterSource
                        key={packSourceId(overlay)}
                        id={packSourceId(overlay)}
                        {...(overlay.offlineBase.kind === 'pmtiles'
                          ? { url: overlay.offlineBase.url }
                          : {
                              tiles: [overlay.offlineBase.tileUrlTemplate],
                              maxzoom: overlay.offlineBase.maxzoom,
                              minzoom: overlay.meta.minzoom ?? 0,
                            })}
                        tileSize={256}
                        attribution={overlay.meta.attribution}
                      >
                        <Layer
                          type="raster"
                          id={`${packSourceId(overlay)}-layer`}
                          {...(overlay.meta.covers ? { beforeId: COVER_ANCHOR_LAYER_ID } : {})}
                          paint={{ 'raster-opacity': overlay.opacity }}
                        />
                      </RasterSource>,
                    ]
                  : []),
                <RasterSource
                  // Keyed on the *variant* id, not the layer id: switching species
                  // has to remount the source, or the native source keeps serving
                  // the tiles it already loaded under the old filter.
                  key={overlay.sourceId}
                  id={overlay.sourceId}
                  tiles={[overlay.tileUrlTemplate]}
                  tileSize={256}
                  maxzoom={overlay.meta.maxzoom}
                  minzoom={overlay.meta.minzoom ?? 0}
                  attribution={overlay.meta.attribution}
                >
                  <Layer
                    type="raster"
                    id={`${overlay.sourceId}-layer`}
                    {...(overlay.meta.covers ? { beforeId: COVER_ANCHOR_LAYER_ID } : {})}
                    paint={{ 'raster-opacity': overlay.opacity }}
                  />
                </RasterSource>,
              ])
          : null}
        {/* Where weather frames go. Native MapLibre adds a layer on top of the
          map unless told otherwise, so a frame mounted mid-animation would land
          over the route, the warnings and the wind arrows. This empty layer is
          mounted once, here, and every frame is inserted beneath it. */}
        <GeoJSONSource id={WEATHER_ANCHOR_ID} data={EMPTY_ANCHOR}>
          <Layer type="circle" id={WEATHER_ANCHOR_LAYER_ID} paint={{ 'circle-opacity': 0 }} />
        </GeoJSONSource>
        {/* The weather field: the frame on screen, the one fading out under it,
          and the frames play reaches next at zero opacity so their tiles are
          loaded before they show. Keyed per frame and kept in first-mount order
          (useWeatherFrameStack), so a step reveals a mounted source instead of
          swapping a URL under a live one or re-adding a source. */}
        {!inPip && weather.maps.timeline
          ? weather.stack.map(({ frame, role }) => (
              <RasterSource
                key={`atlas-weather-${frame.id}`}
                id={`atlas-weather-${frame.id}`}
                tiles={[frame.tileUrlTemplate]}
                tileSize={256}
                minzoom={weather.maps.timeline!.minzoom}
                maxzoom={weather.maps.timeline!.maxzoom}
                attribution={weather.maps.attribution}
              >
                <Layer
                  type="raster"
                  id={`atlas-weather-${frame.id}-layer`}
                  beforeId={WEATHER_ANCHOR_LAYER_ID}
                  paint={{
                    'raster-opacity': role === 'shown' ? weather.opacity : 0,
                    'raster-opacity-transition':
                      role === 'shown'
                        ? { duration: WEATHER_FRAME_FADE.inMs, delay: 0 }
                        : role === 'fading'
                          ? {
                              duration: WEATHER_FRAME_FADE.outMs,
                              delay: WEATHER_FRAME_FADE.outDelayMs,
                            }
                          : { duration: 0, delay: 0 },
                    'raster-fade-duration': 0,
                  }}
                />
              </RasterSource>
            ))
          : null}
        {!inPip && avalancheDanger ? (
          <GeoJSONSource id="atlas-avalanche-danger" data={avalancheDanger.data}>
            {/* Unrated regions keep a zero-opacity fill so a tap can still say
              "not rated" — an empty outline must never read as "safe". */}
            <Layer
              type="fill"
              id="atlas-avalanche-danger-fill"
              filter={['!=', ['get', 'badge'], true]}
              paint={{
                'fill-color': ['get', 'color'],
                // `zoom` must be the top-level interpolation; a `case` around it
                // is rejected and the whole layer silently fails to add.
                'fill-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  4,
                  ['case', ['>', ['get', 'level'], 0], 0.4 * avalancheDanger.opacity, 0],
                  12,
                  ['case', ['>', ['get', 'level'], 0], 0.15 * avalancheDanger.opacity, 0],
                ],
              }}
            />
            <Layer
              type="line"
              id="atlas-avalanche-danger-line"
              filter={['!=', ['get', 'badge'], true]}
              paint={{
                'line-color': ['case', ['>', ['get', 'level'], 0], '#3b3f45', ['get', 'color']],
                'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 10, 1.6],
                'line-dasharray': [3, 2],
                'line-opacity': 0.8 * avalancheDanger.opacity,
              }}
            />
            <Layer
              type="circle"
              id="atlas-avalanche-danger-badge"
              filter={['==', ['get', 'badge'], true]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 9, 8, 13],
                'circle-color': ['get', 'color'],
                'circle-stroke-color': '#1f2328',
                'circle-stroke-width': 1.5,
                'circle-opacity': avalancheDanger.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-avalanche-danger-badge-text"
              filter={['==', ['get', 'badge'], true]}
              layout={{
                'text-field': ['get', 'levelText'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 3, 12, 8, 16],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': ['case', ['>=', ['get', 'level'], 4], '#ffffff', '#1f2328'],
              }}
            />
            <Layer
              type="symbol"
              id="atlas-avalanche-danger-badge-label"
              filter={['==', ['get', 'badge'], true]}
              minzoom={6}
              layout={{
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-anchor': 'top',
                'text-offset': [0, 1.2],
                'text-optional': true,
              }}
              paint={{
                'text-color': '#1f2328',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Day & night: the four darkness bands stack into full night, the
          sunset line dashed in amber, the sun where it stands overhead. Same
          paint as the web (useDaylightLayer). */}
        {!inPip && daylight ? (
          <GeoJSONSource id="atlas-daylight" data={daylight.data}>
            <Layer
              type="fill"
              id="atlas-daylight-bands"
              filter={['==', ['get', 'kind'], 'band']}
              paint={{
                'fill-color': '#0b1733',
                'fill-opacity': 0.14 * daylight.opacity,
                'fill-antialias': false,
              }}
            />
            <Layer
              type="line"
              id="atlas-daylight-terminator"
              filter={['==', ['get', 'kind'], 'terminator']}
              paint={{
                'line-color': '#f59e0b',
                'line-width': 1.5,
                'line-opacity': 0.8 * daylight.opacity,
                'line-dasharray': [3, 2],
              }}
            />
            <Layer
              type="circle"
              id="atlas-daylight-sun"
              filter={['==', ['get', 'kind'], 'sun']}
              paint={{
                'circle-radius': 9,
                'circle-color': '#f59e0b',
                'circle-stroke-color': '#fff7d6',
                'circle-stroke-width': 3,
                'circle-opacity': daylight.opacity,
                'circle-stroke-opacity': daylight.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && weatherWarnings ? (
          <GeoJSONSource id="atlas-weather-warnings" data={weatherWarnings.data}>
            <Layer
              type="fill"
              id="atlas-weather-warnings-fill"
              filter={['!=', ['get', 'badge'], true]}
              paint={{
                'fill-color': ['get', 'color'],
                'fill-opacity': 0.25 * weatherWarnings.opacity,
              }}
            />
            <Layer
              type="line"
              id="atlas-weather-warnings-line"
              filter={['!=', ['get', 'badge'], true]}
              paint={{
                'line-color': ['get', 'color'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.2, 10, 2.2],
                'line-opacity': weatherWarnings.opacity,
              }}
            />
            <Layer
              type="circle"
              id="atlas-weather-warnings-badge"
              filter={['==', ['get', 'badge'], true]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 9, 8, 13],
                'circle-color': ['get', 'color'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
                'circle-opacity': weatherWarnings.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-weather-warnings-badge-text"
              filter={['==', ['get', 'badge'], true]}
              layout={{
                'text-field': '!',
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 3, 12, 8, 16],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': ['match', ['get', 'level'], 'yellow', '#2b2200', '#ffffff'],
              }}
            />
            <Layer
              type="symbol"
              id="atlas-weather-warnings-badge-label"
              filter={['==', ['get', 'badge'], true]}
              minzoom={5}
              layout={{
                'text-field': ['get', 'eventLabel'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-anchor': 'top',
                'text-offset': [0, 1.2],
              }}
              paint={{
                'text-color': '#1f2328',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Wind arrows with their speed, or temperature numbers, over the field.
          The web animates particles; MapLibre Native has no layer to run them. */}
        {!inPip && weather.labels && weather.maps.layerId === 'wind' ? (
          <GeoJSONSource id="atlas-weather-labels" data={weather.labels}>
            <Layer
              type="symbol"
              id="atlas-weather-wind-arrows"
              layout={{
                'text-field': '↑',
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['get', 'speed'], 0, 14, 15, 24],
                'text-rotate': ['get', 'rotation'],
                'text-rotation-alignment': 'map',
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': '#ffffff',
                'text-halo-color': 'rgba(20, 30, 40, 0.55)',
                'text-halo-width': 1.2,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-weather-wind-speed"
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
                'text-anchor': 'top',
                'text-offset': [0, 0.9],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': '#1c2530',
                'text-halo-color': 'rgba(255,255,255,0.85)',
                'text-halo-width': 1.2,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && weather.labels && weather.maps.layerId !== 'wind' ? (
          <GeoJSONSource id="atlas-weather-values" data={weather.labels}>
            <Layer
              type="symbol"
              id="atlas-weather-values-text"
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 13,
                'text-padding': 10,
              }}
              paint={{
                'text-color': '#1c2530',
                'text-halo-color': 'rgba(255,255,255,0.85)',
                'text-halo-width': 1.4,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && lakeDepth && lakeDepthUrl ? (
          <GeoJSONSource
            key={lakeDepthUrl}
            id={LAKE_DEPTH_SOURCE}
            data={lakeDepthUrl}
            tolerance={0.5}
          >
            {lakeDepthLayers(lakeDepth.opacity).map((layer) => (
              <Layer key={layer.id} {...layer} />
            ))}
          </GeoJSONSource>
        ) : null}
        {/* Attribute labels drawn over the raster — the number a tile can't
          carry (a surveyed lake's max depth). Mounted after the rasters so
          they read on top, and only while the overlay itself is on. */}
        {!inPip
          ? overlays.map((overlay) => {
              const labels = overlay.meta.labels;
              const data = labels ? overlayLabels[overlay.meta.id] : undefined;
              if (!labels || !data || data.features.length === 0) return null;
              return (
                <GeoJSONSource
                  key={`labels-${overlay.meta.id}`}
                  id={`atlas-overlay-labels-${overlay.meta.id}`}
                  data={data}
                >
                  <Layer
                    type="symbol"
                    id={`atlas-overlay-labels-${overlay.meta.id}-layer`}
                    minzoom={labels.minzoom}
                    layout={{
                      'text-field': ['get', 'label'],
                      'text-font': ['Noto Sans Bold'],
                      'text-size': 13,
                      // Sits below the anchor so it reads under the basemap's own
                      // lake name rather than through it — both are centred on the
                      // same water, and overlap-forcing alone stacked them.
                      'text-offset': [0, 1.4],
                      // Always drawn: added after the basemap's symbol layers, so
                      // with collision on it would lose placement and flicker.
                      'text-allow-overlap': true,
                      'text-ignore-placement': true,
                    }}
                    paint={{
                      'text-color': '#0b3d63',
                      'text-halo-color': '#ffffff',
                      'text-halo-width': 1.6,
                    }}
                  />
                </GeoJSONSource>
              );
            })
          : null}
        {/* Statskog storviltjaktfelt: state-forest big-game hunting fields as a
          faint rust fill with a firmer outline and the field name at closer
          zooms, the Fish & Hunt signature overlay. Drawn above the rasters but
          under the tracks/routes; a tap on the fill opens the field's identify
          card (see useMapPress → HUNT_FIELDS_FILL_LAYER_ID). */}
        {!inPip && huntingFields ? (
          <GeoJSONSource id="atlas-jaktfelt" data={huntingFields.data}>
            <Layer
              type="fill"
              id={HUNT_FIELDS_FILL_LAYER_ID}
              paint={{ 'fill-color': '#c2410c', 'fill-opacity': 0.12 * huntingFields.opacity }}
            />
            <Layer
              type="line"
              id="atlas-jaktfelt-outline"
              layout={{ 'line-join': 'round' }}
              paint={{
                'line-color': '#c2410c',
                'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1, 12, 2],
                'line-opacity': 0.9 * huntingFields.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-jaktfelt-label"
              minzoom={9}
              layout={{
                'text-field': ['get', 'Feltnavn'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-max-width': 8,
                'text-optional': true,
              }}
              paint={{
                'text-color': '#7c2d12',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.4,
                'text-opacity': huntingFields.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Public toilets: blue disc with the basemap sprite's toilets glyph
          (the one the Toilets search category draws), name from z14. A tap
          opens the shared card (useMapPress → PUBLIC_TOILET_LAYER_IDS). */}
        {!inPip && publicToilets ? (
          <GeoJSONSource id="atlas-public-toilets" data={publicToilets.data}>
            <Layer
              type="circle"
              id="atlas-public-toilets-disc"
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3.5, 10, 8, 14, 12],
                'circle-color': '#1d4ed8',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 10, 1.5],
                'circle-opacity': publicToilets.opacity,
                'circle-stroke-opacity': publicToilets.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-public-toilets-icon"
              minzoom={10}
              layout={{
                'icon-image': 'toilets',
                'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.55, 14, 0.8],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
              paint={{ 'icon-opacity': publicToilets.opacity }}
            />
            <Layer
              type="symbol"
              id="atlas-public-toilets-name"
              minzoom={14}
              layout={{
                'text-field': ['coalesce', ['get', 'name'], ''],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
                'text-anchor': 'top',
                'text-offset': [0, 1.3],
                'text-optional': true,
              }}
              paint={{
                'text-color': '#172033',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
                'text-opacity': publicToilets.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Height restrictions (web useHeightRestrictionsLayer's twin): white
          discs ringed like the road sign — red for a signed clearance, grey for
          a measured one — with the clearance beside them from z11. A tap opens
          the shared card (useMapPress → HEIGHT_RESTRICTION_LAYER_IDS). */}
        {!inPip && heightRestrictions ? (
          <GeoJSONSource id="atlas-height-restrictions" data={heightRestrictions.data}>
            <Layer
              type="circle"
              id="atlas-height-restrictions-disc"
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 10, 5, 14, 8],
                'circle-color': '#ffffff',
                'circle-stroke-color': [
                  'case',
                  ['to-boolean', ['get', 'signed']],
                  '#c8102e',
                  '#6b7280',
                ],
                'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 12, 3],
                'circle-opacity': heightRestrictions.opacity,
                'circle-stroke-opacity': heightRestrictions.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-height-restrictions-label"
              minzoom={11}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 13],
                'text-anchor': 'left',
                'text-offset': [0.9, 0],
                'text-optional': true,
              }}
              paint={{
                'text-color': ['case', ['to-boolean', ['get', 'signed']], '#111827', '#4b5563'],
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.6,
                'text-opacity': heightRestrictions.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Regobs ice observations: symbol = report kind, colour = age. Kept
          separate from the static weakened-ice raster so the map never makes
          an old hydropower hazard polygon look like a current field report. */}
        {!inPip && iceObservations ? (
          <GeoJSONSource id="atlas-ice-observations" data={iceObservations.data}>
            <Layer
              type="circle"
              id="atlas-ice-observations-dot"
              minzoom={7}
              // Newest on top: a stack of reports at one spot shows its latest colour.
              layout={{ 'circle-sort-key': ['get', 'observedEpochS'] }}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 7, 12, 10, 16, 12],
                'circle-color': ['get', 'markerColor'],
                'circle-stroke-width': 2,
                'circle-stroke-color': '#ffffff',
                'circle-opacity': iceObservations.opacity,
                'circle-stroke-opacity': iceObservations.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-ice-observations-symbol"
              minzoom={7}
              layout={{
                'text-field': ['get', 'symbol'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 12, 13, 16, 15],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
                'symbol-sort-key': ['get', 'observedEpochS'],
              }}
              paint={{
                'text-color': '#ffffff',
                'text-halo-color': 'rgba(0,0,0,0.18)',
                'text-halo-width': 0.7,
                'text-opacity': iceObservations.opacity,
              }}
            />
            {/* The age beside each marker from z11; the newest wins a collision. */}
            <Layer
              type="symbol"
              id="atlas-ice-observations-age"
              minzoom={11}
              layout={{
                'text-field': ['get', 'ageText'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
                'text-anchor': 'left',
                'text-offset': [1.1, 0],
                'text-optional': true,
                'symbol-sort-key': ['-', 0, ['get', 'observedEpochS']],
              }}
              paint={{
                'text-color': '#1f2328',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.4,
                'text-opacity': iceObservations.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip ? <SeaLayersOnMap layers={seaLayers} /> : null}
        {/* Frost lightning, drawn by strike age (see LightningLayers). */}
        {!inPip && lightning ? <LightningLayers lightning={lightning} /> : null}
        {/* Orbital elements arrive only on refresh; every position between
          them is propagated here on the device. Yellow is sunlit, slate is in
          shadow, purple is a batch launched days ago and still flying nose to
          tail (bright sunlit, dim in shadow — hue carries the train so
          brightness can keep carrying the light), and the selected object's
          cyan track is the one the pass sheet is describing. */}
        {!inPip
          ? [satellites, starlink].map((satelliteLayer) =>
              satelliteLayer.active && satelliteLayer.data ? (
                <GeoJSONSource
                  key={satelliteLayer.layerId}
                  id={`atlas-${satelliteLayer.layerId}`}
                  data={satelliteLayer.data}
                >
                  {/* Under the track and dots: the ground this object can
                    currently be seen from. Selection blue, never recoloured by
                    whether the user is inside it — colour on this layer means
                    sunlight, and the sheet says the personal half in words. */}
                  <Layer
                    type="fill"
                    id={`atlas-${satelliteLayer.layerId}-footprint`}
                    filter={['==', ['get', 'footprint'], true]}
                    paint={{
                      'fill-color': '#38bdf8',
                      'fill-opacity': 0.12 * satelliteLayer.opacity,
                    }}
                  />
                  <Layer
                    type="line"
                    id={`atlas-${satelliteLayer.layerId}-footprint-edge`}
                    filter={['==', ['get', 'footprint'], true]}
                    layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                    paint={{
                      'line-color': '#38bdf8',
                      'line-width': 1.5,
                      'line-opacity': 0.7 * satelliteLayer.opacity,
                    }}
                  />
                  <Layer
                    type="line"
                    id={`atlas-${satelliteLayer.layerId}-track`}
                    filter={['==', ['get', 'track'], true]}
                    layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                    paint={{
                      'line-color': ['case', ['get', 'selected'], '#38bdf8', '#fbbf24'],
                      'line-width': [
                        'interpolate',
                        ['linear'],
                        ['zoom'],
                        2,
                        ['case', ['get', 'selected'], 2, 1],
                        8,
                        ['case', ['get', 'selected'], 3, 2],
                      ],
                      'line-opacity': [
                        'case',
                        ['get', 'selected'],
                        0.85 * satelliteLayer.opacity,
                        0.45 * satelliteLayer.opacity,
                      ],
                      'line-dasharray': [2, 2],
                    }}
                  />
                  <Layer
                    type="circle"
                    id={`atlas-${satelliteLayer.layerId}-dot`}
                    // Both clauses matter: a circle layer draws one circle per
                    // *vertex*, so without the footprint exclusion the ring
                    // would come out as a necklace of stray dots.
                    filter={[
                      'all',
                      ['!=', ['get', 'track'], true],
                      ['!=', ['get', 'footprint'], true],
                    ]}
                    paint={{
                      // A fresh train is a group like the stations are, and
                      // sizes between them and an anonymous object: two dozen
                      // 2 px dots would be a colour nobody ever sees.
                      'circle-radius': [
                        'interpolate',
                        ['linear'],
                        ['zoom'],
                        2,
                        [
                          'case',
                          ['get', 'selected'],
                          7,
                          ['get', 'station'],
                          5,
                          ['get', 'train'],
                          3,
                          2,
                        ],
                        8,
                        [
                          'case',
                          ['get', 'selected'],
                          11,
                          ['get', 'station'],
                          9,
                          ['get', 'train'],
                          6,
                          4,
                        ],
                      ],
                      'circle-color': ['get', 'color'],
                      'circle-stroke-width': [
                        'case',
                        ['get', 'selected'],
                        3,
                        ['get', 'station'],
                        2,
                        0,
                      ],
                      'circle-stroke-color': ['case', ['get', 'selected'], '#38bdf8', '#ffffff'],
                      'circle-opacity': satelliteLayer.opacity,
                      'circle-stroke-opacity': satelliteLayer.opacity,
                    }}
                  />
                  <Layer
                    type="symbol"
                    id={`atlas-${satelliteLayer.layerId}-label`}
                    filter={[
                      'all',
                      ['!=', ['get', 'track'], true],
                      ['!=', ['get', 'footprint'], true],
                      ['==', ['get', 'station'], true],
                    ]}
                    layout={{
                      'text-field': ['get', 'name'],
                      'text-font': ['Noto Sans Bold'],
                      'text-size': 12,
                      'text-offset': [0, 1.2],
                      'text-anchor': 'top',
                      'text-allow-overlap': false,
                    }}
                    paint={{
                      'text-color': '#f8fafc',
                      'text-halo-color': 'rgba(15,23,42,0.85)',
                      'text-halo-width': 1.2,
                      'text-opacity': satelliteLayer.opacity,
                    }}
                  />
                </GeoJSONSource>
              ) : null,
            )
          : null}
        {/* ATK speed cameras (web useSpeedCameraLayer's twin, same enforcement
          amber): fixed point cameras as dots, average-speed sections as lines
          with a white casing so they read over any road colour, names once
          zoomed in enough to be worth reading. This is the *map* layer — the
          spoken/visual warnings while navigating come from the pack's own
          camera tables (offlineNvdb) and work with no network. A tap on either
          opens the identify card (see useMapPress → SPEED_CAMERA_LAYER_IDS). */}
        {!inPip && speedCameras ? (
          <GeoJSONSource id="atlas-cameras" data={speedCameras.data}>
            <Layer
              type="line"
              id="atlas-cameras-section-casing"
              filter={['==', ['get', 'kind'], 'section']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': '#ffffff',
                'line-width': 7,
                'line-opacity': 0.85 * speedCameras.opacity,
              }}
            />
            <Layer
              type="line"
              id="atlas-cameras-section"
              filter={['==', ['get', 'kind'], 'section']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': '#d97706',
                'line-width': 4,
                'line-opacity': speedCameras.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-cameras-section-label"
              filter={['==', ['get', 'kind'], 'section']}
              minzoom={9}
              layout={{
                'symbol-placement': 'line',
                'text-field': ['coalesce', ['get', 'name'], tr('Average speed control')],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-offset': [0, 1],
              }}
              paint={{
                'text-color': '#8a4b04',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.4,
                'text-opacity': speedCameras.opacity,
              }}
            />
            <Layer
              type="circle"
              id="atlas-cameras-point"
              filter={['==', ['get', 'kind'], 'point']}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3.5, 10, 6, 14, 8],
                'circle-color': '#d97706',
                'circle-stroke-width': 2,
                'circle-stroke-color': '#ffffff',
                'circle-opacity': speedCameras.opacity,
                'circle-stroke-opacity': speedCameras.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-cameras-point-label"
              filter={['==', ['get', 'kind'], 'point']}
              minzoom={11}
              layout={{
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 11.5,
                'text-offset': [0, 1.1],
                'text-anchor': 'top',
                'text-optional': true,
              }}
              paint={{
                'text-color': '#8a4b04',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.4,
                'text-opacity': speedCameras.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && roadWeather ? (
          <GeoJSONSource id="atlas-road-weather" data={roadWeather.data}>
            <Layer
              type="circle"
              id="atlas-road-weather-dot"
              minzoom={6}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 4, 11, 7, 16, 10],
                'circle-color': ['get', 'markerColor'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
                'circle-opacity': roadWeather.opacity,
                'circle-stroke-opacity': roadWeather.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-road-weather-symbol"
              minzoom={6}
              layout={{
                'text-field': ['get', 'symbol'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 6, 9, 11, 12, 16, 15],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff', 'text-opacity': roadWeather.opacity }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Registered parking areas: a blue "P", like the web's useParkingAreasLayer.
            No local identify — the overlay is `identify: true`, so a tap goes to
            the backend, which adds each area's counts. */}
        {!inPip && parkingAreas ? (
          <GeoJSONSource id="atlas-parking-areas" data={parkingAreas.data}>
            <Layer
              type="circle"
              id="atlas-parking-areas-dot"
              minzoom={12}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 16, 9],
                'circle-color': '#2f62c8',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 1.5,
                'circle-opacity': parkingAreas.opacity,
                'circle-stroke-opacity': parkingAreas.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-parking-areas-p"
              minzoom={12}
              layout={{
                'text-field': 'P',
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9, 16, 13],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff', 'text-opacity': parkingAreas.opacity }}
            />
          </GeoJSONSource>
        ) : null}
        {/* NPRA road cameras: a dark lens, grey when Vegvesen reports it out of
            order — the same paint as the web's useRoadCamerasLayer. */}
        {!inPip && roadCameras ? (
          <GeoJSONSource id="atlas-road-cameras" data={roadCameras.data}>
            <Layer
              type="circle"
              id="atlas-road-cameras-body"
              minzoom={6}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 4, 11, 6.5, 16, 9],
                'circle-color': ['case', ['==', ['get', 'available'], false], '#8a9099', '#1d3f63'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 1.5,
                'circle-opacity': roadCameras.opacity,
                'circle-stroke-opacity': roadCameras.opacity,
              }}
            />
            <Layer
              type="circle"
              id="atlas-road-cameras-lens"
              minzoom={9}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 16, 3.5],
                'circle-color': '#ffffff',
                'circle-opacity': roadCameras.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Participating Entur realtime feeds, refreshed in the settled viewport. */}
        {!inPip && transitVehicles ? (
          <GeoJSONSource id="atlas-transit-vehicles" data={transitVehicles.data}>
            <Layer
              type="circle"
              id="atlas-transit-vehicles-dot"
              minzoom={8}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4, 12, 7, 16, 9],
                'circle-color': ['get', 'markerColor'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
                'circle-opacity': transitVehicles.opacity,
                'circle-stroke-opacity': transitVehicles.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-transit-vehicles-label"
              minzoom={10}
              layout={{
                'text-field': ['get', 'line'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 15, 12],
                'text-offset': [0, 1.35],
                'text-anchor': 'top',
                'text-optional': true,
              }}
              paint={{
                'text-color': '#172033',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
                'text-opacity': transitVehicles.opacity,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Live DATEX II closures, works and incidents. NPRA message text is
          shown verbatim by the tap card; marker colour/type is shared with web. */}
        {!inPip && traffic ? (
          <GeoJSONSource id="atlas-traffic" data={traffic.data}>
            <Layer
              type="circle"
              id="atlas-traffic-dot"
              minzoom={6}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 5, 11, 8, 16, 11],
                'circle-color': ['get', 'markerColor'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
                'circle-opacity': traffic.opacity,
                'circle-stroke-opacity': traffic.opacity,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-traffic-symbol"
              minzoom={6}
              layout={{
                'text-field': ['get', 'symbol'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 6, 10, 11, 14, 16, 17],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff', 'text-opacity': traffic.opacity }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && lakeOutline ? (
          <GeoJSONSource id="atlas-selected-lake" data={lakeOutline}>
            <Layer
              id="atlas-selected-lake"
              type="line"
              paint={{ 'line-color': '#067ca4', 'line-width': 2.5, 'line-opacity': 0.95 }}
            />
          </GeoJSONSource>
        ) : null}
        {/* The numbered "best spots in view" markers (FISH-HUNT-ENGINE.md § UX). The numbers come
        from the shared `spotsFeatureCollection`, not from this file: a marker and
        its row in the sheet are the same recommendation, and numbering them
        per-client would break the only link between the two halves of it. */}
        {!inPip && spots.length > 0 ? (
          <GeoJSONSource id="atlas-spots" data={spotsFeatureCollection(spots, selectedSpotId)}>
            <Layer
              type="fill"
              id="atlas-spots-area"
              filter={['==', ['get', 'kind'], 'area']}
              paint={{
                'fill-color': '#ffffff',
                'fill-opacity': ['case', ['get', 'selected'], 0.28, 0],
              }}
            />
            <Layer
              type="line"
              id="atlas-spots-area-edge"
              filter={['==', ['get', 'kind'], 'area']}
              paint={{
                'line-color': '#ffffff',
                'line-width': ['case', ['get', 'selected'], 3, 1.5],
                'line-opacity': ['case', ['get', 'selected'], 1, 0.75],
              }}
            />
            <Layer
              type="line"
              id="atlas-spots-lanes"
              filter={['==', ['get', 'kind'], 'lane']}
              paint={{
                'line-color': '#ffffff',
                'line-width': 2,
                'line-opacity': 0.72,
              }}
            />
            <Layer
              type="line"
              id="atlas-spots-aim"
              filter={['==', ['get', 'kind'], 'aim']}
              paint={{
                'line-color': '#f59e0b',
                'line-width': 3,
                'line-opacity': 0.95,
                'line-dasharray': [2, 1.5],
              }}
            />
            <Layer
              type="circle"
              id="atlas-spots-halo"
              filter={['==', ['get', 'kind'], 'spot']}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 13, 14, 18],
                'circle-color': '#ffffff',
                'circle-opacity': 0.9,
              }}
            />
            <Layer
              type="circle"
              id={SPOT_LAYER_ID}
              filter={['==', ['get', 'kind'], 'spot']}
              paint={{
                // The band's own colour, so a spot reads as the hot end of the
                // ramp it was found on.
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 10.5, 14, 15],
                'circle-color': ['get', 'color'],
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#ffffff',
              }}
            />
            <Layer
              type="symbol"
              id="atlas-spots-number"
              filter={['==', ['get', 'kind'], 'spot']}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 10, 12, 14, 15],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && poiResults.length > 0 ? (
          <GeoJSONSource
            ref={poiSourceRef}
            id="atlas-poi-results"
            data={poiResultsFeatureCollection(poiResults)}
            cluster
            clusterRadius={34}
            clusterMaxZoom={15}
            onPress={(event) => {
              const feature = event.nativeEvent.features[0];
              const clusterId = feature?.properties?.['cluster_id'];
              if (typeof clusterId !== 'number' || feature?.geometry.type !== 'Point') return;
              const coordinates = (feature.geometry as { coordinates: number[] }).coordinates;
              event.stopPropagation();
              void poiSourceRef.current?.getClusterExpansionZoom(clusterId).then((zoom) => {
                if (coordinates.length < 2) return;
                cameraRef.current?.easeTo({
                  center: [coordinates[0]!, coordinates[1]!],
                  zoom,
                  duration: 450,
                });
              });
            }}
          >
            <Layer
              type="circle"
              id="atlas-poi-results-cluster"
              filter={['has', 'point_count']}
              paint={{
                'circle-radius': ['step', ['get', 'point_count'], 17, 10, 21, 30, 25],
                'circle-color': '#0e7490',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2.5,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-poi-results-cluster-count"
              filter={['has', 'point_count']}
              layout={{
                'text-field': ['get', 'point_count_abbreviated'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-allow-overlap': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
            <Layer
              type="circle"
              id="atlas-poi-results-halo"
              filter={['!', ['has', 'point_count']]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 12, 14, 17],
                'circle-color': '#ffffff',
                'circle-opacity': 0.96,
              }}
            />
            <Layer
              type="circle"
              id="atlas-poi-results-disc"
              filter={['!', ['has', 'point_count']]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 9, 14, 14],
                'circle-color': '#0e7490',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 1.5,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-poi-results-number"
              filter={['!', ['has', 'point_count']]}
              layout={{
                // Shared readonly expression; MapLibre Native's prop type is
                // needlessly mutable even though it never mutates layouts.
                'icon-image': POI_ICON_IMAGE as never,
                'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.62, 14, 0.82],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'text-field': [
                  'case',
                  ['==', ['get', 'categoryId'], 'charging'],
                  ['get', 'marker'],
                  '',
                ],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10, 14, 13],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
            {/* One zoom before clustering stops: the icon carries what a place
                is, so the name may appear as soon as the pins separate, and a
                colliding label drops itself (`text-optional`). */}
            <Layer
              type="symbol"
              id="atlas-poi-results-name"
              filter={['!', ['has', 'point_count']]}
              minzoom={14}
              layout={{
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
                'text-anchor': 'top',
                'text-offset': [0, 1.5],
                'text-optional': true,
              }}
              paint={{
                'text-color': '#172033',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Leader lines from spread-apart results, in an unclustered source of their own:
            a LineString in the clustered one below aborts MapLibre Native. */}
        {!inPip && exploreResults.length > 0 ? (
          <GeoJSONSource id="atlas-explore-spider-legs" data={exploreLegs}>
            <Layer
              type="line"
              id="atlas-explore-results-spider-legs"
              minzoom={17}
              paint={{ 'line-color': '#64748b', 'line-width': 1.5, 'line-opacity': 0.8 }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && exploreResults.length > 0 ? (
          <GeoJSONSource
            ref={exploreSourceRef}
            id="atlas-explore-results"
            data={exploreMarkers}
            cluster
            clusterRadius={32}
            clusterMaxZoom={16}
            onPress={(event) => {
              const feature = event.nativeEvent.features[0];
              const clusterId = feature?.properties?.['cluster_id'];
              if (typeof clusterId !== 'number' || feature?.geometry.type !== 'Point') return;
              const coordinates = (feature.geometry as { coordinates: number[] }).coordinates;
              event.stopPropagation();
              void exploreSourceRef.current?.getClusterExpansionZoom(clusterId).then((zoom) => {
                if (coordinates.length < 2) return;
                cameraRef.current?.easeTo({
                  center: [coordinates[0]!, coordinates[1]!],
                  zoom,
                  duration: 450,
                });
              });
            }}
          >
            <Layer
              type="circle"
              id="atlas-explore-results-cluster"
              filter={['has', 'point_count']}
              paint={{
                'circle-radius': ['step', ['get', 'point_count'], 16, 5, 20, 12, 24],
                'circle-color': '#0e7490',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-explore-results-cluster-count"
              filter={['has', 'point_count']}
              layout={{
                'text-field': ['get', 'point_count_abbreviated'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
                'text-allow-overlap': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
            <Layer
              type="circle"
              id="atlas-explore-results-halo"
              filter={['!', ['has', 'point_count']]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 13, 14, 18],
                'circle-color': '#ffffff',
                'circle-opacity': 0.92,
              }}
            />
            <Layer
              type="circle"
              id={EXPLORE_RESULT_LAYER_ID}
              filter={['!', ['has', 'point_count']]}
              paint={{
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 10.5, 14, 15],
                'circle-color': '#0e7490',
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 1.5,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-explore-results-number"
              filter={['!', ['has', 'point_count']]}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 14],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Coverage of downloaded offline packs, so blank areas are explicable. */}
        {!inPip && packs.length > 0 ? (
          <GeoJSONSource id="atlas-pack-outlines" data={packOutlinesGeoJSON(packs)}>
            <Layer
              type="line"
              id="atlas-pack-outlines-line"
              paint={{
                'line-color': '#1a73e8',
                'line-width': 1.5,
                'line-opacity': 0.45,
                'line-dasharray': [2, 2],
              }}
            />
          </GeoJSONSource>
        ) : null}
        {!inPip && offlineRegionBbox ? (
          <GeoJSONSource
            id="atlas-offline-region-selection"
            data={selectedRegionGeoJSON(offlineRegionBbox)}
          >
            <Layer
              type="fill"
              id="atlas-offline-region-selection-fill"
              paint={{ 'fill-color': '#7c3aed', 'fill-opacity': 0.18 }}
            />
            <Layer
              type="line"
              id="atlas-offline-region-selection-line"
              paint={{ 'line-color': '#7c3aed', 'line-width': 3, 'line-dasharray': [2, 1] }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Collections' matches: a soft band along each track and a ring at each place,
            hidden ones included. A band because it is drawn from the track's digest, which
            follows the recording closely but not exactly — and under the recordings' own
            lines, so a match that is drawn stays readable. Always mounted, as below. */}
        <GeoJSONSource
          id="atlas-library-matches"
          data={inPip ? EMPTY_MATCHES : libraryMatches}
          onPress={(event) => {
            const props = event.nativeEvent.features[0]?.properties;
            const id: unknown = props?.['recordId'];
            if (typeof id !== 'string') return;
            event.stopPropagation();
            onPickLibraryMatch(props?.['kind'] === 'place' ? 'place' : 'track', id);
          }}
        >
          <Layer
            type="line"
            id="atlas-library-matches-line"
            filter={['==', ['get', 'kind'], 'track']}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#ec4899', 'line-width': 16, 'line-opacity': 0.4 }}
          />
          <Layer
            type="circle"
            id="atlas-library-matches-ring"
            filter={['==', ['get', 'kind'], 'place']}
            paint={{
              'circle-radius': 10,
              'circle-color': '#ec4899',
              'circle-opacity': 0.25,
              'circle-stroke-color': '#ec4899',
              'circle-stroke-width': 3,
            }}
          />
        </GeoJSONSource>
        {/* Saved/imported tracks (visible ones), drawn under the routes. Always
            mounted, emptied rather than unmounted: a source that mounts later
            lands on top of everything mounted before it, routes included. */}
        <GeoJSONSource
          id="atlas-tracks"
          data={
            inPip ||
            (nav.profile === 'car' && ['navigating', 'rerouting', 'paused'].includes(nav.phase))
              ? EMPTY_TRACKS
              : trackGeo
          }
          onPress={(event) => {
            if (planning || nav.phase !== 'idle') return;
            const ids = [
              ...new Set(
                event.nativeEvent.features
                  .map((feature) => feature.properties?.['trackId'])
                  .filter((id): id is string => typeof id === 'string'),
              ),
            ];
            if (ids.length === 0) return;
            event.stopPropagation();
            // Runs from home overlap street for street. Tapping where several
            // lie steps through them, so a buried one can still be picked.
            const current = selectedTrackId ? ids.indexOf(selectedTrackId) : -1;
            onSelectTrack(ids[(current + 1) % ids.length]!);
          }}
        >
          <Layer
            type="fill"
            id="atlas-track-areas-fill"
            filter={['==', ['get', 'featureKind'], 'area']}
            paint={{ 'fill-color': '#c2410c', 'fill-opacity': 0.16 }}
          />
          <Layer
            type="line"
            id="atlas-tracks-line"
            filter={['==', ['get', 'featureKind'], 'line']}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['case', ['==', ['get', 'recordKind'], 'area'], '#c2410c', '#2a78d6'],
              'line-width': 4,
              'line-opacity': 0.9,
            }}
          />
        </GeoJSONSource>
        {/* The selected track on a layer of its own, above every other track:
            colour alone left it buried under the runs drawn after it. Drawn
            from its full geometry, and drawn even while it is hidden — the
            user asked to see this one. Always mounted for the same reason as
            the tracks above it. */}
        <GeoJSONSource
          id="atlas-track-selected"
          data={!inPip && selectedTrackGeo ? selectedTrackGeo : EMPTY_TRACKS}
        >
          <Layer
            type="fill"
            id="atlas-track-selected-fill"
            filter={['==', ['get', 'featureKind'], 'area']}
            paint={{ 'fill-color': '#a855f7', 'fill-opacity': 0.25 }}
          />
          <Layer
            type="line"
            id="atlas-track-selected-casing"
            filter={['==', ['get', 'featureKind'], 'line']}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.95 }}
          />
          <Layer
            type="line"
            id="atlas-track-selected-line"
            filter={['==', ['get', 'featureKind'], 'line']}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#a855f7', 'line-width': 6 }}
          />
        </GeoJSONSource>
        {!inPip && nav.routeAlternatives.length > 0 ? (
          <GeoJSONSource
            id="atlas-nav-alternatives"
            data={navigationAlternativesGeoJSON(nav.routeAlternatives)}
          >
            <Layer
              type="line"
              id="atlas-nav-alternatives-casing"
              // Conditional sources can mount after the active route. Native
              // MapLibre otherwise puts this grey casing on top of the blue line.
              beforeId="atlas-route-casing"
              filter={['==', ['get', 'kind'], 'line']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 }}
            />
            <Layer
              type="line"
              id="atlas-nav-alternatives-line"
              beforeId="atlas-route-casing"
              filter={['==', ['get', 'kind'], 'line']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': '#7d8590', 'line-width': 5, 'line-opacity': 0.95 }}
            />
            <Layer
              type="symbol"
              id="atlas-nav-alternatives-label"
              filter={['==', ['get', 'kind'], 'label']}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 13,
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': '#374151',
                'text-halo-color': '#ffffff',
                'text-halo-width': 5,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {nav.routeCoords.length > 1 ? (
          <GeoJSONSource id="atlas-route" data={lineStringFeature(nav.routeCoords)}>
            {/* Keep the full active route solid blue so a gradient shader cannot
              erase individual E18 tiles while the car is still on the line. */}
            <Layer
              type="line"
              id="atlas-route-casing"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-width': inPip ? 7 : 11,
                'line-color': '#1557b0',
              }}
            />
            <Layer
              type="line"
              id="atlas-route-line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-width': inPip ? 4 : 7,
                'line-color': '#4285f4',
              }}
            />
          </GeoJSONSource>
        ) : null}
        {trailPoints.length > 1 ? (
          <GeoJSONSource id="atlas-route-trail" data={lineStringFeature(trailPoints)}>
            <Layer
              type="line"
              id="atlas-route-trail-casing"
              layout={{ 'line-cap': 'butt', 'line-join': 'round' }}
              paint={{ 'line-width': inPip ? 7 : 11, 'line-color': '#7d8590' }}
            />
            <Layer
              type="line"
              id="atlas-route-trail-line"
              layout={{ 'line-cap': 'butt', 'line-join': 'round' }}
              paint={{ 'line-width': inPip ? 4 : 7, 'line-color': '#aab2bd' }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Turn arrows over the route (web-style white-on-blue): every remaining
          maneuver gets a short arrow across the turn plus an oriented head, so
          the turn is visible on the map itself, not only in the banner. */}
        {!inPip && navArrows && navArrows.features.length > 0 ? (
          <GeoJSONSource id="atlas-nav-arrows" data={navArrows}>
            <Layer
              type="line"
              id="atlas-nav-arrows-casing"
              filter={[
                'all',
                ['==', ['get', 'kind'], 'body'],
                ['>', ['get', 'alongM'], traveledM - 10],
              ]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': '#16324f', 'line-width': 9, 'line-opacity': 0.9 }}
            />
            <Layer
              type="line"
              id="atlas-nav-arrows-line"
              filter={[
                'all',
                ['==', ['get', 'kind'], 'body'],
                ['>', ['get', 'alongM'], traveledM - 10],
              ]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': '#ffffff', 'line-width': 5 }}
            />
            {/* Arrowhead: the proven '›' glyph (see the plan-route chevrons)
              rotated from east-pointing to the tip's exit bearing. */}
            <Layer
              type="symbol"
              id="atlas-nav-arrows-head"
              filter={[
                'all',
                ['==', ['get', 'kind'], 'tip'],
                ['>', ['get', 'alongM'], traveledM - 10],
              ]}
              layout={{
                'text-field': '›',
                'text-font': ['Noto Sans Bold'],
                'text-size': 26,
                'text-rotate': ['-', ['get', 'bearingDeg'], 90],
                'text-rotation-alignment': 'map',
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': '#ffffff',
                'text-halo-color': '#16324f',
                'text-halo-width': 2,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Route choices before guidance starts: muted alternatives under the
          selected line; a tap on a grey line switches to it (App hit-tests
          NAV_PREVIEW_LAYER_IDS and calls nav.selectPreview). */}
        {!inPip && nav.phase === 'preview' && nav.previewPaths ? (
          <GeoJSONSource
            id="atlas-nav-preview"
            data={previewRoutesGeoJSON(nav.previewPaths, nav.previewIndex)}
          >
            <Layer
              type="line"
              id="atlas-nav-preview-alt"
              filter={['!', ['to-boolean', ['get', 'selected']]]}
              paint={{ 'line-color': '#8f8f9d', 'line-width': 5, 'line-opacity': 0.8 }}
            />
            <Layer
              type="line"
              id="atlas-nav-preview-sel"
              filter={['to-boolean', ['get', 'selected']]}
              paint={{ 'line-color': '#2b6cff', 'line-width': 6, 'line-opacity': 0.9 }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Planned route (route-planning panel): distinct colour from navigation. */}
        {!inPip && planning && planSections && !transitTrip ? (
          <GeoJSONSource id="atlas-plan" data={planSections}>
            <Layer
              type="line"
              id="atlas-plan-line"
              filter={['!', ['to-boolean', ['get', 'straight']]]}
              paint={{ 'line-color': '#7c3aed', 'line-width': 6, 'line-opacity': 0.85 }}
            />
            <Layer
              type="line"
              id="atlas-plan-straight"
              filter={['to-boolean', ['get', 'straight']]}
              paint={{
                'line-color': '#7c3aed',
                'line-width': 6,
                'line-opacity': 0.85,
                'line-dasharray': [2, 2],
              }}
            />
            {/* Travel-direction chevrons — the only cue to which way a round
              trip runs. keep-upright must stay off or right-to-left segments
              would flip the glyph and point it backwards. */}
            <Layer
              type="symbol"
              id="atlas-plan-arrows"
              filter={['!', ['to-boolean', ['get', 'straight']]]}
              layout={{
                'symbol-placement': 'line',
                'symbol-spacing': 80,
                'text-field': '›',
                'text-font': ['Noto Sans Bold'],
                'text-size': 20,
                'text-offset': [0, -0.12],
                'text-keep-upright': false,
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
          </GeoJSONSource>
        ) : null}
        {/* The selected public transport journey: rides in the line's own
          colour, walks dashed, boarding points ringed. Drawn instead of the
          planned road line, never alongside it. */}
        {!inPip && transitTrip ? (
          <>
            <GeoJSONSource id="atlas-transit" data={transitLegsGeoJSON(transitTrip)}>
              <Layer
                type="line"
                id="atlas-transit-walk"
                filter={['to-boolean', ['get', 'walk']]}
                paint={{
                  'line-color': '#5f6773',
                  'line-width': 4,
                  'line-opacity': 0.9,
                  'line-dasharray': [1, 1.6],
                }}
              />
              <Layer
                type="line"
                id="atlas-transit-ride"
                filter={['!', ['to-boolean', ['get', 'walk']]]}
                paint={{
                  'line-color': ['get', 'colour'],
                  'line-width': 6,
                  'line-opacity': 0.95,
                }}
              />
            </GeoJSONSource>
            <GeoJSONSource id="atlas-transit-stops" data={transitStopsGeoJSON(transitTrip)}>
              <Layer
                type="circle"
                id="atlas-transit-stop-dots"
                paint={{
                  'circle-radius': 5,
                  'circle-color': '#ffffff',
                  'circle-stroke-color': '#1a1a1a',
                  'circle-stroke-width': 2,
                }}
              />
            </GeoJSONSource>
          </>
        ) : null}
        {!inPip && nearbyStops ? (
          <NearbyStopLayers features={nearbyStops} onPickStop={onPickNearbyStop} />
        ) : null}
        {!inPip && serviceRoute ? (
          <ServiceRouteLayers features={serviceRoute.features} onSelectStop={onSelectServiceStop} />
        ) : null}
        {/* The measure tool's ruler and range rings, in a cyan distinct from the
          route purple and the enforcement amber. Mounted last of the sources so
          a measurement is always readable over whatever it is measuring, and
          filtered on the same `kind` properties the web tool uses — both scenes
          draw one `measureFeatures()` collection. */}
        {!inPip && measure ? (
          <GeoJSONSource id="atlas-measure" data={measure}>
            <Layer
              type="fill"
              id="atlas-measure-ring-fill"
              filter={['==', ['get', 'kind'], 'ring']}
              paint={{ 'fill-color': MEASURE_COLOR, 'fill-opacity': 0.08 }}
            />
            <Layer
              type="line"
              id="atlas-measure-ring-line"
              filter={['==', ['get', 'kind'], 'ring']}
              layout={{ 'line-join': 'round' }}
              paint={{
                'line-color': MEASURE_COLOR,
                'line-width': 1.8,
                'line-dasharray': [3, 2],
              }}
            />
            <Layer
              type="line"
              id="atlas-measure-path"
              filter={['==', ['get', 'kind'], 'path']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': MEASURE_COLOR, 'line-width': 3 }}
            />
            <Layer
              type="circle"
              id="atlas-measure-points"
              filter={['==', ['get', 'kind'], 'point']}
              paint={{
                'circle-radius': 5,
                'circle-color': '#ffffff',
                'circle-stroke-color': MEASURE_COLOR,
                'circle-stroke-width': 2.5,
              }}
            />
            <Layer
              type="symbol"
              id="atlas-measure-labels"
              filter={['==', ['get', 'kind'], 'label']}
              layout={{
                'text-field': ['get', 'text'],
                'text-font': ['Noto Sans Bold'],
                'text-size': 12.5,
                'text-offset': [0, -1.2],
                'text-anchor': 'bottom',
                // A measure tool must always show its numbers: nearby rings
                // (100/200 m) and dense vertices otherwise lose their labels
                // to symbol collision.
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{
                'text-color': MEASURE_COLOR,
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.6,
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Waypoints are draggable (long-press, then drag — MapLibre Native's
          annotation drag gesture); releasing re-routes through the new point.
          ViewAnnotation, not Marker: only annotations support native dragging. */}
        {!inPip && planning
          ? route.waypoints.map((w, i) => (
              <ViewAnnotation
                key={w.id}
                id={`waypoint-${w.id}`}
                lngLat={[w.pos.lng, w.pos.lat]}
                // Stands on its point: the route line is drawn over annotations, and a
                // centred one would lose its number under it.
                anchor="bottom"
                draggable
                onPress={() => {
                  setSelectedWaypointId(w.id);
                  setPointName(w.name ?? '');
                }}
                onDragStart={() => setSelectedWaypointId(null)}
                onDrag={(e) => {
                  const [lng, lat] = e.nativeEvent.lngLat;
                  route.previewWaypointMove(w.id, { lat, lng });
                }}
                onDragEnd={(e) => {
                  const [lng, lat] = e.nativeEvent.lngLat;
                  route.finishWaypointMove(w.id, { lat, lng });
                }}
              >
                <View style={styles.wpMarker} testID={`route-map-point-${i}`}>
                  {/* The panel's row and this pin must say the same thing, so
                    both read the one label function. */}
                  <Text style={styles.wpMarkerText}>
                    {route.profile === 'boat'
                      ? i + 1
                      : waypointLabel(i, route.roundTrip, route.waypoints.length)}
                  </Text>
                </View>
              </ViewAnnotation>
            ))
          : null}
        {!inPip && planning && selectedWaypoint && selectedWaypointIndex >= 0 ? (
          <ViewAnnotation
            id={`waypoint-actions-${selectedWaypoint.id}`}
            lngLat={[selectedWaypoint.pos.lng, selectedWaypoint.pos.lat]}
            anchor="bottom"
            offset={[0, -32]}
          >
            <View style={styles.wpActions}>
              <Text style={styles.wpActionsTitle}>
                {selectedWaypoint.name ??
                  tr('Point {selectedWaypointIndex}', {
                    selectedWaypointIndex: selectedWaypointIndex + 1,
                  })}
              </Text>
              <View style={styles.wpActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  testID="route-point-remove"
                  onPress={() => {
                    route.removeWaypoint(selectedWaypoint.id);
                    setSelectedWaypointId(null);
                  }}
                >
                  <Text style={styles.wpActionText}>{tr('Remove')}</Text>
                </Pressable>
                {selectedWaypointIndex > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    testID="route-point-start"
                    onPress={() => {
                      route.makeStart(selectedWaypoint.id);
                      setSelectedWaypointId(null);
                    }}
                  >
                    <Text style={styles.wpActionText}>{tr('Make start')}</Text>
                  </Pressable>
                ) : null}
                {selectedWaypointIndex < route.waypoints.length - 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    testID="route-point-finish"
                    onPress={() => {
                      route.makeFinish(selectedWaypoint.id);
                      setSelectedWaypointId(null);
                    }}
                  >
                    <Text style={styles.wpActionText}>{tr('Make finish')}</Text>
                  </Pressable>
                ) : null}
              </View>
              {!boatPlan &&
              !route.roundTrip &&
              selectedWaypointIndex < route.waypoints.length - 1 ? (
                <Pressable
                  accessibilityRole="button"
                  testID="route-point-straight"
                  onPress={() => {
                    route.setLegStraight(selectedWaypoint.id, !selectedWaypoint.straightAfter);
                    setSelectedWaypointId(null);
                  }}
                >
                  <Text style={styles.wpActionText}>
                    {selectedWaypoint.straightAfter
                      ? tr('Follow paths to next')
                      : tr('Straight line to next')}
                  </Text>
                </Pressable>
              ) : null}
              {!route.roundTrip &&
              selectedWaypoint.trackAfter &&
              selectedWaypointIndex < route.waypoints.length - 1 ? (
                <Pressable
                  accessibilityRole="button"
                  testID="route-point-reroute"
                  onPress={() => {
                    route.setLegStraight(selectedWaypoint.id, false);
                    setSelectedWaypointId(null);
                  }}
                >
                  <Text style={styles.wpActionText}>
                    {boatPlan ? tr('Straight leg to next') : tr('Route along paths to next')}
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.wpActionsRow}>
                <TextInput
                  style={styles.wpNameInput}
                  value={pointName}
                  onChangeText={setPointName}
                  placeholder={tr('Name it')}
                  testID="route-point-name"
                />
                <Pressable
                  accessibilityRole="button"
                  testID="route-point-name-save"
                  onPress={() => {
                    route.renameWaypoint(selectedWaypoint.id, pointName);
                    setSelectedWaypointId(null);
                  }}
                >
                  <Text style={styles.wpActionText}>{tr('Save')}</Text>
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                testID="route-point-close"
                onPress={() => setSelectedWaypointId(null)}
              >
                <Text style={styles.wpActionText}>{tr('Close')}</Text>
              </Pressable>
            </View>
          </ViewAnnotation>
        ) : null}
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: [initialView.center.lng, initialView.center.lat],
            zoom: initialView.zoom,
          }}
        />
        {!suppressPuck && locating ? (
          planning && route.profile !== 'car' ? (
            // Planning has no navigation session to draw Atlas's own facing
            // arrow. Use MapLibre Native's compass mode here: it listens to
            // device orientation in native code, rather than waiting for the
            // one-second GPS course carried by the JS UserLocation puck.
            <NativeUserLocation mode="heading" androidPreferredFramesPerSecond={30} />
          ) : (
            <UserLocation heading={following} animated />
          )
        ) : null}
        {/* The picked point (no navigation running; the flag is a pin layer
            below). Draggable (long-press + drag) so it can be fine-tuned. A
            ViewAnnotation renders to a bitmap that MapLibre draws itself, so
            it moves with the map; full-size on purpose, as a zoom-scaled view
            would need a fresh bitmap at every step. */}
        {!inPip && !nav.destination ? (
          destination && destination.showMapMarker !== false && !destinationIsPin ? (
            <ViewAnnotation
              id="destination-pin"
              lngLat={[destination.lng, destination.lat]}
              anchor="bottom"
              draggable
              onDragEnd={(e) => {
                const [lng, lat] = e.nativeEvent.lngLat;
                onDestinationMoved({ lat, lng });
              }}
            >
              <PlacePin color="#d33939" selected />
            </ViewAnnotation>
          ) : null
        ) : null}
        {/* A saved stand's own rose, so which way it faces is visible on the map
          that planned it. Deliberately dimmer and thinner than the live
          shortlist above: both are on screen while planning a new area with last
          season's stands visible, and a proposal being considered must not read
          as a decision already made. Geometry comes from the shared
          `savedStandFeatures` — the same builder the web map and the card use. */}
        {!inPip && savedStands.features.length > 0 ? (
          <GeoJSONSource id="atlas-saved-stands" data={savedStands}>
            <Layer
              type="line"
              id="atlas-saved-stands-lanes"
              filter={['==', ['get', 'kind'], 'lane']}
              paint={{ 'line-color': '#ffffff', 'line-width': 1.5, 'line-opacity': 0.4 }}
            />
            <Layer
              type="line"
              id="atlas-saved-stands-aim"
              filter={['==', ['get', 'kind'], 'aim']}
              paint={{
                'line-color': '#f59e0b',
                'line-width': 2,
                'line-opacity': 0.55,
                'line-dasharray': [2, 1.5],
              }}
            />
          </GeoJSONSource>
        ) : null}
        {/* Marker-like layers, kept on top of every overlay (topLayers.tsx).
          They are drawn by MapLibre itself rather than as Marker views, which
          MapLibre Native positions after it draws a frame — so the views slid
          against the map during a pan and settled when it stopped.

          Names under labelled pins: a symbol layer, because only a layer goes
          through MapLibre's collision pass, so a dense folder thins its names
          out zooming out instead of stacking them. Same layout as web. */}
        {!inPip && pinLabels.features.length > 0 ? (
          <GeoJSONSource id="atlas-pin-labels" data={pinLabels}>
            <TopLayer
              key={`atlas-pin-labels-${topGeneration}`}
              type="symbol"
              id="atlas-pin-labels"
              minzoom={PIN_LABEL_MINZOOM}
              layout={PIN_LABEL_LAYOUT}
              paint={PIN_LABEL_PAINT}
            />
          </GeoJSONSource>
        ) : null}
        {/* Via stops still ahead on a multi-stop trip and the offline-region
          corner being dragged out: plain dots, quieter than the pins. */}
        <GeoJSONSource id="atlas-marker-dots" data={markerDots}>
          <TopLayer
            key={`atlas-marker-dots-${topGeneration}`}
            type="circle"
            id="atlas-marker-dots"
            paint={{
              'circle-radius': ['get', 'radius'],
              'circle-color': ['get', 'color'],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 3,
              'circle-pitch-alignment': 'viewport',
            }}
          />
        </GeoJSONSource>
        {/* Saved places as colour-badged teardrop pins (web-parity look; the
          images come from pinImages.ts) and the navigation destination flag.
          Taps fall through to the map: App.onMapPress hit-tests the pins to
          open the destination card (Navigate / Edit). The selected pin and the
          flag sit in a second layer so they are never under another pin. */}
        <Images images={pinImages} />
        <GeoJSONSource id="atlas-place-pins" data={placePins}>
          <TopLayer
            key={`atlas-place-pins-${topGeneration}`}
            type="symbol"
            id="atlas-place-pins"
            filter={['==', ['get', 'rank'], 0]}
            layout={PIN_LAYOUT}
          />
          <TopLayer
            key={`atlas-place-pins-top-${topGeneration}`}
            type="symbol"
            id="atlas-place-pins-top"
            filter={['>', ['get', 'rank'], 0]}
            layout={PIN_TOP_LAYOUT}
          />
        </GeoJSONSource>
        {/* Map-anchored nav dot: the honest marker while the follow camera is
            paused or in overview. Directionless on purpose — the map carries
            whatever bearing the user left it at, so an arrow drawn here would
            be rotated twice and point at a road we aren't on. */}
        <GeoJSONSource id="atlas-nav-dot" data={navDotData}>
          <TopLayer
            key={`atlas-nav-dot-shadow-${topGeneration}`}
            type="circle"
            id="atlas-nav-dot-shadow"
            paint={{
              'circle-radius': inPip ? 8 : 11,
              'circle-color': '#000000',
              'circle-opacity': 0.22,
              'circle-blur': 0.6,
              'circle-translate': [0, 1.5],
              'circle-pitch-alignment': 'viewport',
            }}
          />
          <TopLayer
            key={`atlas-nav-dot-${topGeneration}`}
            type="circle"
            id="atlas-nav-dot"
            paint={{
              'circle-radius': inPip ? 5 : 7,
              'circle-color': '#1a73e8',
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': inPip ? 2 : 3,
              'circle-pitch-alignment': 'viewport',
            }}
          />
        </GeoJSONSource>
        {inPip ? null : <BoatLayers view={boat} />}
      </MapLibreMap>

      {/* Sits where the native bar used to: middle of the bottom edge, between
          the menu cluster and the locate button. Hidden during turn-by-turn —
          dead weight on a driving screen. */}
      {nav.phase === 'idle' ? (
        <ScaleBar
          lat={scaleAt.lat}
          zoom={scaleAt.zoom}
          bottom={
            boat.on ? boat.viewport.centredPadding.bottom + 14 : bottomInset + 88 + chromeLift
          }
          left={boat.on ? boat.viewport.map.left + 16 : side.left + 20}
          nautical={boat.on || route.profile === 'boat'}
        />
      ) : null}

      {/* Directly above App's locate button (bottom + 24, height 44), sharing
          its right edge — one bottom-right stack rather than a control that
          floats mid-map. The 3D switch is always there, so it takes the seat
          next to locate; the compass, which comes and goes, sits above it. */}
      {showIdleChrome ? (
        <Map3dToggle
          on={view3d}
          bottom={bottomInset + 78 + chromeLift}
          right={side.right + 12}
          onPress={onToggleView3d}
        />
      ) : null}
      {showIdleChrome && bearing !== 0 ? (
        <MapCompass
          bearing={bearing}
          bottom={bottomInset + 132 + chromeLift}
          right={side.right + 12}
          onPress={faceNorth}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1 },
  wpMarker: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  wpMarkerText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  wpActions: {
    minWidth: 190,
    maxWidth: 260,
    padding: 10,
    gap: 8,
    borderRadius: 10,
    backgroundColor: '#fff',
    elevation: 8,
  },
  wpActionsTitle: { color: '#20202a', fontWeight: '700' },
  wpActionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  wpActionText: { color: '#7048c9', fontWeight: '600', paddingVertical: 4 },
  wpNameInput: {
    flex: 1,
    minWidth: 100,
    borderBottomWidth: 1,
    borderColor: '#9a8abf',
    color: '#20202a',
    padding: 3,
  },
});

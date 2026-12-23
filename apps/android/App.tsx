import {
  alertsSummary,
  useStatusAlerts,
  libraryMatchFeatures,
  type LibraryMatches,
  garminCourseProfile,
  useBestSpots,
  useGarmin,
  useMapProfile,
  useMapProfilePreferences,
  useRegionPackJobs,
  useMapStyleEditor,
  useMeasure,
  routePlanState,
  useNavAddStop,
  useNavPrefs,
  useVehicleProfile,
  usePinLabels,
  useTransitPreferences,
  useNavProfileReturn,
  useNavResume,
  usePotential,
  useFishingLake,
  useRoutePlanPersistence,
  usePotentialExplain,
  usePotentialTarget,
  usePoiList,
  usePoiViewport,
  useLayerFilters,
  usePlanningAreas,
  useStandBoard,
  useSkyLayers,
  useThemeMode,
  useDaylight,
  usePersistedSetting,
  type FetchNearbyFn,
  type ExploreArea,
  type StandBoardRow,
  type PoiViewportFetch,
  type BestSpotsState,
  libraryTrackProfile,
} from '@atlas/app-hooks';
import {
  atlasRouteUrl,
  centredOn,
  clampExploreRadiusM,
  haversineM,
  locateTapZoom,
  DAYLIGHT_ID,
  MAP_3D_VIEW_SETTING,
  mapProfile,
  poiTilesUrl,
  HEIGHT_RESTRICTIONS_ID,
  PARKING_AREAS_ID,
  PUBLIC_TOILETS_ID,
  resolveInaturOffer,
  SATELLITES_ID,
  savedPlaceAt,
  visibleOnMap,
  STARLINK_ID,
  type BBox,
  type LatLng,
  type OverlayIdentifyGroup,
  type MapAppearance,
  type NearbyPlaceArticle,
  type PoiResult,
  type PoiTileResults,
  type SearchResult,
  type MainSearchResult,
  type SettingsSectionId,
} from '@atlas/core';
import {
  AURORA_FORECAST_ID,
  LIGHTNING_OBSERVATIONS_ID,
  weatherPointIdentify,
  weatherPointUrl,
  type WeatherPointSample,
} from '@atlas/conditions';
import { buildGpx, trackBounds, type TrackData } from '@atlas/gpx';
import { trainOf, type SatelliteOmm } from '@atlas/satellites';
import type { TrackRecord } from '@atlas/storage';
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import {
  isRoutingProfile,
  ROUTING_PROFILES,
  routePathToTrackData,
  trackLine,
  trackToRouteLegs,
  type RoutePath,
  type RoutingProfile,
} from '@atlas/routing';
import { transitTripBounds, type TransitTrip } from '@atlas/transit';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Appearance,
  Share,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { Pressable } from './src/ui/Pressable';
import {
  initialWindowMetrics,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import { DEFAULT_VIEW, MapScene } from './src/map/MapScene';
import { useBootCamera, type LinkPin } from './src/map/useBootCamera';
import { useMapPress } from './src/map/useMapPress';
import { useTransitCamera } from './src/map/useTransitCamera';
import { useSelectionCamera } from './src/map/useSelectionCamera';
import { useNearbyTransit } from './src/routing/useNearbyTransit';
import { TransitSheets } from './src/ui/NearbyTransit';
import { useHuntingFields } from './src/layers/useHuntingFields';
import { useVectorOverlay } from './src/layers/useVectorOverlay';
import { useIceObservations } from './src/layers/useIceObservations';
import { useLightning } from './src/layers/useLightning';
import { useSatellites } from './src/layers/useSatellites';
import { useSpeedCameras } from './src/layers/useSpeedCameras';
import { useTraffic } from './src/layers/useTraffic';
import { useRoadCameras } from './src/layers/useRoadCameras';
import { useRoadWeather } from './src/layers/useRoadWeather';
import { useWeatherLayers, useWeatherWarnings } from './src/layers/useWeatherLayers';
import { useAvalancheDanger } from './src/layers/useAvalancheDanger';
import { useTransitVehicles } from './src/layers/useTransitVehicles';
import { useOverlayLabels } from './src/layers/useOverlayLabels';
import { PotentialPill, potentialPillVisible } from './src/layers/PotentialPill';
import {
  useNavigationDiagnostics,
  useNavigationDiagnosticState,
} from './src/nav/useNavigationDiagnostics';
import { SpotsButton, SpotsSheet } from './src/ui/SpotsSheet';
import { ShoreButton, ShoreSheet } from './src/ui/ShoreSheet';
import { StandBoardButton, StandBoardSheet } from './src/ui/StandBoardSheet';
import {
  cellAt,
  cellId,
  cellsForBbox,
  spotPlaceDraft,
  type ShoreSpot,
  spotStandRecord,
  type PotentialSpot,
} from '@atlas/potential';
import { useOverlays } from './src/layers/useOverlays';
import { useMapStyle } from './src/map/useMapStyle';
import { useTileSource } from './src/map/useTileSource';
import type { LocalPack } from './src/regions/packs';
import { AddStopSheet, NavStopTapCard } from './src/nav/AddStopSheet';
import { NavResumeCard } from './src/nav/NavResumeCard';
import { NavBanner } from './src/nav/NavBanner';
import { NavChrome, useNavPuck } from './src/nav/NavChrome';
import { NavPipCard } from './src/nav/NavPipCard';
import { pipCardMetrics } from './src/nav/pipGuidance';
import { pipWindowSize } from './modules/pip';
import { navViewport } from './src/nav/navViewport';
import { RoutePreview } from './src/nav/RoutePreview';
import { useNavCamera } from './src/nav/useNavCamera';
import { useNavigation } from './src/nav/useNavigation';
import { useNavigationPip } from './src/nav/useNavigationPip';
import { useTunnelDim } from './src/nav/useTunnelDim';
import { withLocalSurfaces } from './src/regions/localSurfaces';
import { createPotentialResults, resultPack } from './src/regions/potentialResults';
import { requestPotentialPack, viewBbox } from './src/regions/potentialPack';
import { listLocalPacks } from './src/regions/packs';
import { useOfflinePrefs } from './src/regions/useOfflinePrefs';
import { usePackDownloads } from './src/regions/usePackDownloads';
import { useAutoPackUpdate, usePackFreshness } from './src/regions/usePackFreshness';
import { geoExplore } from './src/search/geoExplore';
import { SearchBar } from './src/search/SearchBar';
import { useServerOrigin } from './src/serverOrigin';
import { shareText } from './src/share';
import { useSync } from './src/sync/useSync';
import { useDirections } from './src/routing/useDirections';
import { useRoute } from './src/routing/useRoute';
import { useTransitPlan } from './src/routing/useTransit';
import { cancelTransitAlarms, scheduleTransitAlarms } from './modules/transitguidance';
import { AppSheets } from './src/ui/AppSheets';
import { DestinationCard, type DestinationTarget } from './src/ui/DestinationCard';
import { ExploreSheet } from './src/ui/ExploreSheet';
import { savedPlaceTarget, useDestination } from './src/ui/useDestination';
import { CloudOffIcon, CrosshairIcon } from './src/ui/icons';
import { useSideInsets } from './src/ui/insets';
import { theme } from './src/ui/theme';
import { MainMenuSheet } from './src/ui/MainMenuSheet';
import { MeasureSheet } from './src/ui/MeasureSheet';
import { MenuCluster } from './src/ui/MenuCluster';
import { MapActivityControls } from './src/ui/MapActivityControls';
import { WeatherDock } from './src/ui/WeatherDock';
import { POI_SHEET_PEEK, PoiListSheet } from './src/ui/PoiListSheet';
import { OfflineRegionDrawControls } from './src/ui/OfflineRegionDrawControls';
import {
  replacesMapChrome,
  usePrimarySurface,
  type FieldSheet,
  type PrimarySurfaceKind,
} from './src/ui/primarySurface';
import { PromptModal } from './src/ui/PromptModal';
import { RoutePanel } from './src/ui/RoutePanel';
import { TransitGuidance } from './src/ui/TransitGuidance';
import { ShareSheet, type ShareTarget } from './src/ui/ShareSheet';
import { SatellitePassSheet } from './src/ui/SatellitePassSheet';
import { TRACK_PROFILE_PEEK, TrackProfileSheet } from './src/ui/TrackProfileSheet';
import { WeatherSheet } from './src/ui/WeatherSheet';
import { UpdateNotices } from './src/update/UpdateNotices';
import { selectedTrackGeometry, useTrackGeometry } from './src/useTrackGeometry';
import { useUserData, type ImportOptions } from './src/useUserData';
import { useWeather } from './src/weather/useWeather';

/**
 * Fallback system-bar sizes (dp) used only when the measured safe-area inset is
 * 0 — a defence against Android edge-to-edge occasionally not delivering the
 * window insets to JS, which would otherwise leave our controls hidden under the
 * system navigation bar. A real gesture/3-button bar always reports a non-zero
 * inset, so these never over-pad a correctly-measured layout.
 */
const NAV_BAR_FALLBACK = 48;
const STATUS_BAR_FALLBACK = 28;

/** A picture-in-picture window has no system bars to clear. */
const NO_SIDE_INSETS = { left: 0, right: 0 };

/** Stable identity for "no shortlist", so a closed sheet never re-renders the scene. */
const EMPTY_SPOTS: readonly PotentialSpot[] = [];
const POTENTIAL_CONNECTION = { timeoutMs: 8_000 };

function AppInner() {
  const insets = useSafeAreaInsets();
  const bottomInset = insets.bottom || NAV_BAR_FALLBACK;
  const topInset = insets.top || STATUS_BAR_FALLBACK;
  // Landscape moves the system navigation bar to a side of the screen, so
  // edge-anchored chrome has to clear it there too (0 in portrait; each piece
  // of chrome reads the same insets for itself — see src/ui/insets.ts).
  const side = useSideInsets();
  const data = useUserData();
  const planningAreas = usePlanningAreas(data.tracks, data.getTrackData);
  const systemColorScheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const appearance = useThemeMode(data, systemColorScheme);
  const mapStyleEditor = useMapStyleEditor(data);
  useEffect(() => {
    Appearance.setColorScheme(appearance.mode === 'system' ? 'unspecified' : appearance.mode);
  }, [appearance.mode]);
  // Draw only effectively-visible places (own toggle on, no hiding folder). The
  // Favorites sheet still lists hidden ones so they can be shown again.
  const visiblePlaces = useMemo(
    () => visibleOnMap(data.places, data.collections),
    [data.places, data.collections],
  );
  // Names under the pins of folders and tags the user switched labels on for.
  const pinLabels = usePinLabels(data, visiblePlaces, data.collections);
  const sync = useSync(data.storage, data.refreshAll, data.places);
  const garmin = useGarmin(sync, data);
  const navDiagnostics = useNavigationDiagnostics(data, sync.email, sync.status);
  const nav = useNavigation();
  useNavigationDiagnosticState(nav);
  // The described vehicle shapes both the planned route and the driven one.
  const vehicle = useVehicleProfile(data);
  const route = useRoute(vehicle.vehicle);
  const transitPreferences = useTransitPreferences(data);
  const transit = useTransitPlan(route, transitPreferences.value);
  // Reveal the position puck once any planner action has obtained a fix. This
  // includes the automatic "Directions" origin, not only the idle locate
  // button, so walking-route planning can show the live native compass.
  const [showPuck, setShowPuck] = useState(false);
  const revealPuck = useCallback(() => setShowPuck(true), []);
  const directions = useDirections(route, revealPuck);
  // Geometry of the visible tracks, for the map's track line layer — tracks
  // follow their folders' eyes exactly as pins do.
  const visibleTracks = useMemo(
    () => visibleOnMap(data.tracks, data.collections),
    [data.tracks, data.collections],
  );
  const trackGeo = useTrackGeometry(data.storage, visibleTracks);
  // The active profile and quick overlay state are device-local; the preferred
  // switcher layout syncs and is shared by Settings and the one-tap controls.
  const profilePreferences = useMapProfilePreferences(data);
  const profiles = useMapProfile(data, profilePreferences.profiles);
  const overlaysCtl = useOverlays(
    data,
    profiles.profile.id,
    profilePreferences.preferredLayers(profiles.profile.id),
    profilePreferences.customizedLayers(profiles.profile.id),
  );
  // After `useOverlays`, because whether the basemap draws at all is part of the
  // same per-profile overlay state — the style is rebuilt when it changes, which
  // is the whole mechanism (there is no basemap layer left to hide).
  // The 3D view: extruded buildings (MapLibre Native has no terrain mesh).
  // Nothing to stand up without the basemap, so it is off with it, as on web.
  const view3dSetting = usePersistedSetting(data, MAP_3D_VIEW_SETTING);
  const view3d = view3dSetting.value && overlaysCtl.basemapOn;
  const setView3d = view3dSetting.setValue;
  const toggleView3d = useCallback(() => void setView3d((current) => !current), [setView3d]);
  const mapAppearance = useMemo<MapAppearance>(
    () => ({
      colorScheme: appearance.colorScheme,
      profile: profiles.profile.id,
      custom: mapStyleEditor.value,
      basemap: overlaysCtl.basemapOn,
      poi: overlaysCtl.poiOn,
      poiCategories: overlaysCtl.poiCategories,
      buildings3d: view3d,
    }),
    [
      view3d,
      appearance.colorScheme,
      profiles.profile.id,
      mapStyleEditor.value,
      overlaysCtl.basemapOn,
      overlaysCtl.poiOn,
      overlaysCtl.poiCategories,
    ],
  );
  const serverOrigin = useServerOrigin();
  const regionJobs = useRegionPackJobs(data, serverOrigin);

  const [packs, setPacks] = useState<LocalPack[]>([]);
  // The one sheet that owns the screen. Taps, links and finished requests all
  // go through this coordinator, so two can never be open together.
  const primary = usePrimarySurface();
  const { surface } = primary;
  const [exploreResults, setExploreResults] = useState<SearchResult[]>([]);
  const [exploreSelection, setExploreSelection] = useState<string | null>(null);
  /** Open Settings, optionally straight into one section; the sheet owns the drill-down after. */
  const { open: openSurface, close: closeSurface, clear: clearSurface } = primary;
  const openSettings = useCallback(
    (section: SettingsSectionId | null = null, fromMenu = false) =>
      openSurface({ kind: 'settings', section, fromMenu }),
    [openSurface],
  );
  const openVehicleSettings = useCallback(() => openSettings('navigation'), [openSettings]);
  // Data sources that failed twice in a row, carry a finding, or are near
  // their quota — badged on the menu so nobody has to open Settings to learn
  // a layer died. GET /api/status never probes an upstream, so polling is free.
  const statusAlerts = useStatusAlerts(serverOrigin, true);
  // What an open, narrowed Collections list marks on the map.
  const [libraryMatches, setLibraryMatches] = useState<LibraryMatches | null>(null);
  const libraryMatchGeo = useMemo(
    () => libraryMatchFeatures(libraryMatches, data.trackDigests),
    [libraryMatches, data.trackDigests],
  );
  // The track whose elevation profile is open, with the geometry the row tap
  // already loaded to frame it — one gesture, map *and* profile.
  const [trackProfile, setTrackProfile] = useState<{
    track: TrackRecord;
    data: TrackData | null;
  } | null>(null);
  const [satelliteSelection, setSatelliteSelection] = useState<{
    layerId: typeof SATELLITES_ID | typeof STARLINK_ID;
    noradId: number;
    observer: LatLng;
    observerSource: 'map' | 'location';
  } | null>(null);
  // Shared by the pass sheet and the footprint drawn on the map — see
  // SatellitePassSheet's minElevationDeg.
  const [satelliteMinElevation, setSatelliteMinElevation] = useState(10);
  const [satelliteLocating, setSatelliteLocating] = useState(false);
  const [satelliteLocationError, setSatelliteLocationError] = useState(false);
  // The measure / radius tool. While open it owns map taps — the same contract
  // web gives it — and its state is the shared useMeasure controller.
  const measure = useMeasure();
  // The ruler opens from the menu alone; Back returns there, like the menu's sheets.
  const backFromMeasure = () => {
    measure.setOpen(false);
    openSurface({ kind: 'menu' });
    return true;
  };
  const [navHeight, setNavHeight] = useState(0);
  const [offlineRegion, setOfflineRegion] = useState<{
    corner: LatLng | null;
    bbox: BBox | null;
  } | null>(null);
  const [pendingRegion, setPendingRegion] = useState<BBox | null>(null);
  // "Keep this area offline": the framed area of the switched-on
  // derived surface, waiting for a name, and whether one is being packed.
  const [keepArea, setKeepArea] = useState<{ layer: string; target: string; bbox: BBox } | null>(
    null,
  );
  const [keeping, setKeeping] = useState(false);
  // Point the weather & conditions sheet is showing (null = closed).
  const weatherTarget = surface?.kind === 'weather' ? surface.at : null;
  const weather = useWeather(weatherTarget);
  // Point whose share-format chooser is open (null = closed).
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  // Show the location puck once the user has asked to be located (also true
  // while navigating). Idle recentres are one-shot fly-tos, so tapping locate
  // never locks the camera and fights a pan.
  const cameraRef = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);

  // Bring a picked point into the map its card leaves open. `minZoom` is a
  // floor, never a target: with it, a place picked from a search or a list is
  // guaranteed to be readable; without it the zoom is left exactly where the
  // user set it (see pickOnMap — a long-press used to snap the whole map to z14
  // under the user's finger).
  const selectedRef = useRef<LatLng | null>(null);
  const selectionCamera = useSelectionCamera(
    cameraRef,
    mapRef,
    selectedRef,
    topInset,
    bottomInset,
    side,
  );
  const { focus: focusSelection, release: releaseSelection, onMapReady } = selectionCamera;
  const flyTo = useCallback(
    (p: LatLng, minZoom?: number) => focusSelection(p, { minZoom }),
    [focusSelection],
  );

  // Every picked point — map tap, long-press, search hit, favorite, link pin.
  const dest = useDestination(flyTo);
  selectedRef.current = dest.destination;
  const { pickPoint, pickQuiet } = dest;
  // Route planning owns the bottom of the screen and repurposes map taps to add
  // stops, so it can't share the screen with a destination card or search. A
  // place another app hands over still has to be seen: the plan steps aside,
  // unchanged, until that card or search is gone. Directions on the card adds
  // the place to the plan. Set even with no plan open yet, because the plan
  // saved on the device is restored after the link that launched the app.
  const [planAside, setPlanAside] = useState(false);
  const planning = route.active && !planAside;
  const linkShowing = surface !== null || dest.destination !== null;
  useEffect(() => {
    if (!linkShowing) setPlanAside(false);
  }, [linkShowing]);
  // A pin carried by a launch/deep link opens its card. The map starts at the
  // view of a link that launched the app, and moves only if the card covers the
  // pin; a link arriving later flies to its pin at the zoom it names.
  // A `geo:` hand-off may name its point ("Fars hytte"); the card then opens
  // under that name rather than under the coordinates.
  const onLinkPin = useCallback(
    (pin: LatLng, { label, zoom, withPlan }: LinkPin) => {
      // The card is what the link asked for; a sheet left open would cover it.
      clearSurface();
      setPlanAside(!withPlan);
      if (label) pickQuiet({ lat: pin.lat, lng: pin.lng, name: label, canSave: true });
      else pickPoint(pin, false);
      focusSelection(pin, zoom === undefined ? { launch: true } : { zoom });
    },
    [clearSurface, pickPoint, pickQuiet, focusSelection],
  );
  // Another app handed over an address instead of a position (a contact's
  // street address, a calendar location): open search on it, as if typed.
  const { clear: clearDestination } = dest;
  const { setOpen: setMeasuring } = measure;
  const onLinkQuery = useCallback(
    (query: string) => {
      // A card or the ruler would otherwise share the bottom of the screen with it.
      clearDestination();
      setMeasuring(false);
      setPlanAside(true);
      openSurface({ kind: 'search', query });
    },
    [clearDestination, setMeasuring, openSurface],
  );
  // With the weather sheet open, picking or dragging a pin re-aims the forecast.
  // Placing a pin somewhere is the user pointing at a place; leaving the sheet
  // describing the previous one is simply the wrong answer. Only while it is
  // open — this never opens the sheet by itself.
  // The saved place the card's spot already *is*, if any — the identity it was
  // picked with when it has one, otherwise the shared proximity match. Deciding
  // from `canSave` alone offered "Save pin" a second time when the user tapped
  // the POI rather than the pin they had saved on it, and made a duplicate; web
  // has keyed off `savedPlaceAt` since the card shipped.
  const savedAtDestination = useMemo(() => {
    const at = dest.destination;
    if (!at) return undefined;
    if (at.placeId) {
      const byId = data.places.find((place) => place.id === at.placeId);
      if (byId) return byId;
    }
    return savedPlaceAt(data.places, { lat: at.lat, lng: at.lng });
  }, [dest.destination, data.places]);
  const { aimWeather } = primary;
  const pickedLat = dest.destination?.lat;
  const pickedLng = dest.destination?.lng;
  useEffect(() => {
    if (pickedLat === undefined || pickedLng === undefined) return;
    aimWeather({ lat: pickedLat, lng: pickedLng });
  }, [pickedLat, pickedLng, aimWeather]);
  // Where the map opens, where it is now, and remembering that for next launch.
  const camera = useBootCamera(data, cameraRef, onLinkPin, onLinkQuery);
  const { initialView, viewRef, mapZoom, getBias } = camera;
  const mapReported = camera.mapViewport !== null;
  useEffect(() => {
    if (mapReported) onMapReady();
  }, [mapReported, onMapReady]);
  const currentExploreArea = useMemo<ExploreArea | null>(() => {
    if (!camera.mapViewport) return null;
    const center = {
      lat: (camera.mapViewport.bbox[1] + camera.mapViewport.bbox[3]) / 2,
      lng: (camera.mapViewport.bbox[0] + camera.mapViewport.bbox[2]) / 2,
    };
    return {
      center,
      radiusM: clampExploreRadiusM(
        haversineM(center, {
          lat: camera.mapViewport.bbox[3],
          lng: camera.mapViewport.bbox[2],
        }),
      ),
    };
  }, [camera.mapViewport]);
  const fetchPois = useCallback<PoiViewportFetch>(
    async ({ tiles, categories, signal }) => {
      const response = await fetch(poiTilesUrl(serverOrigin, tiles, categories), { signal });
      if (!response.ok) throw new Error(`POIs: HTTP ${response.status}`);
      return ((await response.json()) as { tiles: PoiTileResults[] }).tiles;
    },
    [serverOrigin],
  );
  // POI distance is ambient, not navigation state: one fix when the layer opens
  // and another when the user refreshes the list, so the numbers are as old as
  // the list they sit in and no watcher runs for a card nobody opened.
  //
  // It never asks for the permission itself. Turning a layer on is not where a
  // person expects a location prompt; the locate button and navigation are, and
  // once either has been granted this reads the fix they already produced. No
  // permission and no fix are the same ordinary outcome — the rows keep their
  // names and show no distance (the test AVD is always in that state).
  const [poiOrigin, setPoiOrigin] = useState<LatLng | null>(null);
  const readPoiOrigin = useCallback(async () => {
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) return;
      const cached = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
      const position =
        cached ??
        (await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]));
      if (position) {
        setPoiOrigin({ lat: position.coords.latitude, lng: position.coords.longitude });
      }
    } catch {
      // A missing provider or a timed-out fix both simply mean no distance.
    }
  }, []);
  useEffect(() => {
    if (overlaysCtl.poiOn) void readPoiOrigin();
  }, [overlaysCtl.poiOn, readPoiOrigin]);
  const viewportPois = usePoiViewport({
    active: overlaysCtl.poiOn,
    viewport: camera.mapViewport,
    categories: overlaysCtl.poiCategories,
    fetchPois,
  });
  // Refreshing the list is also the moment to re-ask where the user is.
  const refreshPoiList = useCallback(() => {
    void readPoiOrigin();
    viewportPois.refresh();
  }, [readPoiOrigin, viewportPois]);
  const poiList = usePoiList({
    active: overlaysCtl.poiOn,
    viewport: camera.mapViewport,
    categories: overlaysCtl.poiCategories,
    liveResults: viewportPois.results,
    loading: viewportPois.loading,
    liveRevision: viewportPois.revision,
    origin: poiOrigin,
    refreshLive: refreshPoiList,
  });
  // The half-built plan survives the app being killed in the background, and a
  // plan someone sent by link wins over it — the same hook, with the same
  // precedence, as the web app. It sits below useBootCamera because the
  // link is what that hook resolves, and until it has, the saved plan waits.
  useRoutePlanPersistence(route, data, camera.linkPlan);
  // Downloaded tiles win wherever a pack covers the view (Settings can force
  // server tiles); everything else — search, routing, weather — stays online-first.
  // Resolved here rather than beside the other pack state below, because the
  // overlay list is built from it: a derived surface is drawn from a pack too.
  const tiles = useTileSource(data, packs, camera.viewCenter);
  const overlayLabels = useOverlayLabels(overlaysCtl.overlays, camera.labelCell);
  const potentialVocabulary = overlaysCtl.derived?.meta.derived?.vocabulary;
  const potentialResults = useMemo(() => createPotentialResults(packs), [packs]);
  // Derived potential surfaces: prepare the cells under the viewport and
  // say what is happening while they build. `readyKey` rides into the raster
  // source id below, so a cell that lands appears without a pan.
  // The Fish & Hunt lists take turns in one slot. Not a primary surface: a list
  // keeps its place while the menu or Layers is up, and beside a picked card.
  const [fieldSheet, setFieldSheet] = useState<FieldSheet | null>(null);
  const spotsOpen = fieldSheet === 'spots';
  const shoreOpen = fieldSheet === 'shore';
  const standBoardOpen = fieldSheet === 'stands';
  const closeFieldSheet = useCallback(
    (sheet: FieldSheet) => setFieldSheet((current) => (current === sheet ? null : current)),
    [],
  );
  const shoreAvailable = profiles.profile.id === 'fishhunt';
  useEffect(() => {
    if (!shoreAvailable) closeFieldSheet('shore');
  }, [shoreAvailable, closeFieldSheet]);
  const preparation = usePotential(
    serverOrigin,
    overlaysCtl.derived,
    camera.mapViewport,
    potentialVocabulary,
    POTENTIAL_CONNECTION,
  );
  const fishingLake = useFishingLake(serverOrigin, overlaysCtl.derived, camera.mapViewport, {
    enabled: spotsOpen,
    paused: preparation.status === 'paused',
    connection: POTENTIAL_CONNECTION,
  });
  const surfaceReadyKey = [preparation.readyKey, fishingLake.readyKey].filter(Boolean).join('-');
  const selectedLayer = overlaysCtl.derived;
  const view = camera.mapViewport;
  const keptOffline = Boolean(
    selectedLayer &&
    camera.viewCenter &&
    resultPack(
      packs,
      selectedLayer.layer,
      selectedLayer.target,
      cellId(cellAt(camera.viewCenter.lat, camera.viewCenter.lng)),
    ),
  );
  const coveredView =
    selectedLayer &&
    view &&
    keptOffline &&
    cellsForBbox(view.bbox).every((cell) =>
      resultPack(packs, selectedLayer.layer, selectedLayer.target, cellId(cell)),
    );
  const potential =
    preparation.status === 'connection' && coveredView
      ? { ...preparation, status: 'ready' as const, message: null }
      : preparation;
  const overlays = useMemo(
    () =>
      // …and a surface the user kept offline is then pointed at the
      // pack's own tiles instead of the derive service.
      withLocalSurfaces(
        overlaysCtl.overlays.map((overlay) =>
          overlay.meta.derived && surfaceReadyKey
            ? { ...overlay, sourceId: `${overlay.sourceId}--${surfaceReadyKey}` }
            : overlay,
        ),
        packs,
        camera.viewCenter,
        tiles.preferOnline,
      ),
    [overlaysCtl.overlays, surfaceReadyKey, packs, camera.viewCenter, tiles.preferOnline],
  );
  // The Statskog jaktfelt vector overlay's coverage (one GeoJSON fetch), drawn
  // by MapScene while the overlay is on — the Fish & Hunt signature layer.
  // "Why is this water good?" for the point the card is describing. The derived
  // layers are not identify-capable overlays — a tap is answered with reasoning
  // rather than upstream attributes — so this lands on the card directly.
  const potentialExplain = usePotentialExplain(
    serverOrigin,
    overlaysCtl.derived,
    pickedLat === undefined || pickedLng === undefined ? null : { lat: pickedLat, lng: pickedLng },
    { connection: POTENTIAL_CONNECTION, cache: potentialResults.explain },
  );
  // The Fish & Hunt sub-profile: which animal the derived surface is tuned for,
  // and the one-tap way to change it. Also the source of the target's *name*,
  // which the spots sheet and a saved spot both label themselves with.
  const potentialTargets = usePotentialTarget(overlaysCtl);
  const potentialTargetLabel = potentialTargets.active?.label;
  // The other half of that idea, for every layer the quarry switch does not own:
  // the chips of whatever is currently drawn, reachable from the map. What makes
  // Curiosities readable — every register in it is a filtered register.
  const layerFilters = useLayerFilters(overlaysCtl);
  // The shortlist a derived surface turns into a plan. Opened by
  // hand: it is a real request against the derive service and the router, not a
  // legend that could just appear.
  const [spotReview, setSpotReview] = useState<BestSpotsState | null>(null);
  const spotLayer = overlaysCtl.derived?.layer;
  const spotTarget = overlaysCtl.derived?.target;
  useEffect(() => setSpotReview(null), [spotLayer, spotTarget]);
  useEffect(() => {
    if (!overlaysCtl.derived) closeFieldSheet('spots');
  }, [overlaysCtl.derived, closeFieldSheet]);
  const keptShortlist = spotsOpen ? spotReview : null;
  const spotsBlocked = potential.status === 'zoom-in' || potential.status === 'outside';
  const liveSpots = useBestSpots(serverOrigin, overlaysCtl.derived, fishingLake.view, {
    enabled:
      spotsOpen &&
      !keptShortlist &&
      (!spotsBlocked || Boolean(fishingLake.lake && !fishingLake.inViewOnly)),
    readyKey: surfaceReadyKey,
    vocabulary: potentialVocabulary,
    areas: planningAreas,
    lake: fishingLake.lake,
    connection: POTENTIAL_CONNECTION,
    cache: potentialResults.spots,
  });
  const bestSpots = useMemo(
    () =>
      keptShortlist
        ? {
            ...keptShortlist,
            refresh: () => {
              setSpotReview(null);
              liveSpots.refresh();
            },
          }
        : liveSpots,
    [keptShortlist, liveSpots],
  );
  const rankedSpotId = dest.destination?.rankedSpotId;
  const rankedSpotIndex = keptShortlist?.spots.findIndex((spot) => spot.id === rankedSpotId) ?? -1;
  // The other half of a hunting season: not "where should I sit" but "which of
  // the stands I already have is on tonight". Opened by hand for the same reason
  // the shortlist is — it reads a forecast per stand.
  const standBoard = useStandBoard(serverOrigin, data.places, {
    enabled: standBoardOpen,
    near: camera.mapViewport
      ? {
          lat: (camera.mapViewport.bbox[1] + camera.mapViewport.bbox[3]) / 2,
          lng: (camera.mapViewport.bbox[0] + camera.mapViewport.bbox[2]) / 2,
        }
      : null,
  });
  // "Keep this area offline". Offered only for a derived surface
  // that is switched on and has a settled viewport, because what it keeps is
  // the area on screen — and it reports "kept" instead once a downloaded pack
  // already carries this ground, since a second copy is never what was wanted.
  const keepOfflineControls = useMemo(() => {
    const derived = overlaysCtl.derived;
    const view = camera.mapViewport;
    if (!derived || !view) return undefined;
    return {
      busy: keeping,
      kept: Boolean(coveredView),
      onKeep: () => {
        // The sheet covers the map it is about to pack; close it so the naming
        // prompt sits over the area being kept.
        closeSurface('layers');
        setKeepArea({ layer: derived.layer, target: derived.target, bbox: viewBbox(view.bbox) });
      },
    };
  }, [overlaysCtl.derived, camera.mapViewport, keeping, coveredView, closeSurface]);
  const huntingFields = useHuntingFields(overlays, serverOrigin);
  const publicToilets = useVectorOverlay(overlays, serverOrigin, PUBLIC_TOILETS_ID);
  const heightRestrictions = useVectorOverlay(overlays, serverOrigin, HEIGHT_RESTRICTIONS_ID);
  const iceObservations = useIceObservations(overlays, serverOrigin, camera.mapViewport);
  const lightningOn = overlays.some((overlay) => overlay.meta.id === LIGHTNING_OBSERVATIONS_ID);
  const auroraOn = overlays.some((overlay) => overlay.meta.id === AURORA_FORECAST_ID);
  const skyLayers = useSkyLayers(serverOrigin, auroraOn);
  const lightning = useLightning(
    overlays,
    serverOrigin,
    camera.mapViewport,
    skyLayers.lightning.window,
  );
  // The horizon circle is drawn against whatever point the sheet is predicting
  // for, so switching to "map centre" moves the disc with it.
  const satelliteFootprint = useMemo(
    () =>
      satelliteSelection
        ? { minElevationDeg: satelliteMinElevation, observer: satelliteSelection.observer }
        : null,
    [satelliteSelection, satelliteMinElevation],
  );
  const satellites = useSatellites(
    overlays,
    serverOrigin,
    SATELLITES_ID,
    satelliteSelection?.layerId === SATELLITES_ID ? satelliteSelection.noradId : null,
    satelliteSelection?.layerId === SATELLITES_ID ? satelliteFootprint : null,
  );
  const starlink = useSatellites(
    overlays,
    serverOrigin,
    STARLINK_ID,
    satelliteSelection?.layerId === STARLINK_ID ? satelliteSelection.noradId : null,
    satelliteSelection?.layerId === STARLINK_ID ? satelliteFootprint : null,
  );
  const satelliteElements = satellites.elements;
  const starlinkElements = starlink.elements;
  const selectedSatellite = useMemo<SatelliteOmm | null>(() => {
    if (!satelliteSelection) return null;
    const { layerId, noradId } = satelliteSelection;
    const elements = layerId === SATELLITES_ID ? satelliteElements : starlinkElements;
    return elements.find((element) => element.NORAD_CAT_ID === noradId) ?? null;
  }, [satelliteSelection, satelliteElements, starlinkElements]);
  useEffect(() => {
    if (!satelliteSelection) return;
    const source = satelliteSelection.layerId === SATELLITES_ID ? satellites : starlink;
    if (!source.active || (source.status === 'ready' && !selectedSatellite)) {
      setSatelliteSelection(null);
    }
  }, [satelliteSelection, satellites, starlink, selectedSatellite]);
  // The ATK speed cameras as a map layer (the Drive signature overlay). The
  // *guidance* warnings are a separate, offline-first path (offlineNvdb) — this
  // is only the drawn layer.
  const speedCameras = useSpeedCameras(overlays, serverOrigin);
  const traffic = useTraffic(overlays, serverOrigin);
  const roadWeather = useRoadWeather(overlays, serverOrigin);
  const roadCameras = useRoadCameras(overlays, serverOrigin);
  const parkingAreas = useVectorOverlay(overlays, serverOrigin, PARKING_AREAS_ID);
  // Weather layers: a field's timeline, grid labels and the dock that appears
  // while one is on, plus MET's warnings — the same catalog rows as the web.
  const weatherLayers = useWeatherLayers(overlays, serverOrigin, camera.mapViewport);
  const weatherWarnings = useWeatherWarnings(overlays, serverOrigin);
  const avalancheDanger = useAvalancheDanger(overlays, serverOrigin);
  const weatherTitle = overlays.find((overlay) => overlay.meta.weather)?.meta.title ?? '';
  // Day & night: computed on the device, so there is nothing to fetch — the
  // shared hook hands over the geometry for the instant on the timeline.
  const daylightOverlay = overlays.find((overlay) => overlay.meta.id === DAYLIGHT_ID);
  const daylight = useDaylight(Boolean(daylightOverlay));
  const daylightLayer = useMemo(
    () =>
      daylightOverlay && daylight.features
        ? {
            data: daylight.features as unknown as GeoJSON.FeatureCollection,
            opacity: daylightOverlay.opacity,
          }
        : null,
    [daylightOverlay, daylight.features],
  );
  const timeDockOn = Boolean(weatherLayers.maps.layerId) || lightningOn || auroraOn || daylight.on;
  const mapDockOn = timeDockOn || overlaysCtl.poiOn;
  const [weatherDockHeight, setWeatherDockHeight] = useState(0);
  const weatherMapsRef = useRef(weatherLayers.maps);
  weatherMapsRef.current = weatherLayers.maps;
  // With a weather map up, a tap asks what the weather is there, at the time shown.
  const weatherAtTap = useCallback(
    async (at: LatLng) => {
      const { layerId, frame } = weatherMapsRef.current;
      if (!layerId || !frame) return [];
      const res = await fetch(weatherPointUrl(serverOrigin, at, Date.parse(frame.time)));
      if (!res.ok) return [];
      const group = weatherPointIdentify((await res.json()) as WeatherPointSample, layerId);
      return group ? [group] : [];
    },
    [serverOrigin],
  );
  const transitVehicles = useTransitVehicles(overlays, serverOrigin, camera.mapViewport);

  // While a trip is active the nav banner owns the top of the screen, so drop
  // the search bar + button column below its measured height (issue: the banner
  // was covering both). `following` also turns the map course-up (issue: no map
  // orientation while travelling).
  const navActive = nav.phase !== 'idle';
  // Departures around the place whose card is open; their stops, or one's route, on the map.
  const nearbyTransit = useNearbyTransit(planning || navActive ? null : dest.destination);
  const transitInsets = {
    top: topInset,
    bottom: bottomInset,
    side,
    dockWidth: selectionCamera.dockWidth,
  };
  const serviceCamera = useTransitCamera(
    cameraRef,
    viewRef,
    nearbyTransit.route,
    nearbyTransit.placeKey,
    transitInsets,
  );
  // After the route's: when both close at once, the last to put the camera back is the
  // one that was opened first.
  const stopsCamera = useTransitCamera(
    cameraRef,
    viewRef,
    nearbyTransit.stops,
    nearbyTransit.placeKey,
    transitInsets,
    nearbyTransit.view === 'route',
  );
  // Its sheets stand in front of the card, so a tap past them must not swap the place under it.
  const transitCoversCard = nearbyTransit.view !== 'card';
  const guiding = nav.phase === 'navigating' || nav.phase === 'rerouting';
  const following = nav.phase === 'exploring' || guiding;
  const win = useWindowDimensions();
  // Leaving Atlas mid-trip shrinks it into a floating mini window instead of
  // hiding guidance. That window is its own tiny screen: no system bars, no
  // guidance rail, and only the compact card at the bottom to keep clear of.
  const pip = useNavigationPip(nav, data);
  const inPip = pip.inPictureInPicture;
  // Android's configuration stays in dp when React Native briefly reports the
  // physical PiP task bounds. Both camera and card must use the same real size.
  const compactWin = inPip ? pipWindowSize(win) : win;
  const viewport = useMemo(
    () =>
      inPip
        ? navViewport(
            compactWin.width,
            compactWin.height,
            NO_SIDE_INSETS,
            0,
            // Keep the puck clear of the guidance strip, whose height is the
            // window's own (NavPipCard scales with the size the user gave it).
            pipCardMetrics(compactWin.width, compactWin.height).height,
            true,
          )
        : navViewport(win.width, win.height, side, topInset, bottomInset),
    [
      win.width,
      win.height,
      compactWin.width,
      compactWin.height,
      side,
      topInset,
      bottomInset,
      inPip,
    ],
  );
  const landscape = viewport.landscape;
  // Mute and map orientation survive across trips (device-local, web parity).
  const navPrefs = useNavPrefs(data, nav);
  // A trip that died with the process — killed foreground service, crash, a
  // cold start after too long away — is offered back on the next launch.
  const navResume = useNavResume(data, {
    phase: nav.phase,
    destination: nav.destination,
    viaPoints: nav.viaPoints,
    viasPassed: nav.state?.viasPassed ?? 0,
    profile: nav.profile,
    preferences: nav.preferences,
    remainingM: nav.state?.distanceRemainingM ?? null,
    tripProgress: nav.tripProgress,
    followLine: nav.followLine,
    resume: nav.resume,
  });
  // Guidance borrows the map profile for its route mode (a drive from Hike draws
  // road-first, plain Walk uses Explore) and gives it back when the trip ends.
  useNavProfileReturn(data, {
    activity: nav.activity,
    routingProfile: nav.profile,
    profileId: profiles.profile.id,
    resumeOffered: navResume.resumable !== null,
    setProfile: profiles.setProfile,
  });
  // The follow camera uses the same responsive viewport as the visible puck:
  // centred in portrait, or in the unobstructed right pane in landscape.
  const navCam = useNavCamera(cameraRef, nav, navPrefs.followMode, viewport, inPip ? 0 : navHeight);
  const { onUserGesture: onNavCameraGesture } = navCam;
  const onMapGesture = useCallback(() => {
    onNavCameraGesture();
    releaseSelection();
    // While reviewing a spot, keep its original list through camera moves.
    // Once back in the list, panning asks for results in the new view.
    if (keptShortlist && rankedSpotIndex < 0) setSpotReview(null);
  }, [onNavCameraGesture, releaseSelection, keptShortlist, rankedSpotIndex]);
  // Shrinking into the mini window re-engages the follow camera. A map left
  // panned aside or in route overview would otherwise fold into a floating
  // window that never moves — the one thing that window exists to show — and
  // at that size there is no re-centre control to get it back.
  const { resumeFollow } = navCam;
  useEffect(() => {
    if (inPip) resumeFollow();
  }, [inPip, resumeFollow]);
  const navPuck = useNavPuck(nav, navCam, navPrefs.followMode, viewport);
  const tunnelDim = useTunnelDim(nav.state?.fix, nav.state?.tunnel != null);
  // Category candidates via the online explore endpoint with the downloaded
  // pack index as fallback (geoExplore) — shared by the mid-drive "add a stop"
  // panel (what is still ahead) and the planner's "stops along route" browse
  // (the whole route). Both sets of rules live in @atlas/app-hooks.
  const fetchNearbyStops = useCallback<FetchNearbyFn>(
    async (category, center, radiusM) =>
      (await geoExplore(packs, category, center, radiusM)).results,
    [packs],
  );
  const navAddStop = useNavAddStop({ nav, fetchNearby: fetchNearbyStops });
  // Route-choice preview: the choice card owns the bottom of the screen and
  // map taps switch between the drawn choices (no banner at the top).
  const previewing = nav.phase === 'preview';
  const attributionPosition =
    navActive && !previewing
      ? landscape
        ? { top: topInset + 8, left: viewport.mapLeft + 8 }
        : { top: topInset + navHeight + 20, left: side.left + 8 }
      : { top: topInset + 8, left: side.left + 8 };
  // A bottom sheet owns the lower screen while open. Hide the idle map chrome
  // below it instead of letting later-rendered buttons float over its content.
  const idleSheetOpen =
    replacesMapChrome(surface) ||
    measure.open ||
    dest.destination !== null ||
    satelliteSelection !== null ||
    offlineRegion !== null;
  // Landscape is short, so several pieces of chrome move into the leading
  // guidance rail and route fits get a narrower bottom pad.

  // Mid-trip taps must not fly the camera away from the follow view — the
  // card opens where the puck already is. Idle, the point is panned clear of
  // the card at the zoom the user is already on (pickOnMap).
  const pickPressTarget = useCallback(
    (target: DestinationTarget) => {
      setSatelliteSelection(null);
      if (guiding) dest.pickQuiet(target);
      else if (nav.phase !== 'exploring') dest.pickOnMap(target);
    },
    [guiding, nav.phase, dest],
  );
  // Picking a spot — from the sheet or from its marker — opens the *same* card
  // a tap on the water opens, so the reasoning and Save are the ones the user
  // already knows. The number rides in the title so card and list agree about
  // which spot this is.
  const { pickOnMap } = dest;
  const onPickSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      setSpotReview((current) => current ?? bestSpots);
      pickOnMap({
        lat: spot.position.lat,
        lng: spot.position.lng,
        name: `${spot.stand ? 'Stand' : 'Spot'} ${index + 1}`,
        detail: spot.stand ? spot.reason : spot.bandLabel,
        canSave: true,
        rankedSpotId: spot.id,
      });
    },
    [bestSpots, pickOnMap],
  );
  const rankedSpotPager =
    keptShortlist && rankedSpotIndex >= 0
      ? {
          spot: keptShortlist.spots[rankedSpotIndex]!,
          saved: keptShortlist.saved ?? false,
          onList: dest.clear,
          onPrevious:
            rankedSpotIndex > 0
              ? () => onPickSpot(keptShortlist.spots[rankedSpotIndex - 1]!, rankedSpotIndex - 1)
              : undefined,
          onNext:
            rankedSpotIndex + 1 < keptShortlist.spots.length
              ? () => onPickSpot(keptShortlist.spots[rankedSpotIndex + 1]!, rankedSpotIndex + 1)
              : undefined,
        }
      : undefined;
  // A board row opens the *saved place*, not a copy of it: the card at those
  // coordinates is the one carrying the stand block, the rose and the notes.
  const onPickStand = useCallback(
    (row: StandBoardRow) => {
      pickOnMap({
        lat: row.position.lat,
        lng: row.position.lng,
        name: row.name,
        detail: 'Stand',
        canSave: true,
      });
    },
    [pickOnMap],
  );
  const onPickShore = useCallback(
    (spot: ShoreSpot) => {
      closeFieldSheet('shore');
      pickQuiet({
        lat: spot.position.lat,
        lng: spot.position.lng,
        name: spot.name,
        detail: spot.setting,
        canSave: true,
      });
      flyTo(spot.position, 15);
    },
    [closeFieldSheet, flyTo, pickQuiet],
  );
  const onPickSpotById = useCallback(
    (id: string) => {
      const index = bestSpots.spots.findIndex((candidate) => candidate.id === id);
      const spot = bestSpots.spots[index];
      if (spot) onPickSpot(spot, index);
    },
    [bestSpots.spots, onPickSpot],
  );
  const onPickPoi = useCallback(
    (result: PoiResult) => {
      pickOnMap({
        lat: result.position.lat,
        lng: result.position.lng,
        name: result.name,
        detail: result.category,
        kind: result.category,
        poiCategoryId: result.categoryId,
        address: result.address,
        phone: result.phone,
        openingHours: result.openingHours,
        website: result.website,
        osmUrl: result.osmUrl,
        canSave: true,
        showMapMarker: false,
      });
    },
    [pickOnMap],
  );
  const onPickExplore = useCallback(
    (result: SearchResult) => {
      setExploreSelection(
        `${result.name}/${result.position.lat.toFixed(6)}/${result.position.lng.toFixed(6)}`,
      );
      closeSurface('explore');
      dest.pickResult(result);
    },
    [closeSurface, dest],
  );
  useEffect(() => {
    if (!exploreSelection) return;
    const destinationKey = dest.destination?.name
      ? `${dest.destination.name}/${dest.destination.lat.toFixed(6)}/${dest.destination.lng.toFixed(6)}`
      : null;
    if (destinationKey === exploreSelection) return;
    setExploreSelection(null);
    setExploreResults([]);
  }, [dest.destination, exploreSelection]);
  // A link can replace Explore without its own close button being pressed; its
  // pins go with it, unless a picked result is still being shown.
  const exploring = surface?.kind === 'explore';
  useEffect(() => {
    if (!exploring && !exploreSelection) {
      setExploreResults((current) => (current.length > 0 ? [] : current));
    }
  }, [exploring, exploreSelection]);
  // A spot saved from the shortlist keeps its reasoning in the notes: the pin
  // syncs and comes along offline, where the surface that produced it will not.
  const onSaveSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      void data.savePlace(
        spotPlaceDraft(spot, index, {
          targetLabel: potentialTargetLabel,
          vocabulary: potentialVocabulary,
        }),
      );
    },
    [data, potentialTargetLabel, potentialVocabulary],
  );
  const onPickSatellite = useCallback(
    (hit: { layerId: string; noradId: number }) => {
      const layerId = hit.layerId === STARLINK_ID ? STARLINK_ID : SATELLITES_ID;
      const source = layerId === SATELLITES_ID ? satellites : starlink;
      if (!source.elements.some((element) => element.NORAD_CAT_ID === hit.noradId)) return;
      const center = viewRef.current?.center ?? DEFAULT_VIEW.center;
      dest.clear();
      setSatelliteLocationError(false);
      setSatelliteSelection({
        layerId,
        noradId: hit.noradId,
        observer: center,
        observerSource: 'map',
      });
    },
    [dest, satellites, starlink, viewRef],
  );
  // The answers can land after a trip has begun, whose follow camera then owns the map.
  const { showIdentify: showDestinationIdentify } = dest;
  const idle = nav.phase === 'idle';
  const showIdentify = useCallback(
    (at: LatLng, groups: OverlayIdentifyGroup[], sameSpotM: number) =>
      showDestinationIdentify(at, groups, sameSpotM, idle),
    [showDestinationIdentify, idle],
  );
  const { onMapPress: onRegularMapPress, onPickPoint: onRegularPickPoint } = useMapPress({
    mapRef,
    nav,
    route,
    planning,
    places: visiblePlaces,
    overlays,
    origin: serverOrigin,
    menuOpen: surface?.kind === 'menu',
    closeMenu: () => closeSurface('menu'),
    pickDestination: pickPressTarget,
    showIdentify,
    pickSatellite: onPickSatellite,
    spots: spotsOpen ? bestSpots.spots : undefined,
    pickSpot: onPickSpotById,
    pickLake: fishingLake.canSelect
      ? (at) => {
          dest.clear();
          setSpotReview(null);
          fishingLake.select(at);
        }
      : undefined,
    exploreResults,
    pickExplore: onPickExplore,
    poiResults: viewportPois.results,
    pickPoi: onPickPoi,
    leadingIdentify: weatherAtTap,
  });
  const selectOfflineRegionPoint = useCallback((point: LatLng) => {
    setOfflineRegion((current) => {
      if (!current) return current;
      if (!current.corner) return { corner: point, bbox: null };
      return {
        corner: current.corner,
        bbox: {
          sw: {
            lat: Math.min(current.corner.lat, point.lat),
            lng: Math.min(current.corner.lng, point.lng),
          },
          ne: {
            lat: Math.max(current.corner.lat, point.lat),
            lng: Math.max(current.corner.lng, point.lng),
          },
        },
      };
    });
  }, []);
  // `addPoint` keeps its identity across mode changes (it reads the mode through
  // a ref), so these handlers stay stable while the tool is open.
  const { open: measuring, addPoint: addMeasurePoint } = measure;
  const onMapPress = useCallback(
    (point: LatLng, pixel: { x: number; y: number }) => {
      if (measuring) {
        addMeasurePoint(point);
        return;
      }
      if (transitCoversCard) return;
      if (offlineRegion) {
        selectOfflineRegionPoint(point);
        return;
      }
      // Collections stands over a live map: a tap past it closes it, as the dimmed backdrop
      // used to, and still does what a tap on the map does.
      closeSurface('collections');
      onRegularMapPress(point, pixel);
    },
    [
      measuring,
      addMeasurePoint,
      offlineRegion,
      onRegularMapPress,
      selectOfflineRegionPoint,
      closeSurface,
      transitCoversCard,
    ],
  );
  const onPickPoint = useCallback(
    (point: LatLng) => {
      // A long press measures too, like it adds a stop while planning: a tool
      // that owns the map must own both gestures, or the other one drops a
      // destination pin behind the sheet.
      if (measuring) {
        addMeasurePoint(point);
        return;
      }
      if (transitCoversCard) return;
      if (offlineRegion) {
        selectOfflineRegionPoint(point);
        return;
      }
      closeSurface('collections');
      closeSurface('menu');
      onRegularPickPoint(point);
    },
    [
      measuring,
      addMeasurePoint,
      offlineRegion,
      onRegularPickPoint,
      selectOfflineRegionPoint,
      closeSurface,
      transitCoversCard,
    ],
  );

  // A described place picked from the card's nearby list becomes the card's new
  // subject — the same treatment as a search hit, so the article, its photo and
  // the actions all follow it. Panned into view without changing the zoom, like
  // every other pick that comes from the map surface.
  const onPickNearbyPlace = useCallback(
    (place: NearbyPlaceArticle) => {
      dest.pickOnMap({
        lat: place.position.lat,
        lng: place.position.lng,
        name: place.title,
        canSave: true,
      });
    },
    [dest],
  );

  // Picking an activity also chooses the route planner's starting mode where
  // one exists. Explore and Ski intentionally leave its last mode alone.
  const onPickMapProfile = useCallback(
    (id: string) => {
      const next = mapProfile(id);
      profiles.setProfile(id);
      const routing = next.routing;
      if (routing !== null && isRoutingProfile(routing)) route.setProfile(routing);
    },
    [profiles, route],
  );

  // Entering the route-choice preview (or switching choice): fit the whole
  // selected route on screen, clear of the top inset and the choice card.
  useEffect(() => {
    if (nav.phase !== 'preview') return;
    const path = nav.previewPaths?.[nav.previewIndex];
    if (!path) return;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const p of path.points) {
      if (p.lng < west) west = p.lng;
      if (p.lng > east) east = p.lng;
      if (p.lat < south) south = p.lat;
      if (p.lat > north) north = p.lat;
    }
    if (!Number.isFinite(west) || west === east || south === north) return;
    // The choice card covers the bottom in portrait but the left in landscape
    // (a 300 dp bottom pad would swallow a landscape screen whole).
    // Mirrors the RoutePreview card width so the fit clears it exactly.
    const cardW = Math.min(420, Math.round(win.width * 0.45));
    cameraRef.current?.fitBounds([west, south, east, north], {
      padding: landscape
        ? {
            top: topInset + 48,
            right: side.right + 48,
            bottom: bottomInset + 48,
            left: side.left + cardW + 40,
          }
        : {
            top: topInset + 48,
            right: side.right + 48,
            bottom: bottomInset + 300,
            left: side.left + 48,
          },
      duration: 700,
    });
  }, [
    nav.phase,
    nav.previewPaths,
    nav.previewIndex,
    topInset,
    bottomInset,
    side,
    landscape,
    win.width,
  ]);

  // A journey card can collapse the planner and ask to see its actual shape.
  // Frame every walk/ride leg, leaving room for the peek sheet that remains.
  const showTransitTrip = useCallback(
    (trip: TransitTrip) => {
      const bounds = transitTripBounds(trip);
      if (!bounds) return;
      cameraRef.current?.fitBounds(bounds, {
        padding: {
          top: topInset + 40,
          right: side.right + 40,
          bottom: bottomInset + (landscape ? 220 : 300),
          left: side.left + 40,
        },
        duration: 700,
      });
    },
    [bottomInset, landscape, side, topInset],
  );

  /** Start guidance to the planner's destination in the chosen road profile. */
  const startNavigation = useCallback(
    (target: LatLng, viaPoints: LatLng[]) => {
      // Route selection moves from the planner to Navigation's route-choice
      // preview. Close the planner immediately so it cannot cover that sheet,
      // and so its background route/mode requests are cancelled while
      // Navigation obtains a current-position route exactly once.
      const profile = route.profile;
      const preferences = route.preferences;
      // A plan with saved-line legs is followed along its drawn line: routing
      // its stops again would leave the saved line wherever it is not the
      // engine's own choice, which is the reason it was kept.
      const followed =
        !route.roundTrip && route.waypoints.some((w) => w.trackAfter)
          ? route.paths?.[route.selectedPath]
          : undefined;
      route.stop();
      if (followed) void nav.follow(followed.points, profile, preferences);
      else void nav.start(target, profile, preferences, viaPoints);
    },
    [nav, route],
  );
  const startExplorer = useCallback(() => {
    const profile = route.profile;
    route.stop();
    void nav.explore(profile);
  }, [nav, route]);
  const { startGuidance: beginTransitGuidance, stopGuidance: endTransitGuidance } = transit;
  const startTransitGuidance = useCallback(
    (trip: TransitTrip) => {
      beginTransitGuidance(trip);
      showTransitTrip(trip);
      route.stop();
      void scheduleTransitAlarms(trip);
    },
    [route, showTransitTrip, beginTransitGuidance],
  );
  const stopTransitGuidance = useCallback(() => {
    endTransitGuidance();
    void cancelTransitAlarms();
  }, [endTransitGuidance]);

  // Keep the selected route in the map that remains above/beside the planner,
  // instead of fitting it to pixels hidden behind the sheet.
  useEffect(() => {
    if (!planning || transit.enabled) return;
    const path = route.paths?.[route.selectedPath];
    if (!path || path.points.length < 2) return;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const point of path.points) {
      west = Math.min(west, point.lng);
      east = Math.max(east, point.lng);
      south = Math.min(south, point.lat);
      north = Math.max(north, point.lat);
    }
    if (!Number.isFinite(west) || west === east || south === north) return;
    cameraRef.current?.fitBounds([west, south, east, north], {
      padding: landscape
        ? {
            top: topInset + 40,
            right: side.right + 40,
            bottom: bottomInset + 40,
            left: side.left + Math.min(430, Math.round(win.width * 0.5)),
          }
        : {
            top: topInset + 40,
            right: side.right + 36,
            bottom: bottomInset + Math.min(390, Math.round(win.height * 0.48)),
            left: side.left + 36,
          },
      duration: 650,
    });
  }, [
    planning,
    transit.enabled,
    route.paths,
    route.selectedPath,
    landscape,
    topInset,
    bottomInset,
    side,
    win.width,
    win.height,
  ]);
  const { back: goBackSurface } = primary;
  const backSurface = useCallback(
    (kind: PrimarySurfaceKind) => {
      // The menu is hidden while planning or navigating: going back to it then would
      // leave it open, unseen, until the trip ends.
      if (planning || navActive) closeSurface(kind);
      else goBackSurface(kind);
      return true;
    },
    [planning, navActive, closeSurface, goBackSurface],
  );
  // Idle map actions are one region with one visibility rule. Navigation owns
  // that region from route startup through arrival/error, not only while its
  // follow camera is running.
  // The planner and guidance own the map and draw above Collections; it is modal over them.
  const favoritesOverMap = !planning && !navActive && transit.guidanceTrip === null;
  const showIdleChrome = !planning && !navActive && !idleSheetOpen;
  // One bottom sheet at a time: the list waits under a primary one, and comes back.
  const fieldSheetShown = !planning && !navActive && !replacesMapChrome(surface);
  // MapActivityControls stacks a row per quarry and filter switch over its
  // bottom row; the weather dock sits above all of them, and the scale bar and
  // compass step up over the dock.
  const activityRows =
    (potentialTargets.groups.length > 0 ? 1 : 0) + (layerFilters.groups.length > 0 ? 1 : 0);
  // The POI selector is the peeked list sheet, which stands on the same rows the
  // weather dock does — and above the dock when both are up. The scale bar and
  // compass step over whichever reaches higher.
  const poiSheetLift =
    showIdleChrome && overlaysCtl.poiOn
      ? POI_SHEET_PEEK + 52 * activityRows + (timeDockOn ? weatherDockHeight + 6 : 0)
      : 0;
  // MapActivityControls already counts its trigger/activity rows. Its menus
  // need only the extra surfaces stacked above those rows, or those rows are
  // counted twice and the layer list loses a large part of the screen.
  const poiMenuLift =
    showIdleChrome && overlaysCtl.poiOn
      ? POI_SHEET_PEEK + (timeDockOn ? weatherDockHeight + 6 : 0)
      : 0;
  const weatherDockLift = Math.max(
    showIdleChrome && mapDockOn ? weatherDockHeight + 52 * activityRows : 0,
    poiSheetLift,
  );

  // Route planning and guidance both repurpose map taps, so the measure tool
  // cannot stay open into either: its sheet is hidden there, and a hidden tool
  // still owning taps would swallow every stop the planner expects.
  const { open: measureOpen, setOpen: setMeasureOpen } = measure;
  useEffect(() => {
    if (measureOpen && (planning || navActive)) setMeasureOpen(false);
  }, [measureOpen, planning, navActive, setMeasureOpen]);

  // Share the planned route as GPX (parity with the web RoutePanel export).
  const exportRoute = useCallback(
    (path: RoutePath) => {
      const profile = ROUTING_PROFILES.find((p) => p.id === route.profile);
      const name = `Atlas ${profile?.label.toLowerCase() ?? route.profile} route`;
      void shareText(
        `atlas-route-${route.profile}.gpx`,
        buildGpx(routePathToTrackData(path, name)),
      );
    },
    [route.profile],
  );

  // Share the plan as a link that reopens it — web copies the URL its address
  // bar already carries, and an Android phone has neither an address bar nor a
  // clipboard the recipient can reach, so the same link goes to the OS share
  // sheet. The link is the *plan*, not the routed line: the recipient's app
  // re-routes the stops with its own settings and current data.
  const shareRouteLink = useCallback(() => {
    const plan = route.plan;
    if (!plan) return;
    // Before the first settled camera event, the boot view is what the map is
    // showing; DEFAULT_VIEW covers the moment before even that resolves.
    const view = viewRef.current ?? initialView ?? DEFAULT_VIEW;
    void Share.share({ message: atlasRouteUrl(`${serverOrigin}/`, routePlanState(plan), view) });
  }, [route.plan, viewRef, initialView, serverOrigin]);

  // Pick GPX/KML/KMZ files from the device and import them (parser validates by
  // name/content, so we allow any type through the picker). `options` carries
  // the folder the sheet asked for; backups keep their own structure regardless.
  const importTracks = useCallback(
    async (options?: ImportOptions) => {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return null;
      return data.importFiles(
        res.assets.map((a) => ({ name: a.name, uri: a.uri })),
        options,
      );
    },
    [data],
  );

  // Frame a track on the map from its Collections row — its whole shape, which
  // is the only view that says which track this actually is — and read out its
  // climb underneath, which is the other half of the same question and the half
  // web has always answered. A track with no parseable geometry opens the
  // profile saying so, and simply doesn't move the camera.
  const showTrack = useCallback(
    (track: TrackRecord, frame = true) => {
      setTrackProfile({ track, data: null });
      void data.getTrackData(track.id).then((trackData) => {
        setTrackProfile((current) =>
          current?.track.id === track.id ? { track, data: trackData } : current,
        );
        if (!trackData || !frame) return;
        const bounds = trackBounds(trackData);
        if (!bounds) return;
        cameraRef.current?.fitBounds([bounds.sw.lng, bounds.sw.lat, bounds.ne.lng, bounds.ne.lat], {
          padding: {
            top: topInset + 48,
            right: side.right + 48,
            // Above the profile the same tap opens; a short screen cannot spare the room.
            bottom: bottomInset + 48 + (win.height > 600 ? TRACK_PROFILE_PEEK : 0),
            left: side.left + 48,
          },
          duration: 700,
        });
      });
    },
    [data, topInset, bottomInset, side, win.height],
  );

  const selectMapTrack = useCallback(
    (id: string) => {
      const track = data.tracks.find((candidate) => candidate.id === id);
      // Picked past an open Collections sheet: the profile takes its place.
      closeSurface('collections');
      if (track) showTrack(track, false);
    },
    [closeSurface, data.tracks, showTrack],
  );
  const { pick: pickDestinationTarget } = dest;
  const pickLibraryMatch = useCallback(
    (kind: 'track' | 'place', id: string) => {
      if (kind === 'track') {
        selectMapTrack(id);
        return;
      }
      const place = data.places.find((candidate) => candidate.id === id);
      if (!place) return;
      closeSurface('collections');
      pickDestinationTarget({
        lat: place.lat,
        lng: place.lng,
        name: place.name,
        address: place.address || undefined,
        detail: place.category || undefined,
        placeId: place.id,
        canSave: false,
      });
    },
    [closeSurface, data.places, selectMapTrack, pickDestinationTarget],
  );

  // Follow the record while the profile is up: a rename shows through, and a
  // delete — here or from a synced device — closes it rather than leaving a
  // chart of a track that no longer exists.
  useEffect(() => {
    setTrackProfile((current) => {
      if (!current) return current;
      const track = data.tracks.find((candidate) => candidate.id === current.track.id);
      if (!track) return null;
      return track === current.track ? current : { ...current, track };
    });
  }, [data.tracks]);

  // A track to show once it is in the list: Settings' Garmin "Show on map"
  // saves the course and asks for it in the same tap, before the refreshed
  // track list has reached this render.
  const [showTrackId, setShowTrackId] = useState<string | null>(null);
  useEffect(() => {
    if (!showTrackId) return;
    const track = data.tracks.find((candidate) => candidate.id === showTrackId);
    if (!track) return;
    setShowTrackId(null);
    showTrack(track);
  }, [showTrackId, data.tracks, showTrack]);

  const selectedTrackGeo = useMemo(
    () =>
      trackProfile?.data ? selectedTrackGeometry(trackProfile.track, trackProfile.data) : null,
    [trackProfile],
  );

  const planTrackId = useCallback(
    async (trackId: string, name: string, profile: RoutingProfile) => {
      const trackData = await data.getTrackData(trackId);
      if (!trackData) return;
      // The stops are editable handles; between them the saved line itself
      // is the route, until an edit moves one of its ends.
      const legs = trackToRouteLegs(trackData);
      if (legs.length < 2) return;
      route.restore({
        profile,
        waypoints: legs.map((leg, index) => ({
          ...leg,
          ...(index === 0
            ? { name: `${name} start` }
            : index === legs.length - 1
              ? { name: `${name} finish` }
              : {}),
        })),
      });
    },
    [data, route],
  );
  // A track is planned in the mode it was made for — a run as a run — and a plain GPX, which
  // says nothing about that, in whatever mode the planner already has.
  const planTrack = useCallback(
    (track: TrackRecord) =>
      void planTrackId(track.id, track.name, libraryTrackProfile(track) ?? route.profile),
    [planTrackId, route.profile],
  );

  // A track row's Follow: guidance along the saved line itself, in the track's own mode.
  const followTrack = useCallback(
    async (track: TrackRecord) => {
      const trackData = await data.getTrackData(track.id);
      const line = trackData ? trackLine(trackData) : [];
      if (line.length < 2) return;
      const profile = libraryTrackProfile(track) ?? route.profile;
      route.stop();
      void nav.follow(line, profile);
    },
    [data, nav, route],
  );

  // A Garmin course reshaped in the planner is replaced on Garmin from the route panel.
  const { startCourseEdit, cancelCourseEdit } = garmin;
  const editGarminCourse = useCallback(
    async (id: string) => {
      const edit = await startCourseEdit(id);
      if (edit) await planTrackId(edit.trackId, edit.name, garminCourseProfile(edit.type));
    },
    [startCourseEdit, planTrackId],
  );
  // Closing the planner ends the edit; the transition, not the state, so the edit that is
  // just being opened (planner still closed) survives.
  const plannerWasActive = useRef(route.active);
  useEffect(() => {
    if (plannerWasActive.current && !route.active) cancelCourseEdit();
    plannerWasActive.current = route.active;
  }, [route.active, cancelCourseEdit]);

  const savePermit = useCallback(
    async (input: string, options?: ImportOptions) => {
      const area = await resolveInaturOffer(serverOrigin, input);
      let collectionId = options?.collectionId ?? null;
      if (options?.newCollection) {
        const collection = await data.createCollection(
          options.newCollection.name,
          options.newCollection.parentId ?? null,
        );
        if (!collection) return null;
        collectionId = collection.id;
      }
      return data.savePermitArea(area, collectionId);
    },
    [serverOrigin, data],
  );

  // The older Tracks entry uses the same area-overlay save and keeps its
  // existing import-summary contract for the status line.
  const importInatur = useCallback(
    async (input: string, options?: ImportOptions) => {
      const track = await savePermit(input, options);
      return track
        ? { tracks: [track], places: [], errors: [], restored: null, cancelled: false }
        : null;
    },
    [savePermit],
  );

  // The my-position button. While navigating it re-engages the follow camera
  // after a manual pan. Idle, it follows `locateTapZoom`: the first tap reveals
  // the puck and centres it at the current zoom; a second tap, with the map
  // still centred on you, flies in close. Both are one-shot fly-tos, so the
  // camera never locks and fights a pan.
  const locate = useCallback(async () => {
    if (following) {
      resumeFollow();
      return;
    }
    try {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (!fg.granted) return;
      setShowPuck(true);
      const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const here = { lat: cur.coords.latitude, lng: cur.coords.longitude };
      const view = viewRef.current;
      const zoom = view
        ? locateTapZoom({ showing: showPuck, centred: centredOn(view, here), zoom: view.zoom })
        : undefined;
      cameraRef.current?.flyTo({
        center: [here.lng, here.lat],
        duration: 700,
        // Omitted (not `undefined`) unless it changes, so the native stop keeps the zoom.
        ...(zoom !== undefined && view && zoom !== view.zoom ? { zoom } : {}),
      });
    } catch {
      // Location unavailable — nothing to recentre on.
    }
  }, [following, resumeFollow, showPuck, viewRef]);

  const observeSatelliteFromMapCenter = useCallback(() => {
    const center = viewRef.current?.center ?? DEFAULT_VIEW.center;
    setSatelliteLocationError(false);
    setSatelliteSelection((current) =>
      current ? { ...current, observer: center, observerSource: 'map' } : null,
    );
  }, [viewRef]);

  const observeSatelliteFromMyLocation = useCallback(async () => {
    if (satelliteLocating) return;
    setSatelliteLocating(true);
    setSatelliteLocationError(false);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) throw new Error('location permission denied');
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const observer = { lat: current.coords.latitude, lng: current.coords.longitude };
      setShowPuck(true);
      setSatelliteSelection((selection) =>
        selection ? { ...selection, observer, observerSource: 'location' } : null,
      );
    } catch {
      setSatelliteLocationError(true);
    } finally {
      setSatelliteLocating(false);
    }
  }, [satelliteLocating]);

  const refreshPacks = useCallback(() => {
    void listLocalPacks().then(setPacks);
  }, []);

  // Auto-dismiss the write-error banner; a new failure restarts the timer.
  const { writeError, clearWriteError } = data;
  useEffect(() => {
    if (!writeError) return;
    const t = setTimeout(clearWriteError, 8000);
    return () => clearTimeout(t);
  }, [writeError, clearWriteError]);

  // The undo window for a delete (web parity). Long enough to notice a mistake,
  // short enough that the banner is not permanent chrome; a newer delete
  // replaces the offer. Until this existed, the confirmation Alert's promise
  // that "you can undo this right after" was the only undo on the device.
  const { undoable, clearUndoable } = data;
  useEffect(() => {
    if (!undoable) return;
    const t = setTimeout(clearUndoable, 10000);
    return () => clearTimeout(t);
  }, [undoable, clearUndoable]);

  // Whether the pack currently drawing the map has been rebuilt on the server.
  const freshness = usePackFreshness(packs);
  const packStale =
    tiles.coveringPack !== undefined && freshness.stale.has(tiles.coveringPack.manifest.id);
  // Pack downloads run in a native foreground service, so they survive leaving
  // Atlas; this reconciles them on every return (installing whatever finished
  // meanwhile) and keeps rebuilt regions current by themselves over Wi-Fi.
  const downloads = usePackDownloads(refreshPacks);
  const offlinePrefs = useOfflinePrefs(data);
  useAutoPackUpdate(freshness, offlinePrefs.autoUpdate);
  const { mapStyle, originReady, useOffline } = useMapStyle(
    data.storage,
    tiles.coveringPack,
    tiles.packHasTiles,
    tiles.preferOnline,
    mapAppearance,
    refreshPacks,
  );

  if (data.status === 'loading' || !originReady || mapStyle === null || initialView === null) {
    return (
      <View style={styles.loading}>
        <Text style={styles.loadingText}>Loading map…</Text>
      </View>
    );
  }

  const destination = dest.destination;

  return (
    <View key={appearance.colorScheme} style={styles.container}>
      <MapScene
        mapRef={mapRef}
        cameraRef={cameraRef}
        mapStyle={mapStyle}
        bottomInset={bottomInset}
        attributionPosition={attributionPosition}
        packs={packs}
        overlays={overlays}
        overlayLabels={overlayLabels}
        huntingFields={huntingFields}
        overlayOrigin={serverOrigin}
        fishingLake={fishingLake.lake}
        publicToilets={publicToilets}
        heightRestrictions={heightRestrictions}
        iceObservations={iceObservations}
        lightning={lightning}
        satellites={satellites}
        starlink={starlink}
        speedCameras={speedCameras}
        traffic={traffic}
        roadWeather={roadWeather}
        roadCameras={roadCameras}
        parkingAreas={parkingAreas}
        transitVehicles={transitVehicles}
        weather={weatherLayers}
        weatherWarnings={weatherWarnings}
        daylight={daylightLayer}
        avalancheDanger={avalancheDanger}
        chromeLift={weatherDockLift}
        spots={spotsOpen ? bestSpots.spots : EMPTY_SPOTS}
        exploreResults={exploreResults}
        poiResults={viewportPois.results}
        measure={measure.open ? measure.features : null}
        trackGeo={trackGeo}
        libraryMatches={libraryMatchGeo}
        onPickLibraryMatch={pickLibraryMatch}
        selectedTrackId={planning || navActive ? null : (trackProfile?.track.id ?? null)}
        selectedTrackGeo={planning || navActive ? null : selectedTrackGeo}
        onSelectTrack={selectMapTrack}
        offlineRegionCorner={offlineRegion?.corner ?? null}
        offlineRegionBbox={offlineRegion?.bbox ?? null}
        nav={nav}
        route={route}
        transit={transit}
        serviceRoute={nearbyTransit.route}
        onSelectServiceStop={nearbyTransit.selectStop}
        nearbyStops={nearbyTransit.stops?.features ?? null}
        onPickNearbyStop={nearbyTransit.revealStop}
        destination={destination}
        visiblePlaces={visiblePlaces}
        pinLabels={pinLabels.features}
        showPuck={showPuck}
        suppressPuck={navPuck.suppressNative}
        // NavChrome owns the screen-fixed chevron full-screen, but that whole
        // chrome is absent in PiP. Anchor a smaller dot to the live map there
        // so the compact cartography still has an unmistakably moving puck.
        navDot={inPip ? (nav.state?.snapped ?? nav.position) : navPuck.dot}
        // Switching light/dark remounts the scene (keyed on colorScheme) to
        // reload the restyled map; boot that fresh scene at wherever the camera
        // already is, not back at the persisted launch view — otherwise a theme
        // toggle jumps the map. viewRef holds the latest settled camera.
        initialView={viewRef.current ?? initialView}
        showIdleChrome={showIdleChrome}
        view3d={view3d}
        onToggleView3d={toggleView3d}
        inPip={inPip}
        onMapRect={pip.setMapRect}
        onMapPress={onMapPress}
        onPickPoint={onPickPoint}
        onViewChange={camera.onViewChange}
        onUserGesture={onMapGesture}
        onDestinationMoved={dest.onMoved}
      />
      {/* The map is a surface behind the window, and Android skips drawing the window wherever
          it last saw nothing above that surface. React Native never asks it to look again when
          a sheet grows, so the top of a tall sheet stayed a hole with the map in it. This view
          counts as something above the map, everywhere and always; 1/255 black is not visible. */}
      <View style={styles.mapVeil} pointerEvents="none" collapsable={false} />
      {/* In the mini window the map keeps running under a compact guidance
          strip, and that strip replaces every other piece of chrome: no sheet,
          banner or control is rendered at a size where it could only be
          mis-tapped. The map is what makes the window read as live — the
          distance and clock in the strip change only every whole kilometre and
          whole minute, so on a motorway they can sit still for the better part
          of a minute. Expanding restores everything else — the same trip,
          camera and follow mode, because MapScene and the navigation session
          were never unmounted. */}
      {inPip ? (
        <NavPipCard
          nav={nav}
          width={compactWin.width}
          height={compactWin.height}
          fontScale={win.fontScale}
        />
      ) : (
        <>
          {offlineRegion ? (
            <OfflineRegionDrawControls
              corner={offlineRegion.corner}
              bbox={offlineRegion.bbox}
              topInset={topInset}
              bottomInset={bottomInset}
              onReset={() => setOfflineRegion({ corner: null, bbox: null })}
              onCancel={() => setOfflineRegion(null)}
              onBuild={() => {
                if (!offlineRegion.bbox) return;
                setPendingRegion(offlineRegion.bbox);
                setOfflineRegion(null);
              }}
            />
          ) : null}

          {/* Sustained dead reckoning ≈ inside a tunnel: dim the map (the UI on
          top stays bright) until live GPS returns. */}
          {nav.state !== null ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.tunnelDim, { opacity: tunnelDim }]}
            />
          ) : null}

          <NavBanner
            nav={nav}
            topInset={topInset}
            bottomInset={bottomInset}
            viewport={viewport}
            navCam={navCam}
            followMode={navPrefs.followMode}
            onToggleFollowMode={navPrefs.toggleFollowMode}
            widgets={navPrefs.widgets}
            onAddStop={() => navAddStop.setOpen(!navAddStop.open)}
            onMark={navDiagnostics.enabled ? navDiagnostics.mark : undefined}
            onHeight={setNavHeight}
          />

          {/* Position chevron, orientation/overview buttons, road chip, re-centre. */}
          <NavChrome
            nav={nav}
            navCam={navCam}
            puck={navPuck}
            bottomInset={bottomInset}
            viewport={viewport}
          />

          {/* Search shares the bottom-sheet model and stays above the keyboard;
          hidden while navigating because the guidance UI owns the screen. */}
          {surface?.kind === 'search' && !navActive && !planning ? (
            <SearchBar
              packs={packs}
              places={data.places}
              tracks={data.tracks}
              folders={data.collections}
              getBias={getBias}
              onPick={(result: MainSearchResult) => {
                if ('collectionTarget' in result) {
                  openSurface({ kind: 'collections', reveal: result.collectionTarget });
                  dest.clear();
                } else {
                  dest.pickResult(result);
                }
              }}
              onPickPlace={(place) => dest.pick(savedPlaceTarget(place))}
              onClose={() => closeSurface('search')}
              onFollowTrack={(track) => {
                dest.clear();
                void followTrack(track);
              }}
              // Keyed so a second hand-off while search is open starts over
              // with the new text instead of being ignored.
              key={surface.query ?? 'search'}
              initialQuery={surface.query ?? undefined}
              bottomInset={bottomInset}
              settings={data}
            />
          ) : null}

          {/* Bottom-right: recentre on the current position (RoutePanel owns the
          bottom while planning, so hide it then; while navigating the follow
          camera + Re-centre pill cover it, so it's hidden too). */}
          {showIdleChrome ? (
            <View style={[styles.locateWrap, { bottom: bottomInset + 24, right: side.right + 12 }]}>
              {/* Press feedback (dim + shrink) so the tap visibly registers — the
              fix can take a second to arrive and the button looked dead until
              the camera moved. */}
              <Pressable
                style={({ pressed }) => [styles.roundButton, pressed && styles.roundButtonPressed]}
                onPress={() => void locate()}
                accessibilityLabel="My location"
                hitSlop={2}
                testID="locate"
              >
                <CrosshairIcon />
              </Pressable>
            </View>
          ) : null}

          {/* The whole idle toolbar disappears for every navigation phase. This
          includes route startup and terminal/error states, not only the
          follow-camera phases, so it cannot share coordinates with End. */}
          {showIdleChrome ? (
            <MenuCluster
              bottomInset={bottomInset}
              onToggleMenu={() => openSurface({ kind: 'menu' })}
              alertCount={statusAlerts.length}
              following={following}
              onOpenSearch={() => openSurface({ kind: 'search', query: null })}
              onExplore={startExplorer}
            />
          ) : null}

          {showIdleChrome && timeDockOn ? (
            <WeatherDock
              maps={weatherLayers.maps}
              title={weatherTitle}
              // Above the bottom control row and the activity rows stacked on it.
              bottom={bottomInset + 24 + 52 * (1 + activityRows)}
              onHeight={setWeatherDockHeight}
              sky={skyLayers}
              lightningOn={lightningOn}
              auroraOn={auroraOn}
              daylight={daylight}
            />
          ) : null}

          {showIdleChrome && overlaysCtl.poiOn ? (
            <PoiListSheet
              list={poiList}
              categories={overlaysCtl.poiCategories}
              loading={viewportPois.loading}
              error={viewportPois.error}
              tooWide={viewportPois.tooWide}
              onToggleCategory={overlaysCtl.togglePoiCategory}
              onShowAll={overlaysCtl.showAllPoiCategories}
              onPick={onPickPoi}
              bottomInset={
                bottomInset +
                24 +
                52 * (1 + activityRows) +
                (timeDockOn ? weatherDockHeight + 6 : 0)
              }
            />
          ) : null}

          {showIdleChrome ? (
            <MapActivityControls
              // The POI list stands where these menus would open.
              menuLift={poiMenuLift}
              profile={profiles}
              visibleProfiles={profilePreferences.visibleProfiles}
              overlays={overlaysCtl}
              targets={potentialTargets}
              filters={layerFilters}
              mapZoom={mapZoom}
              // Bottom-edge row, immediately left of the locate button. Menus
              // expand upward, so profile switching no longer floats mid-map.
              bottom={bottomInset + 24}
              onPickProfile={onPickMapProfile}
              onCustomizeProfiles={() => openSettings('profiles')}
            />
          ) : null}

          {useOffline && showIdleChrome && tiles.showOfflineBadge ? (
            // The native attribution/contributions button occupies the first cell
            // of this top-left grid; offline status owns the second. A shared row
            // prevents the two independent renderers from overlapping.
            <View
              style={[
                styles.topLeftStatusGrid,
                { top: attributionPosition.top, left: attributionPosition.left },
              ]}
              pointerEvents="box-none"
            >
              <View style={styles.attributionCell} pointerEvents="none" />
              {/* The badge says the map is coming from disk. When the server has
              since rebuilt that region it also says *that*, because otherwise a
              months-old download keeps drawing months-old data and the reader
              blames the app rather than the pack. Settings does the updating. */}
              <View
                style={[styles.offlineBadge, packStale && styles.offlineBadgeStale]}
                accessibilityLabel={`Offline map${
                  tiles.coveringPack ? `: ${tiles.coveringPack.manifest.name}` : ''
                }${packStale ? ' · update available in Settings' : ''}`}
                testID="offline-badge"
              >
                <CloudOffIcon color={packStale ? theme.warning : undefined} />
                {packStale ? <Text style={styles.offlineBadgeStaleText}>Update</Text> : null}
              </View>
            </View>
          ) : null}
          {data.status === 'error' ? (
            <View
              style={[
                styles.banner,
                { top: topInset + 60, left: side.left + 12, right: side.right + 12 },
              ]}
            >
              <Text style={styles.bannerText}>Storage unavailable: {data.error}</Text>
            </View>
          ) : null}
          {writeError ? (
            <Pressable
              style={[
                styles.banner,
                { top: topInset + 60, left: side.left + 12, right: side.right + 12 },
              ]}
              onPress={clearWriteError}
              testID="write-error-banner"
            >
              <Text style={styles.bannerText}>{writeError} — the change was not saved.</Text>
            </Pressable>
          ) : null}
          {/* Undo a delete. Not danger-coloured: nothing is wrong, and the
              banner sits below the write-error one so a failed write — which
              the user does need to act on — is never the thing that moves. */}
          {undoable ? (
            <View
              style={[
                styles.banner,
                styles.undoBanner,
                {
                  top: topInset + 60 + (writeError ? 48 : 0),
                  left: side.left + 12,
                  right: side.right + 12,
                },
              ]}
              testID="undo-banner"
            >
              <Text style={[styles.bannerText, styles.undoText]} numberOfLines={2}>
                {undoable.message}
              </Text>
              <Pressable onPress={() => void undoable.undo()} hitSlop={8} testID="undo-action">
                <Text style={styles.undoAction}>Undo</Text>
              </Pressable>
              <Pressable
                onPress={clearUndoable}
                hitSlop={8}
                accessibilityLabel="Dismiss"
                testID="undo-dismiss"
              >
                <Text style={styles.undoDismiss}>✕</Text>
              </Pressable>
            </View>
          ) : null}
          {/* What the derive service is doing for the water on screen. Hidden
          mid-trip along with the rest of the idle chrome — a driver is not
          reading a fishing surface. */}
          {!navActive && !planning && !shoreOpen ? (
            <PotentialPill
              prep={potential}
              top={topInset + 60}
              left={side.left + 12}
              right={side.right + 12}
            />
          ) : null}
          {/* The shortlist's affordance, stacked under whatever the pill is
          saying. Absent below z11 and outside Norway, where there is nothing to
          rank and the pill has already said so. */}
          {!navActive &&
          !planning &&
          !shoreOpen &&
          overlaysCtl.derived &&
          !spotsOpen &&
          !spotsBlocked ? (
            <SpotsButton
              top={topInset + 60 + (potentialPillVisible(potential) ? 40 : 0)}
              left={side.left + 12}
              onPress={() => setFieldSheet('spots')}
              vocabulary={potentialVocabulary}
            />
          ) : null}
          {!navActive &&
          !planning &&
          shoreAvailable &&
          !shoreOpen &&
          !spotsOpen &&
          !standBoardOpen ? (
            <ShoreButton
              top={
                topInset +
                60 +
                (potentialPillVisible(potential) ? 40 : 0) +
                (overlaysCtl.derived && !spotsBlocked ? 40 : 0) +
                (overlaysCtl.derived?.meta.derived?.vocabulary === 'hunt' ? 40 : 0)
              }
              left={side.left + 12}
              onPress={() => setFieldSheet('shore')}
            />
          ) : null}
          {shoreAvailable && shoreOpen && fieldSheetShown ? (
            <ShoreSheet
              origin={serverOrigin}
              bottomInset={bottomInset}
              onClose={() => closeFieldSheet('shore')}
              onPick={onPickShore}
            />
          ) : null}
          <UpdateNotices storage={data.storage} topInset={topInset} />

          {/* The saved-stand board rides beside the shortlist because it is the
          same workflow's other half — but it is about places already saved, so
          it does not wait for a prepared cell. */}
          {!navActive &&
          !planning &&
          !shoreOpen &&
          overlaysCtl.derived?.meta.derived?.vocabulary === 'hunt' &&
          !standBoardOpen &&
          !spotsOpen ? (
            <StandBoardButton
              top={topInset + 60 + (potentialPillVisible(potential) ? 40 : 0) + 40}
              left={side.left + 12}
              onPress={() => setFieldSheet('stands')}
            />
          ) : null}

          <StandBoardSheet
            visible={standBoardOpen && fieldSheetShown}
            state={standBoard}
            onPick={onPickStand}
            onClose={() => closeFieldSheet('stands')}
            bottomInset={bottomInset}
          />

          <SpotsSheet
            visible={spotsOpen && !rankedSpotPager && fieldSheetShown}
            state={bestSpots}
            blockedReason={
              !keptShortlist && liveSpots.status === 'off' && spotsBlocked
                ? potential.message
                : null
            }
            targetLabel={potentialTargetLabel}
            vocabulary={potentialVocabulary}
            saveEnabled={data.status === 'ready'}
            onPick={onPickSpot}
            onSave={onSaveSpot}
            lakeScope={
              fishingLake.enabled
                ? {
                    ...fishingLake,
                    clear: () => {
                      setSpotReview(null);
                      fishingLake.clear();
                    },
                  }
                : undefined
            }
            onClose={() => {
              closeFieldSheet('spots');
              setSpotReview(null);
            }}
            bottomInset={bottomInset}
          />

          {satelliteSelection ? (
            <SatellitePassSheet
              element={selectedSatellite}
              layerId={satelliteSelection.layerId}
              observer={satelliteSelection.observer}
              observerSource={satelliteSelection.observerSource}
              minElevationDeg={satelliteMinElevation}
              onMinElevationChange={setSatelliteMinElevation}
              overhead={
                (satelliteSelection.layerId === SATELLITES_ID ? satellites : starlink).overhead
              }
              train={trainOf(
                (satelliteSelection.layerId === SATELLITES_ID ? satellites : starlink).trains,
                satelliteSelection.noradId,
              )}
              locating={satelliteLocating}
              locationError={satelliteLocationError}
              onUseMapCenter={observeSatelliteFromMapCenter}
              onUseMyLocation={() => void observeSatelliteFromMyLocation()}
              onClose={() => setSatelliteSelection(null)}
              bottomInset={bottomInset}
            />
          ) : null}

          {/* A track row's other half: the climb, under the shape the camera
          has just framed. Stands down while planning or navigating, like every
          other map sheet. */}
          <TrackProfileSheet
            track={planning || navActive ? null : (trackProfile?.track ?? null)}
            data={trackProfile?.data ?? null}
            onClose={() => setTrackProfile(null)}
            bottomInset={bottomInset}
          />

          <MainMenuSheet
            visible={surface?.kind === 'menu' && !planning && !navActive}
            onClose={() => closeSurface('menu')}
            onOpenFavorites={() =>
              openSurface({ kind: 'collections', reveal: null, fromMenu: true })
            }
            onOpenLayers={() => openSurface({ kind: 'layers', fromMenu: true })}
            onOpenWeather={() =>
              openSurface({
                kind: 'weather',
                at: viewRef.current?.center ?? DEFAULT_VIEW.center,
                fromMenu: true,
              })
            }
            onOpenExplore={() => {
              setExploreSelection(null);
              openSurface({ kind: 'explore', fromMenu: true });
            }}
            onOpenMeasure={() => measure.setOpen(true)}
            // The badge points at the data sources: open on them while it shows.
            onOpenSettings={() => openSettings(statusAlerts.length > 0 ? 'system' : null, true)}
            alertSummary={statusAlerts.length > 0 ? alertsSummary(statusAlerts) : null}
            bottomInset={bottomInset}
          />

          {/* The ruler and range rings. A map sheet, because the next tap is
          meant to land on the map behind it. */}
          <MeasureSheet
            visible={measure.open && !planning && !navActive}
            measure={measure}
            onBack={backFromMeasure}
            bottomInset={bottomInset}
          />

          {/* Mid-drive quick add-a-stop: category sheet from the banner's +, and a
          one-question card for a tapped place. */}
          <AddStopSheet ctl={navAddStop} bottomInset={bottomInset} />
          {destination && guiding && !navAddStop.open ? (
            <NavStopTapCard
              name={destination.name}
              bottom={bottomInset + 16}
              left={side.left + 12}
              right={side.right + 12}
              onAdd={() => {
                nav.addStop({ lat: destination.lat, lng: destination.lng });
                dest.clear();
              }}
              onClose={dest.clear}
            />
          ) : null}

          {/* Offered on an idle map only: while planning or navigating, the trip
          the user is busy with wins over the one they lost. */}
          {navResume.resumable && showIdleChrome ? (
            <NavResumeCard
              trip={navResume.resumable}
              bottom={bottomInset + 16}
              left={side.left + 12}
              right={side.right + 12}
              onResume={navResume.resume}
              onDismiss={navResume.dismiss}
            />
          ) : null}

          {destination && !planning && !navActive ? (
            <DestinationCard
              target={destination}
              savedPlace={savedAtDestination}
              userAt={poiOrigin}
              packs={packs}
              potential={potentialExplain.data}
              potentialNote={
                potentialExplain.saved
                  ? 'Saved explanation'
                  : !rankedSpotPager && potentialExplain.status === 'connection'
                    ? 'Connect to Atlas for the full explanation.'
                    : undefined
              }
              rankedSpotPager={rankedSpotPager}
              potentialTarget={potentialTargetLabel}
              stand={
                rankedSpotPager?.spot.stand
                  ? spotStandRecord(rankedSpotPager.spot, { targetLabel: potentialTargetLabel })
                  : (savedAtDestination?.stand ?? null)
              }
              standPreview={Boolean(rankedSpotPager?.spot.stand)}
              onPickNearby={onPickNearbyPlace}
              transit={nearbyTransit}
              onDirections={() => {
                dest.clear();
                directions.planTo({ lat: destination.lat, lng: destination.lng }, destination.name);
              }}
              onSave={
                destination.canSave && !savedAtDestination
                  ? () => {
                      if (rankedSpotPager) {
                        onSaveSpot(rankedSpotPager.spot, rankedSpotIndex);
                        return;
                      }
                      void data
                        .savePlace({
                          name: destination.name,
                          lat: destination.lat,
                          lng: destination.lng,
                          address: destination.address,
                          // What kind of place it is: the library row shows it.
                          category: destination.kind,
                        })
                        .then((place) => {
                          // A long-pressed point is saved under its own
                          // coordinates; open the editor on it so naming it is
                          // the next tap rather than a hunt through Favorites.
                          // Anything picked with a name is already called the
                          // right thing and keeps the card, where Save has just
                          // become Edit.
                          if (place && destination.unnamed) {
                            dest.clear();
                            primary.openIfIdle({ kind: 'edit-place', placeId: place.id });
                          }
                        });
                    }
                  : undefined
              }
              onEdit={
                savedAtDestination
                  ? () => {
                      openSurface({ kind: 'edit-place', placeId: savedAtDestination.id });
                      dest.clear();
                    }
                  : undefined
              }
              // Open the share-format chooser (Atlas link, plain coordinates, or a
              // geo: hand-off to the user's preferred map app).
              onShare={() =>
                setShareTarget({
                  lat: destination.lat,
                  lng: destination.lng,
                  name: destination.name,
                })
              }
              onWeather={() =>
                openSurface({
                  kind: 'weather',
                  at: { lat: destination.lat, lng: destination.lng },
                })
              }
              onCancel={dest.clear}
              bottomInset={bottomInset}
              dockWidth={selectionCamera.dockWidth}
              onCoverChange={selectionCamera.onCoverChange}
            />
          ) : null}
          {destination && transitCoversCard ? (
            <TransitSheets
              nearby={nearbyTransit}
              placeName={savedAtDestination?.name ?? destination.name}
              bottomInset={bottomInset}
              dockWidth={selectionCamera.dockWidth}
              onShowStop={(call) => serviceCamera.show(call.at)}
              onRouteCover={serviceCamera.onCover}
              onShowNearbyStop={(stop) => stopsCamera.show(stop.position)}
              onListCover={stopsCamera.onCover}
            />
          ) : null}

          <WeatherSheet
            origin={serverOrigin}
            visible={weatherTarget !== null}
            onClose={() => closeSurface('weather')}
            onBack={() => backSurface('weather')}
            target={weatherTarget}
            weather={weather}
            data={data}
            bottomInset={bottomInset}
          />

          <ExploreSheet
            key={profiles.profile.id}
            visible={surface?.kind === 'explore' && !planning && !navActive}
            packs={packs}
            getCenter={getBias}
            currentArea={currentExploreArea}
            zoom={mapZoom}
            profileId={profiles.profile.id}
            settings={data}
            onPick={onPickExplore}
            onResultsChange={setExploreResults}
            onClose={() => {
              closeSurface('explore');
              setExploreSelection(null);
              setExploreResults([]);
            }}
            onBack={() => {
              setExploreSelection(null);
              setExploreResults([]);
              return backSurface('explore');
            }}
            bottomInset={bottomInset}
          />

          <ShareSheet
            target={shareTarget}
            zoom={viewRef.current?.zoom ?? 14}
            onClose={() => setShareTarget(null)}
            bottomInset={bottomInset}
          />

          <RoutePreview nav={nav} bottomInset={bottomInset} />

          <AppSheets
            data={data}
            sync={sync}
            garmin={garmin}
            packs={packs}
            onPacksChanged={refreshPacks}
            bottomInset={bottomInset}
            getMapCenter={getBias}
            surface={surface}
            onCloseSurface={closeSurface}
            onBackSurface={backSurface}
            favoritesOverMap={favoritesOverMap}
            mapBbox={camera.mapViewport?.bbox ?? null}
            onLibraryMatchesChange={setLibraryMatches}
            onRevealedCollectionItem={primary.revealed}
            onRevealCollectionItem={(target) =>
              openSurface({ kind: 'collections', reveal: target })
            }
            onShowSavedTrack={(id) => {
              clearSurface();
              setShowTrackId(id);
            }}
            keepOffline={keepOfflineControls}
            overlays={overlaysCtl}
            profilePreferences={profilePreferences}
            activeProfileId={profiles.profile.id}
            onPickProfile={onPickMapProfile}
            tiles={tiles}
            appearance={appearance}
            mapStyleEditor={mapStyleEditor}
            navPrefs={navPrefs}
            vehicle={vehicle}
            transitPreferences={transitPreferences}
            pinLabels={pinLabels}
            navDiagnostics={navDiagnostics}
            pip={pip}
            regionJobs={regionJobs}
            downloads={downloads}
            offlinePrefs={offlinePrefs}
            onDrawRegion={() => {
              closeSurface('settings');
              setOfflineRegion({ corner: null, bbox: null });
            }}
            onPickDestination={dest.pick}
            onDirectionsTo={(to, name) => {
              dest.clear();
              directions.planTo(to, name);
            }}
            onShowTrack={showTrack}
            onPlanTrack={planTrack}
            onFollowTrack={(track) => void followTrack(track)}
            onShare={setShareTarget}
            onEditGarminCourse={(id) => void editGarminCourse(id)}
            onImportTracks={importTracks}
            onImportInatur={importInatur}
          />
          <PromptModal
            visible={keepArea !== null}
            title="Keep this area offline"
            placeholder="e.g. Elgvaldet"
            confirmLabel="Keep"
            onCancel={() => setKeepArea(null)}
            onConfirm={(value) => {
              const area = keepArea;
              if (!area) return;
              setKeepArea(null);
              setKeeping(true);
              void requestPotentialPack(serverOrigin, {
                name: value.trim() || 'Offline area',
                bbox: area.bbox,
                surfaces: [{ layer: area.layer, target: area.target }],
              })
                .then((manifest) => {
                  // Straight into the same background download every pack uses,
                  // and into the screen that shows its progress — unless the user
                  // has opened something else while the pack was being prepared.
                  downloads.start(manifest);
                  primary.openIfIdle({ kind: 'settings', section: 'offline' });
                })
                .catch((error: unknown) =>
                  Alert.alert(
                    'Keep this area offline',
                    error instanceof Error ? error.message : String(error),
                  ),
                )
                .finally(() => setKeeping(false));
            }}
          />
          <PromptModal
            visible={pendingRegion !== null}
            title="Name offline region"
            placeholder="e.g. Jotunheimen trip"
            confirmLabel="Queue build"
            onCancel={() => setPendingRegion(null)}
            onConfirm={(value) => {
              if (!pendingRegion) return;
              const bbox = pendingRegion;
              const name = value.trim() || 'Custom offline region';
              setPendingRegion(null);
              openSettings('offline');
              void regionJobs.create(name, bbox);
            }}
          />
          {planning ? (
            <RoutePanel
              route={route}
              transit={transit}
              packs={packs}
              places={data.places}
              collections={data.collections}
              getBias={getBias}
              fetchNearby={fetchNearbyStops}
              onExport={exportRoute}
              onShareLink={shareRouteLink}
              onSaveTrack={async (trackData, name, collectionId, metadata) =>
                (await data.saveTrack(trackData, name, collectionId, metadata)) !== null
              }
              onNavigate={startNavigation}
              onOpenVehicleSettings={openVehicleSettings}
              tollVehicle={vehicle.tollVehicle}
              garmin={garmin}
              onOpenGarminSettings={() => openSettings('account')}
              onShowTransitTrip={showTransitTrip}
              onStartTransitGuidance={startTransitGuidance}
              getMyLocation={directions.getMyLocation}
              locatingOrigin={directions.locatingOrigin}
              bottomInset={bottomInset}
            />
          ) : null}
          {transit.guidanceTrip ? (
            <TransitGuidance
              trip={transit.guidanceTrip}
              onStop={stopTransitGuidance}
              top={topInset + 8}
              left={side.left + 12}
              right={side.right + 12}
            />
          ) : null}
        </>
      )}
      <StatusBar style="auto" />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AppInner />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  mapVeil: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.004)' },
  container: { flex: 1 },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surface,
  },
  loadingText: { color: theme.text },
  tunnelDim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(4, 8, 16, 0.4)',
  },
  locateWrap: { position: 'absolute' },
  roundButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  roundButtonPressed: { backgroundColor: theme.surfaceActive, transform: [{ scale: 0.9 }] },
  topLeftStatusGrid: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  attributionCell: { width: 32, height: 32 },
  offlineBadge: {
    backgroundColor: theme.surfaceOverlay,
    borderRadius: 15,
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  // Wider when it has a word to say, so the glyph is not squeezed by the label.
  offlineBadgeStale: {
    flexDirection: 'row',
    gap: 5,
    width: 'auto',
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: theme.warning,
  },
  offlineBadgeStaleText: { color: theme.warning, fontSize: 11, fontWeight: '800' },
  banner: {
    position: 'absolute',
    top: 100,
    backgroundColor: theme.danger,
    borderRadius: 8,
    padding: 10,
  },
  bannerText: { color: theme.onAccent },
  // Fixed slate, matching web's undo toast — a theme-following surface would
  // have to carry a theme-following text colour, and the banner's own white
  // text would then vanish into it in dark mode.
  undoBanner: {
    backgroundColor: '#26313a',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  undoText: { flexShrink: 1, flexGrow: 1 },
  undoAction: { color: '#7cc4ff', fontWeight: '700' },
  undoDismiss: { color: theme.onAccent, fontWeight: '700' },
});

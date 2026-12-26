import {
  alertsSummary,
  useExploreArea,
  useExploreBrowse,
  useGarmin,
  useLayerFilters,
  useBoatCruise,
  useBoatMode,
  useDepthWatch,
  useMapProfile,
  useMapProfilePreferences,
  useMapStyleEditor,
  useMeasure,
  useNoticeExpiry,
  usePersistedSetting,
  usePinLabels,
  useRegionPackJobs,
  useRoutePlanPersistence,
  useStatusAlerts,
  useThemeMode,
  useTrackActions,
  useVehicleProfile,
  type FetchNearbyFn,
} from '@atlas/app-hooks';
import {
  MAP_3D_VIEW_SETTING,
  mapProfile,
  NAUTICAL_CHART_ID,
  visibleOnMap,
  type LatLng,
  type MainSearchResult,
  type MapAppearance,
  type OverlayIdentifyGroup,
  type PoiResult,
  type SearchResult,
  type SettingsSectionId,
} from '@atlas/core';
import type { PotentialSpot } from '@atlas/potential';
import { isRoutingProfile } from '@atlas/routing';
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Appearance, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { SeaGaps } from './src/layers/SeaGaps';
import { AnchorChip } from './src/boat/AnchorChip';
import { BoatResumeCard } from './src/boat/BoatResumeCard';
import { BoatScreen } from './src/boat/BoatScreen';
import { sayAboard, useBoatSession } from './src/boat/useBoatSession';
import { useBoatView } from './src/boat/useBoatView';
import { useMapOverlays } from './src/layers/useMapOverlays';
import { useOverlayLabels } from './src/layers/useOverlayLabels';
import { useOverlays } from './src/layers/useOverlays';
import { usePois } from './src/layers/usePois';
import { DEFAULT_VIEW, MapScene } from './src/map/MapScene';
import { useBootCamera } from './src/map/useBootCamera';
import { useMapPress } from './src/map/useMapPress';
import { useDepths } from './src/depth/useDepths';
import { useMapStyle } from './src/map/useMapStyle';
import { useMyPosition } from './src/map/useMyPosition';
import { useRouteFraming } from './src/map/useRouteFraming';
import { useTileSource } from './src/map/useTileSource';
import { AddStopSheet, NavStopTapCard } from './src/nav/AddStopSheet';
import { NavOverlay } from './src/nav/NavOverlay';
import { NavPipCard } from './src/nav/NavPipCard';
import { NavResumeCard } from './src/nav/NavResumeCard';
import { RoutePreview } from './src/nav/RoutePreview';
import { useNavigation } from './src/nav/useNavigation';
import {
  useNavigationDiagnostics,
  useNavigationDiagnosticState,
} from './src/nav/useNavigationDiagnostics';
import { useNavView } from './src/nav/useNavView';
import { PlaceOverlay } from './src/place/PlaceOverlay';
import { usePlaceSelection } from './src/place/usePlaceSelection';
import { FishHuntControls, FishHuntLists } from './src/potential/FishHuntOverlay';
import { useFishHunt } from './src/potential/useFishHunt';
import { withLocalSurfaces } from './src/regions/localSurfaces';
import { listLocalPacks, type LocalPack } from './src/regions/packs';
import { RegionPrompts } from './src/regions/RegionPrompts';
import { useChartOffline } from './src/regions/useChartOffline';
import { useKeepOffline } from './src/regions/useKeepOffline';
import { useOfflinePrefs } from './src/regions/useOfflinePrefs';
import { usePackDownloads } from './src/regions/usePackDownloads';
import { useAutoPackUpdate, usePackFreshness } from './src/regions/usePackFreshness';
import { useRegionDrawing } from './src/regions/useRegionDrawing';
import { useDirections } from './src/routing/useDirections';
import { useRoute } from './src/routing/useRoute';
import { useRouteSharing } from './src/routing/useRouteSharing';
import { useTransitPlanner, useTransitView } from './src/routing/useTransitView';
import { SatelliteOverlay } from './src/satellites/SatelliteOverlay';
import { useSatelliteView } from './src/satellites/useSatelliteView';
import { geoExplore } from './src/search/geoExplore';
import { SearchBar } from './src/search/SearchBar';
import { useServerOrigin } from './src/serverOrigin';
import { useSync } from './src/sync/useSync';
import { useTrackView } from './src/tracks/useTrackView';
import { AppSheets } from './src/ui/AppSheets';
import type { DestinationTarget } from './src/ui/DestinationCard';
import { ExploreSheet } from './src/ui/ExploreSheet';
import { LocateButton, OfflineBadge } from './src/ui/IdleChrome';
import { useScreenInsets } from './src/ui/insets';
import { MainMenuSheet } from './src/ui/MainMenuSheet';
import { MapActivityControls } from './src/ui/MapActivityControls';
import { MeasureSheet } from './src/ui/MeasureSheet';
import { MenuCluster } from './src/ui/MenuCluster';
import { Notices } from './src/ui/Notices';
import { OfflineRegionDrawControls } from './src/ui/OfflineRegionDrawControls';
import { POI_SHEET_PEEK, PoiListSheet } from './src/ui/PoiListSheet';
import {
  replacesMapChrome,
  usePrimarySurface,
  type PrimarySurfaceKind,
} from './src/ui/primarySurface';
import { RoutePanel } from './src/ui/RoutePanel';
import { ShareSheet } from './src/ui/ShareSheet';
import { theme } from './src/ui/theme';
import { TrackProfileSheet } from './src/ui/TrackProfileSheet';
import { TransitGuidance } from './src/ui/TransitGuidance';
import { savedPlaceTarget } from './src/ui/useDestination';
import { WeatherDock } from './src/ui/WeatherDock';
import { WeatherSheet } from './src/ui/WeatherSheet';
import { UpdateNotices } from './src/update/UpdateNotices';
import { useImports } from './src/useImports';
import { useUserData } from './src/useUserData';
import { useWeather } from './src/weather/useWeather';

/** Stable identity for "no shortlist", so a closed sheet never re-renders the scene. */
const EMPTY_SPOTS: readonly PotentialSpot[] = [];

/** One row of the activity controls stacked above the bottom edge. */
const CONTROL_ROW = 52;

/**
 * The Android shell: it puts the features together and decides which of them has the screen.
 * Each feature owns its state in its own folder (`usePlaceSelection`, `useTransitView`,
 * `useNavView`, `useSatelliteView`, `useFishHunt`, `useTrackView`).
 *
 * Those hooks are called here rather than inside the components that draw them, because
 * switching light/dark remounts the whole view tree: state kept in there would be lost.
 */
function AppInner() {
  const insets = useScreenInsets();
  const { top: topInset, bottom: bottomInset, side } = insets;
  const data = useUserData();
  useNoticeExpiry(data);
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
  const boatCruise = useBoatCruise(data);
  const route = useRoute(vehicle.vehicle, boatCruise.kn);
  const boat = useBoatSession(data, boatCruise);
  const transitPlanner = useTransitPlanner(route, data);
  // Reveal the position puck once any planner action has obtained a fix. This
  // includes the automatic "Directions" origin, not only the idle locate
  // button, so walking-route planning can show the live native compass.
  const [showPuck, setShowPuck] = useState(false);
  const revealPuck = useCallback(() => setShowPuck(true), []);
  const directions = useDirections(route, revealPuck);
  // The active profile and quick overlay state are device-local; the preferred
  // switcher layout syncs and is shared by Settings and the one-tap controls.
  const profilePreferences = useMapProfilePreferences(data);
  const profiles = useMapProfile(data, profilePreferences.profiles);
  useBoatMode(profiles.profile, route);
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
      poi: overlaysCtl.poiShown,
      poiCategories: overlaysCtl.poiCategories,
      buildings3d: view3d,
    }),
    [
      view3d,
      appearance.colorScheme,
      profiles.profile.id,
      mapStyleEditor.value,
      overlaysCtl.basemapOn,
      overlaysCtl.poiShown,
      overlaysCtl.poiCategories,
    ],
  );
  const serverOrigin = useServerOrigin();
  const regionJobs = useRegionPackJobs(data, serverOrigin);

  const [packs, setPacks] = useState<LocalPack[]>([]);
  const [packsRead, setPacksRead] = useState(false);
  // The one sheet that owns the screen. Taps, links and finished requests all
  // go through this coordinator, so two can never be open together.
  const primary = usePrimarySurface();
  const { surface } = primary;
  /** Open Settings, optionally straight into one section; the sheet owns the drill-down after. */
  const { open: openSurface, close: closeSurface, clear: clearSurface } = primary;
  const openSettings = useCallback(
    (section: SettingsSectionId | null = null, fromMenu = false) =>
      openSurface({ kind: 'settings', section, fromMenu }),
    [openSurface],
  );
  // Data sources that failed twice in a row, carry a finding, or are near
  // their quota — badged on the menu so nobody has to open Settings to learn
  // a layer died. GET /api/status never probes an upstream, so polling is free.
  const statusAlerts = useStatusAlerts(serverOrigin, true);
  // The measure / radius tool. While open it owns map taps — the same contract
  // web gives it — and its state is the shared useMeasure controller.
  const measure = useMeasure();
  const { open: measuring, addPoint: addMeasurePoint, setOpen: setMeasuring } = measure;
  const closeMeasure = useCallback(() => setMeasuring(false), [setMeasuring]);
  // The ruler opens from the menu alone; Back returns there, like the menu's sheets.
  const backFromMeasure = () => {
    closeMeasure();
    openSurface({ kind: 'menu' });
    return true;
  };
  const regionDrawing = useRegionDrawing();
  // Point the weather & conditions sheet is showing (null = closed).
  const weatherTarget = surface?.kind === 'weather' ? surface.at : null;
  const weather = useWeather(weatherTarget);
  const cameraRef = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);

  const place = usePlaceSelection({
    cameraRef,
    mapRef,
    insets,
    places: data.places,
    primary,
    routeActive: route.active,
    closeMeasure,
  });
  const { dest, destination, camera: selectionCamera } = place;
  const tracks = useTrackView(data, cameraRef, insets, primary, dest);
  // Where the map opens, where it is now, and remembering that for next launch.
  const camera = useBootCamera(data, cameraRef, place.onLinkPin, place.onLinkQuery);
  const { initialView, viewRef, mapZoom, getBias, mapViewport } = camera;
  const getMapCenter = useCallback(() => viewRef.current?.center ?? DEFAULT_VIEW.center, [viewRef]);
  const { onMapReady, release: releaseSelection } = selectionCamera;
  const mapReported = mapViewport !== null;
  useEffect(() => {
    if (mapReported) onMapReady();
  }, [mapReported, onMapReady]);

  const explore = useExploreBrowse(
    surface?.kind === 'explore',
    destination
      ? { name: destination.name, at: { lat: destination.lat, lng: destination.lng } }
      : null,
  );
  const currentExploreArea = useExploreArea(mapViewport);
  const pois = usePois(overlaysCtl, serverOrigin, mapViewport);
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
  const hunt = useFishHunt(overlaysCtl, serverOrigin, packs, camera, data, place);
  const { readyKey } = hunt;
  const overlays = useMemo(
    () =>
      // …and a surface the user kept offline is then pointed at the
      // pack's own tiles instead of the derive service.
      withLocalSurfaces(
        overlaysCtl.overlays.map((overlay) =>
          overlay.meta.derived && readyKey
            ? { ...overlay, sourceId: `${overlay.sourceId}--${readyKey}` }
            : overlay,
        ),
        packs,
        camera.viewCenter,
        tiles.preferOnline,
      ),
    [overlaysCtl.overlays, readyKey, packs, camera.viewCenter, tiles.preferOnline],
  );
  // The chips of whatever is currently drawn, for every layer the quarry switch does not own.
  // What makes Curiosities readable — every register in it is a filtered register.
  const layerFilters = useLayerFilters(overlaysCtl);
  const mapOverlays = useMapOverlays(overlays, serverOrigin, mapViewport);
  const { timeDockOn } = mapOverlays;
  const [weatherDockHeight, setWeatherDockHeight] = useState(0);
  const depths = useDepths(overlaysCtl, packs, serverOrigin, camera.viewCenter, mapViewport);
  const { depth } = overlaysCtl;
  const depthWatch = useDepthWatch({
    on: boat.phase === 'on',
    live: boat.status.state === 'live',
    fix: boat.fix,
    source: depths.source,
    depth,
    speak: sayAboard,
  });
  const satellites = useSatelliteView(overlays, serverOrigin, revealPuck);

  // Category candidates via the online explore endpoint with the downloaded
  // pack index as fallback (geoExplore) — shared by the mid-drive "add a stop"
  // panel (what is still ahead) and the planner's "stops along route" browse
  // (the whole route). Both sets of rules live in @atlas/app-hooks.
  const fetchNearbyStops = useCallback<FetchNearbyFn>(
    async (category, center, radiusM) =>
      (await geoExplore(packs, category, center, radiusM)).results,
    [packs],
  );
  const navActive = nav.phase !== 'idle';
  const boatView = useBoatView({
    boat,
    cameraRef,
    viewRef,
    insets,
    busy: place.planning || navActive,
    cardOpen: destination !== null,
    closeCard: dest.clear,
  });
  const boatOn = boatView.on;
  // A plan left open when the boat screen came up waits behind it.
  const planning = place.planning && !boatOn;
  /** Neither the planner nor a trip, by road or by boat, has the map. */
  const mapFree = !planning && !navActive && !boatOn;
  const transit = useTransitView({
    planner: transitPlanner,
    route,
    target: mapFree ? destination : null,
    cameraRef,
    viewRef,
    insets,
    dockWidth: selectionCamera.dockWidth,
  });
  const navView = useNavView({
    nav,
    route,
    data,
    profiles,
    cameraRef,
    insets,
    fetchNearby: fetchNearbyStops,
    startBoat: boat.start,
  });
  const { guiding, following, inPip } = navView;
  const attributionPosition = boatOn
    ? { top: topInset + 8, left: boatView.viewport.map.left + 8 }
    : navView.attributionPosition;
  const { landscape } = navView.viewport;
  const showOnPlan = useRouteFraming(
    cameraRef,
    nav,
    planning && !transit.plan.enabled ? route.paths?.[route.selectedPath] : undefined,
    route.profile === 'boat' ? route.waypoints : null,
    mapViewport,
    landscape,
    insets,
  );

  // ---- picking on the map ----

  const { onUserGesture: onNavCameraGesture, resumeFollow } = navView.camera;
  const { onUserGesture: onBoatCameraGesture } = boatView.camera;
  const { reviewing, endReview, pager } = hunt;
  const reviewingList = reviewing && !pager;
  const onMapGesture = useCallback(() => {
    onNavCameraGesture();
    onBoatCameraGesture();
    releaseSelection();
    // While reviewing a spot, keep its original list through camera moves.
    // Once back in the list, panning asks for results in the new view.
    if (reviewingList) endReview();
  }, [onNavCameraGesture, onBoatCameraGesture, releaseSelection, reviewingList, endReview]);
  // Mid-trip taps must not fly the camera away from the follow view — the
  // card opens where the puck already is. Idle, the point is panned clear of
  // the card at the zoom the user is already on (pickOnMap).
  const { pick: pickSatellite, clear: clearSatellite } = satellites;
  const pickPressTarget = useCallback(
    (target: DestinationTarget) => {
      clearSatellite();
      // The boat's camera keeps the map too, so its card opens where the boat already is.
      if (guiding || boatOn) dest.pickQuiet(target);
      else if (nav.phase !== 'exploring') dest.pickOnMap(target);
    },
    [guiding, boatOn, nav.phase, dest, clearSatellite],
  );
  const pickPoiTarget = boatOn ? dest.pickQuiet : dest.pickOnMap;
  const onPickPoi = useCallback(
    (result: PoiResult) => {
      pickPoiTarget({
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
    [pickPoiTarget],
  );
  const { keepFor } = explore;
  const onPickExplore = useCallback(
    (result: SearchResult) => {
      keepFor(result);
      closeSurface('explore');
      dest.pickResult(result);
    },
    [keepFor, closeSurface, dest],
  );
  const onPickSatellite = useCallback(
    (hit: { layerId: string; noradId: number }) => {
      if (pickSatellite(hit, getMapCenter())) dest.clear();
    },
    [dest, pickSatellite, getMapCenter],
  );
  // The answers can land after a trip has begun, whose follow camera then owns the map.
  const { showIdentify: showDestinationIdentify } = dest;
  const showIdentify = useCallback(
    (at: LatLng, groups: OverlayIdentifyGroup[], sameSpotM: number) =>
      showDestinationIdentify(at, groups, sameSpotM, !navActive && !boatOn),
    [showDestinationIdentify, navActive, boatOn],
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
    // Cards of their own, which would cover the boat's speed.
    pickSatellite: boatOn ? undefined : onPickSatellite,
    spots: hunt.spotsOpen && !boatOn ? hunt.shortlist.spots : undefined,
    pickSpot: hunt.pickSpotById,
    pickLake:
      hunt.lake.canSelect && !boatOn
        ? (at) => {
            dest.clear();
            endReview();
            hunt.lake.select(at);
          }
        : undefined,
    exploreResults: explore.results,
    pickExplore: onPickExplore,
    poiResults: pois.results,
    pickPoi: onPickPoi,
    leadingIdentify: mapOverlays.weatherAtTap,
    depthAt: depths.depthAt,
    chart: overlaysCtl.chart,
  });
  // A tool that owns the map must own both gestures, or the other one drops a
  // destination pin behind its sheet: a long press measures too, like it adds a
  // stop while planning. True when the point went to such a tool, or to nothing.
  const { drawing: drawnRegion, addPoint: addRegionPoint } = regionDrawing;
  const { coversCard: transitCoversCard } = transit;
  // `addMeasurePoint` keeps its identity across mode changes (it reads the mode through
  // a ref), so these handlers stay stable while the tool is open.
  const { takeTap: takeBoatTap } = boatView;
  const overboard = boat.mob !== null;
  const takenByTool = useCallback(
    (point: LatLng): boolean => {
      if (takeBoatTap(point)) return true;
      // Overboard, the map is only the way back.
      if (overboard) return true;
      if (measuring) addMeasurePoint(point);
      else if (transitCoversCard) return true;
      else if (drawnRegion) addRegionPoint(point);
      else return false;
      return true;
    },
    [
      takeBoatTap,
      overboard,
      measuring,
      addMeasurePoint,
      transitCoversCard,
      drawnRegion,
      addRegionPoint,
    ],
  );
  const onMapPress = useCallback(
    (point: LatLng, pixel: { x: number; y: number }) => {
      if (takenByTool(point)) return;
      // Collections stands over a live map: a tap past it closes it, as the dimmed backdrop
      // used to, and still does what a tap on the map does.
      closeSurface('collections');
      onRegularMapPress(point, pixel);
    },
    [takenByTool, onRegularMapPress, closeSurface],
  );
  const onPickPoint = useCallback(
    (point: LatLng) => {
      if (takenByTool(point)) return;
      closeSurface('collections');
      closeSurface('menu');
      onRegularPickPoint(point);
    },
    [takenByTool, onRegularPickPoint, closeSurface],
  );

  // ---- actions ----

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
  const { getTrackData } = data;
  const { planTrack, followTrack, editGarminCourse } = useTrackActions({
    getTrackData,
    route,
    nav,
    garmin,
    startBoat: boat.start,
  });
  const { importTracks, importInatur } = useImports(serverOrigin, data);
  // Before the first settled camera event, the boot view is what the map is
  // showing; DEFAULT_VIEW covers the moment before even that resolves.
  const getShownView = useCallback(
    () => viewRef.current ?? initialView ?? DEFAULT_VIEW,
    [viewRef, initialView],
  );
  const { exportRoute, shareLink } = useRouteSharing(route, serverOrigin, getShownView);
  const locate = useMyPosition({
    cameraRef,
    viewRef,
    showPuck,
    revealPuck,
    following,
    resumeFollow,
  });
  const directionsTo = (to: LatLng, name?: string) => {
    dest.clear();
    directions.planTo(to, name);
  };
  const { back: goBackSurface } = primary;
  const backSurface = useCallback(
    (kind: PrimarySurfaceKind) => {
      // The menu is hidden while planning or navigating: going back to it then would
      // leave it open, unseen, until the trip ends.
      if (mapFree) goBackSurface(kind);
      else closeSurface(kind);
      return true;
    },
    [mapFree, closeSurface, goBackSurface],
  );

  // ---- who has the screen ----

  // A bottom sheet owns the lower screen while open. Hide the idle map chrome
  // below it instead of letting later-rendered buttons float over its content.
  const idleSheetOpen =
    replacesMapChrome(surface) ||
    boatView.anchorOpen ||
    measuring ||
    destination !== null ||
    satellites.selection !== null ||
    drawnRegion !== null;
  // Idle map actions are one region with one visibility rule. Navigation owns
  // that region from route startup through arrival/error, not only while its
  // follow camera is running.
  const showIdleChrome = mapFree && !idleSheetOpen;
  // The planner and guidance own the map and draw above Collections; it is modal over them.
  const favoritesOverMap = mapFree && transit.plan.guidanceTrip === null;
  // One bottom sheet at a time: the list waits under a primary one, and comes back.
  const fieldSheetShown = mapFree && !replacesMapChrome(surface);
  // ---- offline packs and the map style ----

  const refreshPacks = useCallback(() => {
    void listLocalPacks().then((next) => {
      setPacks(next);
      setPacksRead(true);
    });
  }, []);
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
  const keepOffline = useKeepOffline(
    serverOrigin,
    hunt.derived,
    mapViewport,
    hunt.viewKept,
    downloads,
    primary,
  );
  const chartOffline = useChartOffline({
    data,
    jobs: regionJobs,
    packs,
    packsRead,
    chart: overlaysCtl.catalog.find((meta) => meta.id === NAUTICAL_CHART_ID),
    viewport: mapViewport,
    center: camera.viewCenter,
    downloads,
    primary,
  });
  const { here: keptChart } = chartOffline;
  const oldChart = keptChart?.old
    ? {
        ageDays: keptChart.ageDays,
        label: keptChart.label,
        progress: chartOffline.progress,
        refresh: () => chartOffline.refresh(keptChart.manifest),
      }
    : null;

  // MapActivityControls stacks a row per quarry and filter switch over its
  // bottom row; the weather dock sits above all of them, and the scale bar and
  // compass step up over the dock.
  const activityRows =
    (hunt.targets.groups.length > 0 ? 1 : 0) + (layerFilters.groups.length > 0 ? 1 : 0);
  const controlsTop = bottomInset + 24 + CONTROL_ROW * (1 + activityRows);
  const dockLift = timeDockOn ? weatherDockHeight + 6 : 0;
  const poiListOn = showIdleChrome && overlaysCtl.poiShown;
  // The POI selector is the peeked list sheet, which stands on the same rows the
  // weather dock does — and above the dock when both are up. MapActivityControls already
  // counts its trigger/activity rows, so its menus need only what is stacked above those, or
  // the rows are counted twice and the layer list loses a large part of the screen.
  const poiMenuLift = poiListOn ? POI_SHEET_PEEK + dockLift : 0;
  // The scale bar and compass step over whichever reaches higher.
  const chromeLift = Math.max(
    showIdleChrome && (timeDockOn || overlaysCtl.poiShown)
      ? weatherDockHeight + CONTROL_ROW * activityRows
      : 0,
    poiListOn ? poiMenuLift + CONTROL_ROW * activityRows : 0,
  );

  // Route planning and guidance both repurpose map taps, so the measure tool
  // cannot stay open into either: its sheet is hidden there, and a hidden tool
  // still owning taps would swallow every stop the planner expects.
  useEffect(() => {
    if (measuring && !mapFree) closeMeasure();
  }, [measuring, mapFree, closeMeasure]);
  // The boat screen comes up over whatever was open, and nothing of it may come
  // back by itself when the trip ends.
  const { clear: clearDestination } = dest;
  const { cancel: cancelRegionDrawing } = regionDrawing;
  const boatHasScreen = boatOn || boatView.anchorOpen;
  useEffect(() => {
    if (!boatHasScreen) return;
    clearSurface();
    clearDestination();
    clearSatellite();
    cancelRegionDrawing();
  }, [boatHasScreen, clearSurface, clearDestination, clearSatellite, cancelRegionDrawing]);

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
        {...mapOverlays.scene}
        overlayOrigin={serverOrigin}
        depthDraw={depths.draw}
        safeDepthM={depth.safeM}
        dark={appearance.colorScheme === 'dark'}
        fishingLake={hunt.lake.lake}
        satellites={satellites.satellites}
        starlink={satellites.starlink}
        chromeLift={chromeLift}
        spots={hunt.spotsOpen ? hunt.shortlist.spots : EMPTY_SPOTS}
        selectedSpotId={hunt.pager?.spot.id}
        exploreResults={explore.results}
        poiResults={pois.results}
        measure={measuring ? measure.features : null}
        trackGeo={tracks.geometry}
        libraryMatches={tracks.matchFeatures}
        onPickLibraryMatch={tracks.pickMatch}
        selectedTrackId={mapFree ? (tracks.selected?.track.id ?? null) : null}
        selectedTrackGeo={mapFree ? tracks.selectedGeometry : null}
        onSelectTrack={tracks.pickOnMap}
        offlineRegionCorner={drawnRegion?.corner ?? null}
        offlineRegionBbox={drawnRegion?.bbox ?? null}
        nav={nav}
        route={route}
        boat={boatView}
        transit={transit.plan}
        serviceRoute={transit.nearby.route}
        onSelectServiceStop={transit.nearby.selectStop}
        nearbyStops={transit.nearby.stops?.features ?? null}
        onPickNearbyStop={transit.nearby.revealStop}
        destination={destination}
        visiblePlaces={visiblePlaces}
        pinLabels={pinLabels.features}
        showPuck={showPuck}
        suppressPuck={navView.puck.suppressNative || boatOn}
        // NavChrome owns the screen-fixed chevron full-screen, but that whole
        // chrome is absent in PiP. Anchor a smaller dot to the live map there
        // so the compact cartography still has an unmistakably moving puck.
        navDot={inPip ? (nav.state?.snapped ?? nav.position) : navView.puck.dot}
        // Switching light/dark remounts the scene (keyed on colorScheme) to
        // reload the restyled map; boot that fresh scene at wherever the camera
        // already is, not back at the persisted launch view — otherwise a theme
        // toggle jumps the map. viewRef holds the latest settled camera.
        initialView={viewRef.current ?? initialView}
        showIdleChrome={showIdleChrome}
        view3d={view3d}
        onToggleView3d={toggleView3d}
        inPip={inPip}
        onMapRect={navView.pip.setMapRect}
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
        <NavPipCard nav={nav} {...navView.window} />
      ) : (
        <>
          {drawnRegion ? (
            <OfflineRegionDrawControls
              corner={drawnRegion.corner}
              bbox={drawnRegion.bbox}
              topInset={topInset}
              bottomInset={bottomInset}
              onReset={regionDrawing.begin}
              onCancel={regionDrawing.cancel}
              onBuild={regionDrawing.finish}
            />
          ) : null}

          <BoatScreen
            view={boatView}
            depth={depth}
            depthWatch={depthWatch}
            insets={insets}
            target={destination}
            onCloseTarget={dest.clear}
          />
          {/* A watch is on wherever the map is shown (docs/BOAT.md B18). */}
          {!boatView.owns && !navActive ? (
            <View
              style={[
                styles.anchorChip,
                { top: topInset + 8, left: side.left + 84, right: side.right + 12 },
              ]}
              pointerEvents="box-none"
            >
              <AnchorChip anchor={boatView.anchor} />
            </View>
          ) : null}

          <NavOverlay
            view={navView}
            insets={insets}
            onMark={navDiagnostics.enabled ? navDiagnostics.mark : undefined}
          />

          {/* Search shares the bottom-sheet model and stays above the keyboard;
          hidden while navigating because the guidance UI owns the screen. */}
          {surface?.kind === 'search' && mapFree ? (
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
            <LocateButton
              bottom={bottomInset + 24}
              right={side.right + 12}
              onPress={() => void locate()}
            />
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
              onExplore={navView.startExplorer}
              boating={route.profile === 'boat'}
            />
          ) : null}

          {showIdleChrome && timeDockOn ? (
            <WeatherDock
              maps={mapOverlays.maps}
              title={mapOverlays.title}
              // Above the bottom control row and the activity rows stacked on it.
              bottom={controlsTop}
              onHeight={setWeatherDockHeight}
              sky={mapOverlays.sky}
              lightningOn={mapOverlays.lightningOn}
              auroraOn={mapOverlays.auroraOn}
              daylight={mapOverlays.daylight}
            />
          ) : null}

          {poiListOn ? (
            <PoiListSheet
              list={pois.list}
              categories={overlaysCtl.poiCategories}
              loading={pois.loading}
              error={pois.error}
              tooWide={pois.tooWide}
              onToggleCategory={overlaysCtl.togglePoiCategory}
              onShowAll={overlaysCtl.showAllPoiCategories}
              onPick={onPickPoi}
              bottomInset={controlsTop + dockLift}
            />
          ) : null}

          {showIdleChrome ? (
            <MapActivityControls
              // The POI list stands where these menus would open.
              menuLift={poiMenuLift}
              oldChart={oldChart}
              depthDates={depths.dates}
              profile={profiles}
              visibleProfiles={profilePreferences.visibleProfiles}
              overlays={overlaysCtl}
              hunt={hunt}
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
            <OfflineBadge tiles={tiles} stale={packStale} position={attributionPosition} />
          ) : null}
          <Notices data={data} insets={insets} />
          <FishHuntControls hunt={hunt} insets={insets} mapFree={mapFree} />
          <UpdateNotices storage={data.storage} topInset={topInset} />
          {showIdleChrome ? (
            <SeaGaps
              gaps={mapOverlays.seaGaps}
              top={insets.top + 60}
              left={insets.side.left + 12}
              right={insets.side.right + 72}
            />
          ) : null}

          <FishHuntLists
            hunt={hunt}
            insets={insets}
            saveEnabled={data.status === 'ready'}
            mapFree={mapFree}
            sheetShown={fieldSheetShown}
          />

          <SatelliteOverlay view={satellites} getCenter={getMapCenter} bottomInset={bottomInset} />

          {/* A track row's other half: the climb, under the shape the camera
          has just framed. Stands down while planning or navigating, like every
          other map sheet. */}
          <TrackProfileSheet
            track={mapFree ? (tracks.selected?.track ?? null) : null}
            data={tracks.selected?.data ?? null}
            onClose={tracks.close}
            bottomInset={bottomInset}
          />

          <MainMenuSheet
            visible={surface?.kind === 'menu' && mapFree}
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
              explore.release();
              openSurface({ kind: 'explore', fromMenu: true });
            }}
            onOpenMeasure={() => measure.setOpen(true)}
            // The badge points at the data sources: open on them while it shows.
            onOpenSettings={() => openSettings(statusAlerts.length > 0 ? 'system' : null, true)}
            onPlanBoatRoute={route.profile === 'boat' ? () => void route.start() : undefined}
            alertSummary={statusAlerts.length > 0 ? alertsSummary(statusAlerts) : null}
            bottomInset={bottomInset}
          />

          {/* The ruler and range rings. A map sheet, because the next tap is
          meant to land on the map behind it. */}
          <MeasureSheet
            visible={measuring && mapFree}
            measure={measure}
            onBack={backFromMeasure}
            bottomInset={bottomInset}
          />

          {/* Mid-drive quick add-a-stop: category sheet from the banner's +, and a
          one-question card for a tapped place. */}
          <AddStopSheet ctl={navView.addStop} bottomInset={bottomInset} />
          {destination && guiding && !navView.addStop.open ? (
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
          {navView.resume.resumable && showIdleChrome ? (
            <NavResumeCard
              trip={navView.resume.resumable}
              bottom={bottomInset + 16}
              left={side.left + 12}
              right={side.right + 12}
              onResume={navView.resume.resume}
              onDismiss={navView.resume.dismiss}
            />
          ) : null}

          {boat.resumable && !navView.resume.resumable && showIdleChrome ? (
            <BoatResumeCard
              route={boat.resumable}
              bottom={bottomInset + 16}
              left={side.left + 12}
              right={side.right + 12}
              onResume={boat.resume}
              onDismiss={boat.dismissResume}
            />
          ) : null}

          <PlaceOverlay
            place={place}
            hunt={hunt}
            transit={transit}
            data={data}
            packs={packs}
            primary={primary}
            userAt={pois.userAt}
            cardShown={mapFree}
            bottomInset={bottomInset}
            onDirections={directionsTo}
          />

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
            visible={surface?.kind === 'explore' && mapFree}
            packs={packs}
            getCenter={getBias}
            currentArea={currentExploreArea}
            zoom={mapZoom}
            profileId={profiles.profile.id}
            settings={data}
            onPick={onPickExplore}
            onResultsChange={explore.setResults}
            onClose={() => {
              closeSurface('explore');
              explore.clear();
            }}
            onBack={() => {
              explore.clear();
              return backSurface('explore');
            }}
            bottomInset={bottomInset}
          />

          <ShareSheet
            target={place.shareTarget}
            zoom={viewRef.current?.zoom ?? 14}
            onClose={() => place.setShareTarget(null)}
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
            mapBbox={mapViewport?.bbox ?? null}
            onLibraryMatchesChange={tracks.setMatches}
            onRevealedCollectionItem={primary.revealed}
            onRevealCollectionItem={(target) =>
              openSurface({ kind: 'collections', reveal: target })
            }
            onShowSavedTrack={(id) => {
              clearSurface();
              tracks.showWhenListed(id);
            }}
            keepOffline={keepOffline.controls}
            chartOffline={chartOffline}
            depthDates={depths.dates}
            overlays={overlaysCtl}
            profilePreferences={profilePreferences}
            activeProfileId={profiles.profile.id}
            onPickProfile={onPickMapProfile}
            tiles={tiles}
            appearance={appearance}
            mapStyleEditor={mapStyleEditor}
            navPrefs={navView.prefs}
            vehicle={vehicle}
            transitPreferences={transit.preferences}
            pinLabels={pinLabels}
            navDiagnostics={navDiagnostics}
            pip={navView.pip}
            regionJobs={regionJobs}
            downloads={downloads}
            offlinePrefs={offlinePrefs}
            onDrawRegion={() => {
              closeSurface('settings');
              regionDrawing.begin();
            }}
            onPickDestination={dest.pick}
            onDirectionsTo={directionsTo}
            onShowTrack={tracks.show}
            onPlanTrack={planTrack}
            onFollowTrack={(track) => void followTrack(track)}
            onShare={place.setShareTarget}
            onEditGarminCourse={(id) => void editGarminCourse(id)}
            onImportTracks={importTracks}
            onImportInatur={importInatur}
          />
          <RegionPrompts
            keep={keepOffline}
            chart={chartOffline}
            drawing={regionDrawing}
            onBuild={(name, bbox) => {
              openSettings('offline');
              void regionJobs.create(name, bbox);
            }}
          />
          {planning ? (
            <RoutePanel
              route={route}
              cruise={boatCruise}
              depth={depth}
              depthSource={depths.source}
              onShowPlace={showOnPlan}
              onShowChart={
                overlaysCtl.chart ||
                !overlaysCtl.catalog.some((meta) => meta.id === NAUTICAL_CHART_ID)
                  ? undefined
                  : () => overlaysCtl.toggle(NAUTICAL_CHART_ID)
              }
              transit={transit.plan}
              packs={packs}
              places={data.places}
              collections={data.collections}
              getBias={getBias}
              fetchNearby={fetchNearbyStops}
              onExport={exportRoute}
              onShareLink={shareLink}
              onSaveTrack={async (trackData, name, collectionId, metadata) =>
                (await data.saveTrack(trackData, name, collectionId, metadata)) !== null
              }
              onNavigate={navView.startNavigation}
              onOpenVehicleSettings={() => openSettings('navigation')}
              tollVehicle={vehicle.tollVehicle}
              garmin={garmin}
              onOpenGarminSettings={() => openSettings('account')}
              onShowTransitTrip={transit.showTrip}
              onStartTransitGuidance={transit.startGuidance}
              getMyLocation={directions.getMyLocation}
              locatingOrigin={directions.locatingOrigin}
              bottomInset={bottomInset}
            />
          ) : null}
          {transit.plan.guidanceTrip ? (
            <TransitGuidance
              trip={transit.plan.guidanceTrip}
              onStop={transit.stopGuidance}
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
  anchorChip: { position: 'absolute' },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surface,
  },
  loadingText: { color: theme.text },
});

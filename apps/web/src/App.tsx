import {
  atlasShareUrl,
  clampExploreRadiusM,
  decodeMapHash,
  fmtDistanceM,
  garminActivityLabel,
  haversineM,
  mapProfile,
  visibleOnMap,
  poiResultTarget,
  poiTilesUrl,
  placeTargetTitle,
  searchKindLabel,
  resolveInaturOffer,
  savedPlaceAt,
  SATELLITES_ID,
  DAYLIGHT_ID,
  MAP_3D_PITCH_DEG,
  MAP_3D_VIEW_SETTING,
  STARLINK_ID,
  type ColorScheme,
  type LatLng,
  type MapViewState,
  type NearbyPlaceArticle,
  type OverlayIdentifyGroup,
  type PlaceTarget,
  type PoiResult,
  type PoiTileResults,
  type SearchResult,
  type MainSearchResult,
  type CollectionRevealTarget,
  type SettingsSectionId,
  shareFormats,
  type ShareFormat,
} from '@atlas/core';
import {
  useMapProfile,
  useMapProfilePreferences,
  useMapStyleEditor,
  useMeasure,
  useNavAddStop,
  useNavPrefs,
  useVehicleProfile,
  usePinLabels,
  useTransitPreferences,
  useBestSpots,
  type BestSpotsState,
  useStandBoard,
  type StandBoardRow,
  useNavProfileReturn,
  useNavResume,
  planFromHash,
  useRoutePlanPersistence,
  usePotential,
  useFishingLake,
  usePotentialExplain,
  usePotentialTarget,
  usePoiList,
  usePoiViewport,
  useLayerFilters,
  usePlanningAreas,
  useThemeMode,
  usePersistedSetting,
  useWeatherGrid,
  useWeatherMaps,
  useDaylight,
  useSkyLayers,
  quickAccessTiles,
  type FetchNearbyFn,
  type PotentialView,
  type PoiViewportFetch,
} from '@atlas/app-hooks';
import {
  AURORA_FORECAST_ID,
  LIGHTNING_OBSERVATIONS_ID,
  weatherPointIdentify,
  weatherPointUrl,
  type WeatherPointSample,
} from '@atlas/conditions';
import type { TransitTrip } from '@atlas/transit';
import { spotPlaceDraft, type PotentialSpot, type ShoreSpot } from '@atlas/potential';
import { trackBounds, type TrackData } from '@atlas/gpx';
import {
  isRoutingProfile,
  routePathToTrackData,
  trackLine,
  trackToRouteLegs,
  type RoutingProfile,
} from '@atlas/routing';
import { trainOf, type SatelliteOmm } from '@atlas/satellites';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import maplibregl from 'maplibre-gl';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView } from './MapView.js';
import { MeasureTool } from './MeasureTool.js';
import {
  CompassIcon,
  CrosshairIcon,
  NavArrowIcon,
  NorthIcon,
  RulerIcon,
  SettingsIcon,
  StarIcon,
  SunIcon,
} from './icons.js';
import { ExplorePanel, type ExploreArea } from './explore/ExplorePanel.js';
import { WeatherDock } from './weather/WeatherDock.js';
import { LayerFilterSwitch } from './layers/LayerFilterSwitch.js';
import { LayerQuickSwitch } from './layers/LayerQuickSwitch.js';
import { PotentialPill } from './potential/PotentialPill.js';
import { PotentialTargetSwitch } from './potential/PotentialTargetSwitch.js';
import { SpotsButton, SpotsPanel } from './potential/SpotsPanel.js';
import { ShorePanel } from './potential/ShorePanel.js';
import { StandBoardButton, StandBoardPanel } from './potential/StandBoardPanel.js';
import { MapProfileSwitch } from './layers/MapProfileSwitch.js';
import { TerrainControl } from './layers/TerrainControl.js';
import { useLayerCatalog } from './layers/useLayerCatalog.js';
import { useCameraPersistence } from './map/useCameraPersistence.js';
import { useNavLayers } from './map/useNavLayers.js';
import { useOverlayIdentify, useOverlayLabels, useOverlayLayers } from './map/useOverlayLayers.js';
import { useFishingLakeOutline, useLakeDepthLayer } from './map/useLakeLayers.js';
import { useHuntingFieldsLayer } from './map/useHuntingFieldsLayer.js';
import { useHeightRestrictionsLayer } from './map/useHeightRestrictionsLayer.js';
import { usePublicToiletsLayer } from './map/usePublicToiletsLayer.js';
import { useIceObservationsLayer } from './map/useIceObservationsLayer.js';
import { useSatellitesLayer } from './map/useSatellitesLayer.js';
import { useExploreLayer } from './map/useExploreLayer.js';
import { usePoiLayer } from './map/usePoiLayer.js';
import { useSpeedCameraLayer } from './map/useSpeedCameraLayer.js';
import { useTrafficLayer } from './map/useTrafficLayer.js';
import { useParkingAreasLayer } from './map/useParkingAreasLayer.js';
import { useRoadCamerasLayer } from './map/useRoadCamerasLayer.js';
import { useRoadWeatherLayer } from './map/useRoadWeatherLayer.js';
import {
  useWeatherGridViewport,
  useWeatherValueLabels,
  useWindParticles,
} from './map/useWeatherGridLayers.js';
import { useWeatherMapLayer } from './map/useWeatherMapLayer.js';
import { useDaylightLayer } from './map/useDaylightLayer.js';
import { useWeatherWarningsLayer } from './map/useWeatherWarningsLayer.js';
import { useAvalancheDangerLayer } from './map/useAvalancheDangerLayer.js';
import { useLightningLayer } from './map/useLightningLayer.js';
import { useTransitVehicleLayer } from './map/useTransitVehicleLayer.js';
import { usePinLabelLayer } from './map/usePinLabelLayer.js';
import { useSavedStandLayer } from './map/useSavedStandLayer.js';
import { useSpotLayer } from './map/useSpotLayer.js';
import { useRouteLayers } from './map/useRouteLayers.js';
import { useNearbyStopLayers } from './map/useNearbyStopLayers.js';
import { useServiceRouteLayers } from './map/useServiceRouteLayers.js';
import { useTransitLayers } from './map/useTransitLayers.js';
import { TransitSheets } from './transit/NearbyTransit.js';
import { useNearbyTransit } from './transit/useNearbyTransit.js';
import { useSelectionCamera } from './map/useSelectionCamera.js';
import { useShareHash } from './map/useShareHash.js';
import { useTrackLayers } from './map/useTrackLayers.js';
import { NavAddStopPanel, NavStopTapCard } from './nav/NavAddStop.js';
import { NavBanner } from './nav/NavBanner.js';
import { RoutePreview } from './nav/RoutePreview.js';
import { useTunnelDim } from './nav/useTunnelDim.js';
import { useWebNavigation } from './nav/useWebNavigation.js';
import { getMyLocation } from './routing/geolocate.js';
import { useDirections } from './routing/useDirections.js';
import { useRoute } from './routing/useRoute.js';
import { useTransitPlan } from './routing/useTransit.js';
import { prepareWebTransitAlarms, TransitGuidance } from './transit/TransitGuidance.js';
import { PlaceCard } from './place/PlaceCard.js';
import { PlaceEditDialog } from './place/PlaceEditDialog.js';
import { PoiViewportPanel } from './poi/PoiViewportPanel.js';
import { SatellitePassCard } from './satellites/SatellitePassCard.js';
import { SearchBox } from './SearchBox.js';
import { StorageBanner } from './storage/StorageBanner.js';
import { type ImportOptions, type ImportResult, useUserData } from './storage/useUserData.js';
import { useSync } from './sync/useSync.js';
import {
  alertsSummary,
  garminCourseProfile,
  libraryTrackProfile,
  libraryTrackStart,
  useGarmin,
  useStatusAlerts,
} from '@atlas/app-hooks';
import { useWeather } from './weather/useWeather.js';
import { useWeatherTarget } from './weather/useWeatherTarget.js';

const NO_MAP_TRACKS: TrackRecord[] = [];

// The side/overlay panels are code-split: none of them is needed for the
// initial map render, and Sidebar pulls in the GPX/KML import machinery.
const Sidebar = lazy(() => import('./Sidebar.js').then((m) => ({ default: m.Sidebar })));
const RoutePanel = lazy(() =>
  import('./routing/RoutePanel.js').then((m) => ({ default: m.RoutePanel })),
);
const ElevationProfile = lazy(() =>
  import('./ElevationProfile.js').then((m) => ({ default: m.ElevationProfile })),
);
const WeatherPanel = lazy(() =>
  import('./weather/WeatherPanel.js').then((m) => ({ default: m.WeatherPanel })),
);
const SettingsPanel = lazy(() =>
  import('./settings/SettingsPanel.js').then((m) => ({ default: m.SettingsPanel })),
);
const DEFAULT_VIEW: MapViewState = { center: { lat: 59.91, lng: 10.75 }, zoom: 5 }; // Oslo

/**
 * How near an overlay's answer must land, on screen, to belong to the card that
 * is already open. A finger/cursor-sized radius — the same idea as Android's
 * pin tap tolerance.
 */
const IDENTIFY_SAME_SPOT_PX = 40;

// Decoded once at startup; afterwards the map keeps the hash in sync. A share
// link (hash) always wins over the persisted last view.
const hashView = decodeMapHash(window.location.hash);
const initialView = hashView ?? DEFAULT_VIEW;
// A plan carried by the link the user opened; restored once storage is ready.
const linkedPlan = hashView?.route ? planFromHash(hashView.route) : null;

/**
 * The toolbar drawers. They are all `min(340px, 100vw - 24px)` wide and
 * anchored to one of the two top corners, so at phone width any two of them
 * cover each other — which makes "at most one is open" a property of the
 * layout, not a preference. One value carries it; five independent booleans
 * meant every toolbar button hand-closed a different subset of the others.
 */
type PanelId = 'collections' | 'explore' | 'settings';

interface SatelliteSelection {
  layerId: typeof SATELLITES_ID | typeof STARLINK_ID;
  noradId: number;
  observer: LatLng;
  observerSource: 'map' | 'location';
}

/** Room for the elevation profile a framed track opens along the bottom edge. */
const PROFILE_PANEL_PX = 230;

/**
 * Padding that frames a track in the part of the map left visible: beside the sidebar it was
 * picked from and above the profile it opens. Dropped for a side that has no such room — a
 * phone's sidebar spans the map, and a short window cannot spare the profile's height.
 */
function trackFramePadding(map: maplibregl.Map): maplibregl.PaddingOptions {
  const frame = map.getContainer().getBoundingClientRect();
  const panel = document.querySelector('.sidebar')?.getBoundingClientRect();
  const covered = panel ? Math.max(0, panel.right - frame.left) : 0;
  return {
    top: 60,
    right: 60,
    bottom: frame.height > 600 ? PROFILE_PANEL_PX : 60,
    left: covered < frame.width * 0.6 ? covered + 60 : 60,
  };
}

function useSystemColorScheme(): ColorScheme {
  const query = '(prefers-color-scheme: dark)';
  const [scheme, setScheme] = useState<ColorScheme>(() =>
    window.matchMedia(query).matches ? 'dark' : 'light',
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setScheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  return scheme;
}

export function App() {
  const [pin, setPin] = useState<LatLng | null>(initialView.pin ?? null);
  // The spot the place card is describing — a pin, saved place, POI or search
  // hit, all normalised to one PlaceTarget. Null = no card.
  const [target, setTarget] = useState<PlaceTarget | null>(
    initialView.pin ? { source: 'pin', position: initialView.pin } : null,
  );
  const [satelliteSelection, setSatelliteSelection] = useState<SatelliteSelection | null>(null);
  // Shared by the pass list and the footprint drawn on the map — see
  // SatellitePassCardProps.minElevationDeg.
  const [satelliteMinElevation, setSatelliteMinElevation] = useState(10);
  const [satelliteLocating, setSatelliteLocating] = useState(false);
  const [satelliteLocationError, setSatelliteLocationError] = useState(false);
  // Only set once the user asks to be located; the card shows distances from it.
  const [userAt, setUserAt] = useState<LatLng | null>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  // Every pick, from wherever, puts its pin in the map the place card leaves open.
  const focusSelection = useSelectionCamera(map, target?.position ?? null);
  // A link's own view stands, unless the card it opens would cover its pin.
  useEffect(() => {
    if (map && initialView.pin) focusSelection(initialView.pin, { mode: 'ifHidden' });
  }, [map, focusSelection]);
  // Turns the reset-north needle with the map.
  const [mapBearing, setMapBearing] = useState(0);
  useEffect(() => {
    if (!map) return;
    const onRotate = () => setMapBearing(map.getBearing());
    onRotate();
    map.on('rotate', onRotate);
    return () => {
      map.off('rotate', onRotate);
    };
  }, [map]);
  const [locateRequest, setLocateRequest] = useState(0);
  // The saved place whose editor is open, and the one the Collections tree
  // should reveal — both by id, so a rename or a delete elsewhere is followed
  // rather than leaving a stale copy of the record on screen.
  const [editPlaceId, setEditPlaceId] = useState<string | null>(null);
  const [revealItem, setRevealItem] = useState<CollectionRevealTarget | null>(null);
  // Which drawer is open — see {@link PanelId}. The named booleans below are
  // read-only views of it, so the render tree still says which panel it means.
  const [panel, setPanel] = useState<PanelId | null>(null);
  const togglePanel = useCallback(
    (id: PanelId) => setPanel((current) => (current === id ? null : id)),
    [],
  );
  const closePanels = useCallback(() => setPanel(null), []);
  const sidebarOpen = panel === 'collections';
  const settingsOpen = panel === 'settings';
  // Which tab Settings opens on. Only ever set by a deep link from elsewhere —
  // the panel owns its own tab once it is up, so this seeds the mount and is
  // not a second source of truth for what is showing.
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance');
  const openVehicleSettings = useCallback(() => {
    setSettingsSection('navigation');
    setPanel('settings');
  }, []);
  const openProfileSettings = useCallback(() => {
    setSettingsSection('profiles');
    setPanel('settings');
  }, []);
  const openGarminSettings = useCallback(() => {
    setSettingsSection('account');
    setPanel('settings');
  }, []);
  // Sources that failed twice in a row, carry a finding, or are near their
  // quota: badged on the Settings button, so nobody has to open Status to learn
  // a layer died. GET /api/status never probes an upstream, so polling is free.
  const statusAlerts = useStatusAlerts('', true);
  // The ordinary opener. Resets the tab, so a Settings opened from the sidebar
  // never inherits the section a previous deep link asked for.
  const toggleSettings = useCallback(() => {
    // The badge points at System: open on it while there is something to see.
    setSettingsSection(statusAlerts.length > 0 ? 'system' : 'appearance');
    togglePanel('settings');
  }, [togglePanel, statusAlerts.length]);
  const exploreOpen = panel === 'explore';
  const [exploreResults, setExploreResults] = useState<SearchResult[]>([]);
  const [exploreSelection, setExploreSelection] = useState<string | null>(null);
  // The two drawers anchored top-left, where the potential bar also lives.
  const leftPanelOpen = sidebarOpen || exploreOpen;

  // Escape closes the open drawer, as the close button does. It waits its turn
  // behind everything stacked on top: a quick switcher or row menu marks the
  // key handled, a field keeps Escape for clearing itself, and a modal dialog
  // or confirmation owns it outright.
  useEffect(() => {
    if (!panel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const from = event.target instanceof Element ? event.target : null;
      if (from?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[aria-modal="true"], [role="alertdialog"]')) return;
      if (panel === 'explore') {
        setExploreResults([]);
        setExploreSelection(null);
      }
      setPanel(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [panel]);

  // Opening a drawer keeps the map where the user left it — unless the drawer
  // lands on the selected location, which is then panned sideways into the
  // middle of the map still in view. Only on opening: what the drawer itself
  // picks afterwards flies the map on its own terms.
  const targetRef = useRef(target);
  targetRef.current = target;
  useEffect(() => {
    const at = targetRef.current?.position;
    if (!map || !panel || !at) return;
    // Settings is lazy-loaded, so on its first opening the drawer appears a
    // few frames after the state says it is open; look for it for up to ~1 s.
    let frame = 0;
    let tries = 60;
    const place = () => {
      const drawer = document.querySelector(
        panel === 'settings'
          ? '.settings-panel'
          : panel === 'collections'
            ? '.sidebar'
            : '.explore-panel',
      );
      if (!drawer) {
        if (--tries > 0) frame = requestAnimationFrame(place);
        return;
      }
      const box = drawer.getBoundingClientRect();
      const view = map.getContainer().getBoundingClientRect();
      const point = map.project([at.lng, at.lat]);
      const x = view.left + point.x;
      const y = view.top + point.y;
      const clearance = 56;
      if (y < box.top || y > box.bottom) return;
      if (x < box.left - clearance || x > box.right + clearance) return;
      const coversLeft = box.left - view.left < view.right - box.right;
      const freeFrom = coversLeft ? box.right : view.left;
      const freeTo = coversLeft ? view.right : box.left;
      map.panBy([x - (freeFrom + freeTo) / 2, 0]);
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [map, panel]);
  const [selectedTrack, setSelectedTrack] = useState<{
    track: TrackRecord;
    data: TrackData;
  } | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const userData = useUserData();
  const sync = useSync(userData);
  const garmin = useGarmin(sync, userData);
  const appearance = useThemeMode(userData, useSystemColorScheme());
  const mapStyleEditor = useMapStyleEditor(userData);
  useEffect(() => {
    document.documentElement.dataset['theme'] = appearance.colorScheme;
    document.documentElement.style.colorScheme = appearance.colorScheme;
  }, [appearance.colorScheme]);

  // ---- route planning ----

  // The described vehicle shapes both the planned route and the driven one, so
  // it is read before the planner and handed straight to it.
  const vehicle = useVehicleProfile(userData);
  const route = useRoute(vehicle.vehicle);
  const transitPreferences = useTransitPreferences(userData);
  // Public transport for the same two endpoints — a travel mode beside the road
  // profiles. The panel lists the journeys; the map draws the selected one, and
  // the road line stands down while it does.
  const transit = useTransitPlan(route, transitPreferences.value);
  // The place card's hand-off into the planner (seeds "My location" as start).
  const directions = useDirections(route);

  // The radius / measure tool: while open it owns map clicks. State and geometry
  // are shared with Android through useMeasure (@atlas/app-hooks).
  const measure = useMeasure();
  const measuringRef = useRef(measure.open);
  measuringRef.current = measure.open;
  // Departures around the place whose card is open; their stops, or one's route, on the map.
  const nearby = useNearbyTransit(target);
  const showServiceStop = useServiceRouteLayers(map, nearby);
  const showNearbyStop = useNearbyStopLayers(map, nearby);
  // Route mode, the measure tool and a transit view own map clicks; identify, the POI card and
  // the route-click handler read this ref to yield.
  const blockPassiveClicksRef = useRef(false);
  blockPassiveClicksRef.current = route.active || measure.open || nearby.view !== 'card';

  useRouteLayers(map, route, transit.enabled, measuringRef);
  useTransitLayers(map, transit.guidanceTrip ?? (transit.enabled ? transit.trip : null));
  // The plan survives a reload, and rides along in the shareable URL hash.
  useRoutePlanPersistence(route, userData, linkedPlan);
  useShareHash(map, pin, route.plan);

  // ---- overlay layers (catalog + raster rendering + tap-to-identify) ----

  const profilePreferences = useMapProfilePreferences(userData);
  const profiles = useMapProfile(userData, profilePreferences.profiles);
  const terrainPreference = usePersistedSetting(userData, MAP_3D_VIEW_SETTING);
  const layers = useLayerCatalog(
    userData,
    profiles.profile.id,
    profilePreferences.preferredLayers(profiles.profile.id),
    profilePreferences.customizedLayers(profiles.profile.id),
  );
  // One choice for every activity: a driver reading a mountain pass wants the
  // relief as much as a hiker does.
  const terrain3d = terrainPreference.value && layers.basemapOn;
  // Picking an activity also moves the planner's travel mode, when that
  // activity has one (Explore and Ski express no routing opinion). The planner
  // still offers every mode, so this is a default and not a restriction.
  const onPickProfile = useCallback(
    (id: string) => {
      profiles.setProfile(id);
      const routing = mapProfile(id).routing;
      if (routing !== null && isRoutingProfile(routing)) route.setProfile(routing);
    },
    [profiles, route],
  );
  // Rounded zoom for the panel's live "zoom in to z14+" hints, and the viewport
  // the derive service is asked to prepare (see usePotential).
  const [mapZoom, setMapZoom] = useState(Math.round(initialView.zoom));
  const [mapViewport, setMapViewport] = useState<PotentialView | null>(null);
  useEffect(() => {
    if (!map) return;
    const onMove = () => {
      setMapZoom(Math.round(map.getZoom()));
      const b = map.getBounds();
      setMapViewport({
        bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        zoom: map.getZoom(),
      });
    };
    map.on('moveend', onMove);
    onMove();
    return () => {
      map.off('moveend', onMove);
    };
  }, [map]);
  const fetchPois = useCallback<PoiViewportFetch>(async ({ tiles, categories, signal }) => {
    const response = await fetch(poiTilesUrl('', tiles, categories), { signal });
    if (!response.ok) throw new Error(`POIs: HTTP ${response.status}`);
    return ((await response.json()) as { tiles: PoiTileResults[] }).tiles;
  }, []);
  const viewportPois = usePoiViewport({
    active: layers.poiOn,
    viewport: mapViewport,
    categories: layers.poiCategories,
    fetchPois,
  });
  const poiList = usePoiList({
    active: layers.poiOn,
    viewport: mapViewport,
    categories: layers.poiCategories,
    liveResults: viewportPois.results,
    loading: viewportPois.loading,
    liveRevision: viewportPois.revision,
    origin: userAt,
    refreshLive: viewportPois.refresh,
  });

  // Derived potential surfaces: queue the cells under the viewport and
  // say what is happening while they build. `readyKey` rides into the raster
  // source id below so a cell that lands appears without a pan.
  const [spotsOpen, setSpotsOpen] = useState(false);
  const [shoreOpen, setShoreOpen] = useState(false);
  const shoreAvailable = profiles.profile.id === 'fishhunt';
  useEffect(() => {
    if (!shoreAvailable) setShoreOpen(false);
  }, [shoreAvailable]);
  const potential = usePotential(
    '',
    layers.derived,
    mapViewport,
    layers.derived?.meta.derived?.vocabulary,
  );
  const fishingLake = useFishingLake('', layers.derived, mapViewport, {
    enabled: spotsOpen,
    paused: potential.status === 'paused',
  });
  const surfaceReadyKey = [potential.readyKey, fishingLake.readyKey].filter(Boolean).join('-');
  const overlays = useMemo(
    () =>
      layers.overlays.map((overlay) =>
        overlay.meta.derived ? { ...overlay, variant: surfaceReadyKey } : overlay,
      ),
    [layers.overlays, surfaceReadyKey],
  );
  useOverlayLayers(map, overlays);
  useLakeDepthLayer(map, overlays);
  useFishingLakeOutline(map, fishingLake.lake);
  useOverlayLabels(map, overlays);

  // ---- weather layers ----
  // A weather field is an overlay row like any other; while one is on, its
  // timeline drives the raster, the wind particles or temperature numbers, and
  // the dock at the bottom of the map.
  const weatherOverlay = overlays.find((overlay) => overlay.meta.weather);
  const weatherMaps = useWeatherMaps('', weatherOverlay?.meta.weather?.layer ?? null);
  useWeatherMapLayer(map, weatherMaps, weatherOverlay?.opacity ?? 0.8);
  const windOn = weatherMaps.layerId === 'wind';
  const valuesOn =
    weatherMaps.layerId === 'temperature' || weatherMaps.layerId === 'sea-temperature';
  const windViewport = useWeatherGridViewport(map, windOn ? (mapViewport?.bbox ?? null) : null, 24);
  useWindParticles(map, useWeatherGrid('', weatherMaps, windViewport, windOn));
  const valueViewport = useWeatherGridViewport(
    map,
    valuesOn ? (mapViewport?.bbox ?? null) : null,
    60,
  );
  useWeatherValueLabels(map, useWeatherGrid('', weatherMaps, valueViewport, valuesOn));
  useWeatherWarningsLayer(map, overlays);
  useAvalancheDangerLayer(map, overlays);
  const lightningOn = overlays.some((overlay) => overlay.meta.id === LIGHTNING_OBSERVATIONS_ID);
  const auroraOn = overlays.some((overlay) => overlay.meta.id === AURORA_FORECAST_ID);
  const skyLayers = useSkyLayers('', auroraOn);
  useLightningLayer(map, overlays, skyLayers.lightning.window);
  const daylightOn = overlays.some((overlay) => overlay.meta.id === DAYLIGHT_ID);
  const daylight = useDaylight(daylightOn);
  useDaylightLayer(map, overlays, daylight);
  const timeDockOn = Boolean(weatherOverlay) || lightningOn || auroraOn || daylightOn;
  const mapDockOn = timeDockOn || layers.poiOn;
  const weatherMapsRef = useRef(weatherMaps);
  weatherMapsRef.current = weatherMaps;
  // With a weather map up, a tap asks what the weather is there, at the time shown.
  const weatherAtTap = useCallback(async (at: { lat: number; lng: number }) => {
    const { layerId, frame } = weatherMapsRef.current;
    if (!layerId || !frame) return [];
    const res = await fetch(weatherPointUrl('', at, Date.parse(frame.time)));
    if (!res.ok) return [];
    const group = weatherPointIdentify((await res.json()) as WeatherPointSample, layerId);
    return group ? [group] : [];
  }, []);
  // "Why is this water good?" for whatever the place card is pointing at. The
  // derived layers are not identify-capable overlays — a tap on one is answered
  // with reasoning rather than upstream attributes, and both now land in the
  // same card.
  const potentialExplain = usePotentialExplain('', layers.derived, target?.position ?? null);
  // The Fish & Hunt sub-profile: which animal the derived surface is tuned for,
  // and the one-tap way to change it. Also the source of the target's *name*,
  // which the spots panel and a saved spot both label themselves with.
  const potentialTargets = usePotentialTarget(layers);
  const potentialTargetLabel = potentialTargets.active?.label;
  const potentialVocabulary = layers.derived?.meta.derived?.vocabulary;
  // The other half of that idea, for every layer the quarry switch does not own:
  // the chips of whatever is currently drawn, reachable from the map. What makes
  // Curiosities readable — every register in it is a filtered register.
  const layerFilters = useLayerFilters(layers);
  // The shortlist a derived surface turns into a plan: opened by
  // hand, because it is a real request against the derive service and the
  // router rather than a legend that could just appear.
  useEffect(() => {
    if (!layers.derived) setSpotsOpen(false);
  }, [layers.derived]);
  // The other half of a hunting season: not "where should I sit" but "which of
  // the stands I already have is on tonight". Opened by hand for the same reason
  // the shortlist is — it reads a forecast per stand.
  const [standBoardOpen, setStandBoardOpen] = useState(false);
  const standBoard = useStandBoard('', userData.places, {
    enabled: standBoardOpen,
    near: mapViewport
      ? {
          lat: (mapViewport.bbox[1] + mapViewport.bbox[3]) / 2,
          lng: (mapViewport.bbox[0] + mapViewport.bbox[2]) / 2,
        }
      : null,
  });
  const planningAreas = usePlanningAreas(userData.tracks, userData.getTrackData);
  const [standReview, setStandReview] = useState<{
    target: PlaceTarget;
    state: BestSpotsState;
    index: number;
    layer: string;
    quarry: string;
  } | null>(null);
  const review =
    standReview &&
    standReview.target === target &&
    standReview.layer === layers.derived?.layer &&
    standReview.quarry === layers.derived.target
      ? standReview
      : null;
  const bestSpots = useBestSpots('', layers.derived, fishingLake.view, {
    enabled: spotsOpen && !review,
    readyKey: surfaceReadyKey,
    vocabulary: layers.derived?.meta.derived?.vocabulary,
    areas: planningAreas,
    lake: fishingLake.lake,
  });
  const rankedState = review?.state ?? bestSpots;
  const rankedSpots = rankedState.spots;
  const onPickSpot = useCallback(
    (spot: PotentialSpot) => {
      const index = rankedSpots.findIndex((candidate) => candidate.id === spot.id);
      const picked: PlaceTarget = {
        source: 'poi',
        position: spot.position,
        name: `${spot.stand ? 'Stand' : 'Spot'} ${index + 1}`,
        category: spot.stand ? spot.reason : spot.bandLabel,
      };
      setStandReview(
        spot.stand && layers.derived && index >= 0
          ? {
              target: picked,
              state: rankedState,
              index,
              layer: layers.derived.layer,
              quarry: layers.derived.target,
            }
          : null,
      );
      setPin(null);
      setTarget(picked);
      focusSelection(spot.position);
    },
    [rankedSpots, rankedState, layers.derived, focusSelection],
  );
  // A board row opens the *saved place*, not a copy of it: the card at those
  // coordinates is the one carrying the stand block, the rose and the notes.
  const onPickStand = useCallback(
    (row: StandBoardRow) => {
      setPin(null);
      setTarget({ source: 'poi', position: row.position, name: row.name, category: 'Stand' });
      focusSelection(row.position);
    },
    [focusSelection],
  );
  const onPickShore = useCallback(
    (spot: ShoreSpot) => {
      setPin(null);
      setTarget({
        source: 'poi',
        position: spot.position,
        name: spot.name,
        category: spot.setting,
      });
      focusSelection(spot.position, { minZoom: 15 });
    },
    [focusSelection],
  );
  useSpotLayer(map, spotsOpen ? rankedSpots : [], onPickSpot, blockPassiveClicksRef);
  // The drive profile's signature overlay: ATK speed cameras as map features.
  useSpeedCameraLayer(map, overlays);
  useTrafficLayer(map, overlays);
  useRoadWeatherLayer(map, overlays);
  useRoadCamerasLayer(map, overlays);
  useParkingAreasLayer(map, overlays);
  useTransitVehicleLayer(map, overlays, mapViewport);
  useHuntingFieldsLayer(map, overlays);
  useIceObservationsLayer(map, overlays);
  usePublicToiletsLayer(map, overlays);
  useHeightRestrictionsLayer(map, overlays);
  // Curiosities' two sky layers. Separate rows so the Starlink constellation's
  // eleven thousand objects stay opt-in beside the couple of hundred that make
  // up the stations and the naked-eye set.
  // The horizon circle is drawn against whichever point the card is predicting
  // for, so panning to "map centre" moves the disc with it and the two views
  // always answer the same question.
  const satelliteFootprint = useMemo(
    () =>
      satelliteSelection
        ? { minElevationDeg: satelliteMinElevation, observer: satelliteSelection.observer }
        : null,
    [satelliteSelection, satelliteMinElevation],
  );
  const satelliteLayer = useSatellitesLayer(
    map,
    overlays,
    SATELLITES_ID,
    satelliteSelection?.layerId === SATELLITES_ID ? satelliteSelection.noradId : null,
    satelliteSelection?.layerId === SATELLITES_ID ? satelliteFootprint : null,
  );
  const starlinkLayer = useSatellitesLayer(
    map,
    overlays,
    STARLINK_ID,
    satelliteSelection?.layerId === STARLINK_ID ? satelliteSelection.noradId : null,
    satelliteSelection?.layerId === STARLINK_ID ? satelliteFootprint : null,
  );
  const satelliteElements = satelliteLayer.elements;
  const starlinkElements = starlinkLayer.elements;
  const selectedSatellite = useMemo<SatelliteOmm | null>(() => {
    if (!satelliteSelection) return null;
    const { layerId, noradId } = satelliteSelection;
    const elements = layerId === SATELLITES_ID ? satelliteElements : starlinkElements;
    return elements.find((element) => element.NORAD_CAT_ID === noradId) ?? null;
  }, [satelliteSelection, satelliteElements, starlinkElements]);

  // A card cannot outlive the row that supplied its elements. A refreshed set
  // may also retire a decayed object; the same derived lookup closes that case.
  useEffect(() => {
    if (!satelliteSelection) return;
    const source = satelliteSelection.layerId === SATELLITES_ID ? satelliteLayer : starlinkLayer;
    if (!source.active || (source.status === 'ready' && !selectedSatellite)) {
      setSatelliteSelection(null);
    }
  }, [satelliteSelection, satelliteLayer, starlinkLayer, selectedSatellite]);

  // ---- turn-by-turn navigation ----

  const nav = useWebNavigation();
  const { setOpen: setDeparturesOpen } = nearby;
  useEffect(() => {
    if (nav.phase !== 'idle') setDeparturesOpen(false);
  }, [nav.phase, setDeparturesOpen]);
  const tunnelDim = useTunnelDim(nav.state?.fix, nav.state?.tunnel != null);
  // Category candidates from the explore endpoint, shared by the mid-drive
  // "add a stop" panel (what is still ahead) and the planner's "stops along
  // route" browse (the whole route). Both sets of rules live in @atlas/app-hooks.
  const fetchNearbyStops = useCallback<FetchNearbyFn>(async (category, center, radiusM, signal) => {
    const params = new URLSearchParams({
      category,
      lat: String(center.lat),
      lon: String(center.lng),
      radius: String(radiusM),
    });
    const response = await fetch(`/api/explore?${params}`, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return ((await response.json()) as { results: SearchResult[] }).results;
  }, []);
  const addStop = useNavAddStop({ nav, fetchNearby: fetchNearbyStops });
  const navMoving = nav.phase === 'navigating' || nav.phase === 'rerouting';
  // Mute and map orientation survive across trips (device-local, Android parity).
  const navPrefs = useNavPrefs(userData, nav);
  // A reloaded or crashed tab loses the trip exactly as a killed Android
  // process does; the same record offers it back (device-local, never synced).
  const navResume = useNavResume(userData, {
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
  useNavProfileReturn(userData, {
    activity: nav.activity,
    routingProfile: nav.profile,
    profileId: profiles.profile.id,
    resumeOffered: navResume.resumable !== null,
    setProfile: profiles.setProfile,
  });
  const follow = useNavLayers(map, nav, navPrefs.followMode);
  const { start: startNav, follow: followNav } = nav;
  const { stop: stopRoute } = route;
  const onStartNavigation = useCallback(
    (dest: LatLng, viaPoints: LatLng[]) => {
      setPin(null);
      setTarget(null);
      const profile = route.profile;
      const preferences = route.preferences;
      // A plan with saved-line legs is followed along its drawn line: routing
      // its stops again would leave the saved line wherever it is not the
      // engine's own choice, which is the reason it was kept.
      const followed =
        !route.roundTrip && route.waypoints.some((w) => w.trackAfter)
          ? route.paths?.[route.selectedPath]
          : undefined;
      stopRoute(); // navigation owns the map now; a plan would fight it
      if (followed) void followNav(followed.points, profile, preferences);
      else void startNav(dest, profile, preferences, viaPoints);
    },
    [
      route.profile,
      route.preferences,
      route.roundTrip,
      route.waypoints,
      route.paths,
      route.selectedPath,
      followNav,
      startNav,
      stopRoute,
    ],
  );
  const onStartExplorer = useCallback(() => {
    setPin(null);
    setTarget(null);
    const profile = route.profile;
    stopRoute();
    void nav.explore(profile);
  }, [nav, route.profile, stopRoute]);
  const { startGuidance: beginTransitGuidance } = transit;
  const startTransitGuidance = useCallback(
    (trip: TransitTrip) => {
      void prepareWebTransitAlarms();
      beginTransitGuidance(trip);
      stopRoute();
    },
    [stopRoute, beginTransitGuidance],
  );
  // "Directions" on the place card opens the planner with that point as the
  // destination (Android parity): the planner is the one travel-mode picker, so
  // public transport is offered there whether the trip started from a map pin
  // or from the Route button. Turn-by-turn then starts from the panel.
  const onDirectionsToTarget = useCallback(
    (dest: LatLng, name?: string) => {
      setPin(null);
      setTarget(null);
      directions.planTo(dest, name);
    },
    [directions],
  );
  // The Go button on a collection row. The planner takes the bottom of the
  // screen, so the panel that launched the trip steps aside — the same
  // hand-off the Android favourites sheet makes.
  const goToPlace = useCallback(
    (place: PlaceRecord) => {
      closePanels();
      onDirectionsToTarget({ lat: place.lat, lng: place.lng }, place.name);
    },
    [closePanels, onDirectionsToTarget],
  );
  // The route elevation profile can be dismissed; it comes back per route session.
  const [routeProfileHidden, setRouteProfileHidden] = useState(false);
  useEffect(() => {
    if (route.active) setRouteProfileHidden(false);
  }, [route.active]);

  // Only draw places that are effectively visible — their own toggle on and no
  // ancestor folder hidden (@atlas/core visibleOnMap). The Sidebar still lists
  // every place so hidden ones can be shown again.
  const visiblePlaces = useMemo(
    () => visibleOnMap(userData.places, userData.collections),
    [userData.places, userData.collections],
  );
  // A saved stand draws its own rose, so which way it faces is visible on the
  // map that planned it — and it follows the same visibility rules as its pin.
  useSavedStandLayer(map, visiblePlaces);
  // Names under the pins of folders and tags the user switched labels on for.
  const pinLabels = usePinLabels(userData, visiblePlaces, userData.collections);
  usePinLabelLayer(map, pinLabels.features);

  const routePath = route.active ? route.paths?.[route.selectedPath] : undefined;
  const routeTrackData = useMemo(
    () => (routePath ? routePathToTrackData(routePath, 'Planned route') : null),
    [routePath],
  );

  const getBias = useCallback((): LatLng | null => {
    const center = mapRef.current?.getCenter();
    return center ? { lat: center.lat, lng: center.lng } : null;
  }, []);

  const getExploreArea = useCallback((): ExploreArea => {
    const current = mapRef.current;
    if (!current) return { center: DEFAULT_VIEW.center, radiusM: 5_000 };
    const center = current.getCenter();
    const bounds = current.getBounds();
    const northEast = bounds.getNorthEast();
    return {
      center: { lat: center.lat, lng: center.lng },
      radiusM: clampExploreRadiusM(
        haversineM(
          { lat: center.lat, lng: center.lng },
          { lat: northEast.lat, lng: northEast.lng },
        ),
      ),
    };
  }, []);
  const currentExploreArea = useMemo<ExploreArea | null>(() => {
    if (!mapViewport) return null;
    const center = {
      lat: (mapViewport.bbox[1] + mapViewport.bbox[3]) / 2,
      lng: (mapViewport.bbox[0] + mapViewport.bbox[2]) / 2,
    };
    return {
      center,
      radiusM: clampExploreRadiusM(
        haversineM(center, { lat: mapViewport.bbox[3], lng: mapViewport.bbox[2] }),
      ),
    };
  }, [mapViewport]);

  // ---- weather & conditions ----

  const weatherAt = useWeatherTarget(pin, getBias, DEFAULT_VIEW.center);
  const weatherTarget = weatherAt.target;
  const weather = useWeather(weatherTarget);

  const { followPin } = weatherAt;

  // A picked search result becomes a pin plus the same card a POI tap opens.
  const onSearchSelect = useCallback(
    (result: MainSearchResult) => {
      if ('collectionTarget' in result) {
        setRevealItem(result.collectionTarget);
        setPanel('collections');
        setPin(null);
        setTarget(null);
        return;
      }
      closePanels();
      setPin(result.position);
      setTarget({
        source: 'search',
        position: result.position,
        name: result.name,
        address: result.address,
        category: result.address ? undefined : result.label || undefined,
        kind: searchKindLabel(result.kind),
        transitStopId: result.transitStopId,
      });
      followPin(result.position);
      focusSelection(result.position, { minZoom: 13 });
    },
    [closePanels, followPin, focusSelection],
  );
  const onPickPoi = useCallback(
    (result: PoiResult, from: 'map' | 'list' = 'map') => {
      const picked = poiResultTarget(result);
      setTarget(picked);
      // A row was picked from a snapshot the map may have been panned away from
      // since; a row still in the open part of a wide map leaves it where it is.
      focusSelection(result.position, { mode: from === 'list' ? 'tap' : 'center' });
      if (!picked.address) {
        const params = new URLSearchParams({
          lat: String(result.position.lat),
          lon: String(result.position.lng),
        });
        void fetch(`/api/search/reverse?${params}`)
          .then(async (response) =>
            response.ok
              ? ((await response.json()) as { result: SearchResult | null }).result
              : null,
          )
          .then((reverse) => {
            if (!reverse?.address) return;
            const address = reverse.address;
            setTarget((currentTarget) => {
              if (!currentTarget || currentTarget.osmUrl !== picked.osmUrl) return currentTarget;
              return { ...currentTarget, address };
            });
          })
          .catch(() => undefined);
      }
    },
    [focusSelection],
  );
  const onPickPoiFromList = useCallback(
    (result: PoiResult) => onPickPoi(result, 'list'),
    [onPickPoi],
  );
  usePoiLayer(map, viewportPois.results, onPickPoi, blockPassiveClicksRef);
  const onPickExplore = useCallback(
    (result: SearchResult) => {
      setExploreSelection(
        `${result.name}/${result.position.lat.toFixed(6)}/${result.position.lng.toFixed(6)}`,
      );
      onSearchSelect(result);
    },
    [onSearchSelect],
  );
  useExploreLayer(map, exploreResults, onPickExplore, blockPassiveClicksRef);
  // A picked result keeps the rest of its numbered set on the map while its
  // card is open. Once the card changes subject or closes, the browse is over.
  useEffect(() => {
    if (!exploreSelection) return;
    const targetKey = target?.name
      ? `${target.name}/${target.position.lat.toFixed(6)}/${target.position.lng.toFixed(6)}`
      : null;
    if (targetKey === exploreSelection) return;
    setExploreSelection(null);
    setExploreResults([]);
  }, [exploreSelection, target]);
  useEffect(() => {
    if (panel !== 'explore' && exploreSelection === null) {
      setExploreResults((current) => (current.length ? [] : current));
    }
  }, [panel, exploreSelection]);

  // A described place picked from the card's nearby list becomes the card's
  // new subject: same treatment as a search hit (pin, card, camera), so the
  // article, its photo and the actions all follow. The card then looks the
  // place up by name, which for a title that came *from* Wikipedia matches.
  const onShowNearbyPlace = useCallback(
    (place: NearbyPlaceArticle) => {
      setPin(place.position);
      setTarget({ source: 'search', position: place.position, name: place.title });
      followPin(place.position);
      focusSelection(place.position, { minZoom: 15 });
    },
    [followPin, focusSelection],
  );

  // Dropping, dragging or removing the pin keeps the card — and an open weather
  // panel — in step with it.
  const onPinChange = useCallback(
    (next: LatLng | null) => {
      setPin(next);
      setTarget(next ? { source: 'pin', position: next } : null);
      followPin(next);
    },
    [followPin],
  );
  // Dropping a pin selects the spot; dragging one leaves the map alone, since
  // the user has just put it where they want it.
  const onPinDrop = useCallback(
    (at: LatLng) => {
      onPinChange(at);
      focusSelection(at, { mode: 'tap' });
    },
    [onPinChange, focusSelection],
  );
  const onMapSelect = useCallback(
    (picked: PlaceTarget) => {
      setTarget(picked);
      focusSelection(picked.position, { mode: 'tap' });
    },
    [focusSelection],
  );

  // What the overlays say is under a click goes onto the card that click
  // opened — or opens one for the bare point, since a lake with a surveyed
  // depth is worth a card of its own. Same rule as Android's `showIdentify`,
  // and the reason the answers no longer get a popup of their own.
  //
  // The answers only join a card that is about *that* point, measured on
  // screen so the test means the same thing at every zoom. A POI's own
  // coordinate sits a few pixels from the click that opened it and belongs
  // together; the next lake along does not, and merging there would relabel a
  // card with another place's depth.
  const onIdentify = useCallback(
    (at: LatLng, groups: OverlayIdentifyGroup[]) => {
      const map = mapRef.current;
      if (target && map) {
        const a = map.project(target.position);
        const b = map.project(at);
        if (Math.hypot(a.x - b.x, a.y - b.y) <= IDENTIFY_SAME_SPOT_PX) {
          setTarget({ ...target, identify: groups });
          return;
        }
      }
      setPin(at);
      followPin(at);
      setTarget({ source: 'pin', position: at, identify: groups });
      focusSelection(at, { mode: 'tap' });
    },
    [target, followPin, focusSelection],
  );
  const onSatellitePick = useCallback(
    (hit: { layerId: string; noradId: number }) => {
      const layerId = hit.layerId === STARLINK_ID ? STARLINK_ID : SATELLITES_ID;
      const source = layerId === SATELLITES_ID ? satelliteLayer : starlinkLayer;
      if (!source.elements.some((element) => element.NORAD_CAT_ID === hit.noradId)) return;
      const center = mapRef.current?.getCenter();
      if (!center) return;
      setTarget(null);
      setSatelliteLocationError(false);
      setSatelliteSelection({
        layerId,
        noradId: hit.noradId,
        observer: { lat: center.lat, lng: center.lng },
        observerSource: 'map',
      });
    },
    [satelliteLayer, starlinkLayer],
  );
  useOverlayIdentify(
    map,
    overlays,
    blockPassiveClicksRef,
    onIdentify,
    onSatellitePick,
    weatherAtTap,
    fishingLake.canSelect && nav.phase === 'idle' && !leftPanelOpen
      ? (at) => {
          setPin(null);
          setTarget(null);
          fishingLake.select(at);
        }
      : undefined,
  );

  const observeSatelliteFromMapCenter = useCallback(() => {
    const center = mapRef.current?.getCenter();
    if (!center) return;
    setSatelliteLocationError(false);
    setSatelliteSelection((current) =>
      current
        ? {
            ...current,
            observer: { lat: center.lat, lng: center.lng },
            observerSource: 'map',
          }
        : null,
    );
  }, []);

  const observeSatelliteFromMyLocation = useCallback(() => {
    if (satelliteLocating) return;
    setSatelliteLocating(true);
    setSatelliteLocationError(false);
    void getMyLocation().then((at) => {
      setSatelliteLocating(false);
      if (!at) {
        setSatelliteLocationError(true);
        return;
      }
      setUserAt(at);
      setSatelliteSelection((current) =>
        current ? { ...current, observer: at, observerSource: 'location' } : null,
      );
    });
  }, [satelliteLocating]);

  // A place selection supersedes an orbit selection; this also covers POIs
  // whose own layer-specific click handler runs before the shared map handler.
  useEffect(() => {
    if (target) setSatelliteSelection(null);
  }, [target]);

  // ---- user data on the map ----

  const { tracks, getTrackData, savePlace } = userData;

  const selectTrack = useCallback(
    (id: string | null) => {
      if (id === null) {
        setSelectedTrack(null);
        return;
      }
      const track = tracks.find((t) => t.id === id);
      if (!track) return;
      void getTrackData(id).then((data) => {
        if (data) setSelectedTrack({ track, data });
      });
    },
    [tracks, getTrackData],
  );

  // Tracks follow their folders' eyes as pins do; the selected one is drawn
  // even while hidden, because the user just asked to see it.
  const mapTracks = useMemo(() => {
    const shown = visibleOnMap(tracks, userData.collections);
    const picked = selectedTrack?.track;
    return picked && !shown.some((track) => track.id === picked.id) ? [...shown, picked] : shown;
  }, [tracks, userData.collections, selectedTrack?.track]);
  useTrackLayers(
    map,
    nav.profile === 'car' && ['navigating', 'rerouting', 'paused'].includes(nav.phase)
      ? NO_MAP_TRACKS
      : mapTracks,
    getTrackData,
    selectTrack,
    selectedTrack?.track.id ?? null,
  );

  // Keep the selected track's metadata fresh; drop it when the track is deleted.
  useEffect(() => {
    setSelectedTrack((cur) => {
      if (!cur) return cur;
      const track = tracks.find((t) => t.id === cur.track.id);
      return track ? { ...cur, track } : null;
    });
  }, [tracks]);

  const showPlace = useCallback(
    (place: PlaceRecord) => {
      focusSelection({ lat: place.lat, lng: place.lng }, { minZoom: 14 });
      setTarget({
        source: 'place',
        position: { lat: place.lat, lng: place.lng },
        name: place.name,
        address: place.address || undefined,
        category: place.category || place.notes.split('\n')[0] || undefined,
        placeId: place.id,
      });
    },
    [focusSelection],
  );

  // Every pinned place, in the order Collections draws its tiles.
  const quickAccessPlaces = useMemo(
    () => quickAccessTiles(userData.places, true).shown,
    [userData.places],
  );
  const showQuickAccessPlace = useCallback(
    (place: PlaceRecord) => {
      closePanels();
      setPin(null);
      showPlace(place);
    },
    [closePanels, showPlace],
  );

  const showTrack = useCallback(
    (track: TrackRecord) => {
      void getTrackData(track.id).then((data) => {
        if (!data) return;
        setSelectedTrack({ track, data });
        const bounds = trackBounds(data);
        if (bounds && mapRef.current) {
          mapRef.current.fitBounds(
            [
              [bounds.sw.lng, bounds.sw.lat],
              [bounds.ne.lng, bounds.ne.lat],
            ],
            { padding: trackFramePadding(mapRef.current), maxZoom: 15 },
          );
        }
      });
    },
    [getTrackData],
  );

  // A track to show once it is in the list — Settings saves a Garmin course
  // and asks for it in the same click, before the refreshed list has arrived.
  const [showTrackId, setShowTrackId] = useState<string | null>(null);
  useEffect(() => {
    if (!showTrackId) return;
    const track = tracks.find((candidate) => candidate.id === showTrackId);
    if (!track) return;
    setShowTrackId(null);
    showTrack(track);
  }, [showTrackId, tracks, showTrack]);

  const savePermit = useCallback(
    async (input: string, options?: ImportOptions): Promise<TrackRecord | null> => {
      const area = await resolveInaturOffer('', input);
      let collectionId = options?.collectionId ?? null;
      if (options?.newCollection) {
        const collection = await userData.createCollection(
          options.newCollection.name,
          options.newCollection.parentId ?? null,
        );
        if (!collection) return null;
        collectionId = collection.id;
      }
      return userData.savePermitArea(area, collectionId);
    },
    [userData],
  );

  const planTrackId = useCallback(
    async (trackId: string, name: string, profile: RoutingProfile) => {
      const data = await getTrackData(trackId);
      if (!data) return;
      // The stops are editable handles; between them the saved line itself
      // is the route, until an edit moves one of its ends.
      const legs = trackToRouteLegs(data);
      if (legs.length < 2) return;
      closePanels();
      setSelectedTrack(null);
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
    [closePanels, getTrackData, route],
  );
  // A track is planned in the mode it was made for — a run as a run — and a plain GPX, which
  // says nothing about that, in whatever mode the planner already has.
  const planTrack = useCallback(
    (track: TrackRecord) =>
      void planTrackId(track.id, track.name, libraryTrackProfile(track) ?? route.profile),
    [planTrackId, route.profile],
  );
  // A track row's Follow: guidance along the saved line itself, in the track's own mode.
  const { follow: followLine } = nav;
  const followTrack = useCallback(
    async (track: TrackRecord) => {
      const data = await getTrackData(track.id);
      const line = data ? trackLine(data) : [];
      if (line.length < 2) return;
      closePanels();
      setSelectedTrack(null);
      setPin(null);
      setTarget(null);
      const profile = libraryTrackProfile(track) ?? route.profile;
      stopRoute();
      void followLine(line, profile);
    },
    [closePanels, getTrackData, followLine, route.profile, stopRoute],
  );
  // A track row's Navigate to start: a trip to where following the track begins.
  const goToTrackStart = useCallback(
    async (track: TrackRecord) => {
      const start = await libraryTrackStart(track.id, userData.trackDigests, getTrackData);
      if (!start) return;
      closePanels();
      onDirectionsToTarget(start, `${track.name} start`);
    },
    [closePanels, getTrackData, onDirectionsToTarget, userData.trackDigests],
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

  const onImported = useCallback(
    (result: ImportResult) => {
      const first = result.tracks[0];
      if (first) showTrack(first);
      else if (result.places[0]) showPlace(result.places[0]);
    },
    [showTrack, showPlace],
  );

  // ---- place card actions ----

  // The saved place *at* the card's spot, if any — so a POI the user already
  // saved offers "★ Saved" rather than a second, duplicate entry.
  const savedAtTarget = useMemo(
    () => (target ? savedPlaceAt(userData.places, target.position) : undefined),
    [target, userData.places],
  );

  // Identity-stable: it sits in the Sidebar's reveal effect deps, where a fresh
  // arrow per render would re-run that effect on every render.
  const onRevealed = useCallback(() => setRevealItem(null), []);

  // Resolved from the live list rather than held as a record: deleting the
  // place — here, or on another device mid-edit — closes the editor instead of
  // leaving it editing something that no longer exists.
  const editPlace = useMemo(
    () => (editPlaceId ? (userData.places.find((p) => p.id === editPlaceId) ?? null) : null),
    [editPlaceId, userData.places],
  );

  const onSaveTarget = useCallback(() => {
    if (!target) return;
    if (review) {
      void savePlace(
        spotPlaceDraft(review.state.spots[review.index]!, review.index, {
          targetLabel: potentialTargetLabel,
          vocabulary: potentialVocabulary,
        }),
      );
      return;
    }
    const name = placeTargetTitle(target);
    // A bare pin has no name to save — `placeTargetTitle` falls back to its
    // coordinates, which is not what the user would have called it. Saving is
    // still what they asked for, so it happens either way; the editor then
    // opens on the new place so naming it is the next keystroke rather than a
    // hunt through the sidebar. Anything that arrived with a name (a POI, a
    // search hit, a spot) is already called the right thing and is left alone.
    const needsName = !target.name?.trim();
    void savePlace({
      name,
      lat: target.position.lat,
      lng: target.position.lng,
      address: target.source === 'search' ? target.address : undefined,
      // What kind of place it is, as the card said: the library row shows it.
      category: target.kind,
    }).then((place) => {
      if (place && needsName) setEditPlaceId(place.id);
    });
    // No sidebar pop-open: the button flipping to "Edit" is the confirmation,
    // and the sidebar would slide in over the card the user is still reading.
  }, [target, savePlace, review, potentialTargetLabel, potentialVocabulary]);

  // A spot saved from the shortlist keeps its reasoning in the notes: the pin
  // syncs and comes along offline, where the surface that produced it will not.
  const onSaveSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      void savePlace(
        spotPlaceDraft(spot, index, {
          targetLabel: potentialTargetLabel,
          vocabulary: potentialVocabulary,
        }),
      );
    },
    [savePlace, potentialTargetLabel, potentialVocabulary],
  );

  const onAddStop = useCallback(() => {
    if (!target) return;
    route.addWaypoint(target.position, target.name);
    setTarget(null);
  }, [target, route]);

  // A link to this exact spot, independent of where the camera happens to sit
  // (the address bar's hash follows the map, which is not what "share this
  // place" means).
  const shareUrl = useCallback(() => {
    if (!target) return window.location.href;
    const zoom = Math.max(mapRef.current?.getZoom() ?? 14, 14);
    return atlasShareUrl(
      `${window.location.origin}${window.location.pathname}`,
      target.position,
      zoom,
    );
  }, [target]);

  // Carry out whichever format the card's chooser produced (the list itself is
  // `shareFormats`, shared with Android).
  //
  // 'send' prefers the OS share sheet where the browser has one — that is what
  // puts the location into the recipient's messaging and maps apps rather than
  // into a page only Atlas users can open. Without one, or when it fails for
  // any reason other than being dismissed, the same text goes to the clipboard
  // so the user still gets something they can paste.
  const onShareTarget = useCallback(async (format: ShareFormat): Promise<'shared' | 'copied'> => {
    if (format.action === 'send' && navigator.share) {
      try {
        await navigator.share({ title: format.title, text: format.payload });
        return 'shared';
      } catch (err) {
        // A dismissed share sheet is not a failure — say nothing and stop.
        if (err instanceof DOMException && err.name === 'AbortError') return 'shared';
      }
    }
    await navigator.clipboard.writeText(format.payload);
    return 'copied';
  }, []);

  // A place row's Share: its Atlas link, sent the way the card's Atlas link option sends it.
  const sharePlace = useCallback(
    (place: PlaceRecord) => {
      const point = { lat: place.lat, lng: place.lng };
      const url = atlasShareUrl(
        `${window.location.origin}${window.location.pathname}`,
        point,
        Math.max(mapRef.current?.getZoom() ?? 14, 14),
      );
      const link = shareFormats(point, place.name, url).find((format) => format.key === 'link');
      return link ? onShareTarget(link) : Promise.resolve<'copied'>('copied');
    },
    [onShareTarget],
  );

  // Elevation-profile hover → a small dot marker on the map.
  const hoverMarkerRef = useRef<maplibregl.Marker | null>(null);
  const onProfileHover = useCallback((point: LatLng | null) => {
    const map = mapRef.current;
    if (!point || !map) {
      hoverMarkerRef.current?.remove();
      return;
    }
    if (!hoverMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'track-hover-dot';
      hoverMarkerRef.current = new maplibregl.Marker({ element: el });
    }
    hoverMarkerRef.current.setLngLat(point).addTo(map);
  }, []);

  // Auto-dismiss the write-error toast; a new failure restarts the timer.
  const { writeError, clearWriteError } = userData;
  useEffect(() => {
    if (!writeError) return;
    const t = setTimeout(clearWriteError, 8000);
    return () => clearTimeout(t);
  }, [writeError, clearWriteError]);

  // The undo window for a delete. Long enough to notice a mistake, short enough
  // that the toast is not permanent chrome; a newer delete replaces the offer.
  const { undoable, clearUndoable } = userData;
  useEffect(() => {
    if (!undoable) return;
    const t = setTimeout(clearUndoable, 10000);
    return () => clearTimeout(t);
  }, [undoable, clearUndoable]);

  // Auto-save the camera; restore it on startup when the URL has no view hash.
  useCameraPersistence(map, userData, initialView, hashView === null);

  return (
    <main style={{ height: '100%', position: 'relative' }}>
      <MapView
        initialView={initialView}
        pin={pin}
        selected={target?.position ?? null}
        places={visiblePlaces}
        onPinChange={onPinChange}
        onPinDrop={onPinDrop}
        onSelect={onMapSelect}
        onUserLocation={setUserAt}
        onMapReady={(m) => {
          mapRef.current = m;
          setMap(m);
        }}
        suppressPoiClicks={blockPassiveClicksRef}
        colorScheme={appearance.colorScheme}
        profile={profiles.profile.id}
        customStyle={mapStyleEditor.value}
        basemap={layers.basemapOn}
        poi={layers.poiOn}
        poiCategories={layers.poiCategories}
        terrain={terrain3d}
        locateRequest={locateRequest}
      />
      {/* Sustained dead reckoning ≈ inside a tunnel: dim the map (the UI on
          top stays bright) until live GPS returns. */}
      <div className={`tunnel-dim${tunnelDim ? ' tunnel-dim-on' : ''}`} />
      <NavBanner
        nav={nav}
        followPaused={follow.followPaused}
        onResumeFollow={follow.resumeFollow}
        followMode={navPrefs.followMode}
        onToggleFollowMode={navPrefs.toggleFollowMode}
        overview={follow.overview}
        onToggleOverview={follow.toggleOverview}
        widgets={navPrefs.widgets}
        onToggleAddStop={() => addStop.setOpen(!addStop.open)}
        addStopOpen={addStop.open}
      />
      <NavAddStopPanel ctl={addStop} />
      {/* A tapped place mid-drive asks the only mid-drive question: stop here
          on the way? The full place card stays an idle-time surface. */}
      {target && navMoving && !addStop.open && (
        <NavStopTapCard
          title={placeTargetTitle(target)}
          onAdd={() => {
            nav.addStop(target.position);
            setPin(null);
            setTarget(null);
          }}
          onClose={() => {
            setPin(null);
            setTarget(null);
          }}
        />
      )}
      <RoutePreview nav={nav} />
      <div
        className={`topbar${nav.phase !== 'idle' && nav.phase !== 'preview' ? ' topbar-nav-hidden' : ''}`}
      >
        <SearchBox
          onSelect={onSearchSelect}
          onFollowTrack={(track) => void followTrack(track)}
          getBias={getBias}
          places={userData.places}
          tracks={userData.tracks}
          folders={userData.collections}
          quickAccess={quickAccessPlaces}
          onPickPlace={showQuickAccessPlace}
          settings={userData}
        />
        <button
          type="button"
          className="sidebar-toggle has-tip tip-below"
          aria-label="Explore nearby places"
          data-tip="Explore nearby"
          aria-expanded={exploreOpen}
          onClick={() => {
            if (exploreOpen) setExploreResults([]);
            setExploreSelection(null);
            togglePanel('explore');
            // The list is the subject while it is up; a card left open from
            // before would sit on top of the results it has nothing to do with.
            setTarget(null);
          }}
        >
          <CompassIcon size={18} />
        </button>
        <button
          type="button"
          className="sidebar-toggle has-tip tip-below"
          aria-label="Collections"
          data-tip="Collections"
          aria-expanded={sidebarOpen}
          onClick={() => togglePanel('collections')}
        >
          <StarIcon size={18} />
        </button>
        <button
          type="button"
          className="sidebar-toggle has-tip tip-below"
          aria-label="Weather"
          data-tip="Weather"
          aria-pressed={weatherTarget !== null}
          onClick={() => {
            // Same corner again: the forecast opens over the drawers, so it
            // closes them — dismissing it does not.
            if (weatherTarget === null) closePanels();
            weatherAt.toggle();
          }}
        >
          <SunIcon size={18} />
        </button>
        <button
          type="button"
          className="sidebar-toggle has-tip tip-below"
          aria-label={
            statusAlerts.length > 0 ? `Settings — ${alertsSummary(statusAlerts)}` : 'Settings'
          }
          data-tip={statusAlerts.length > 0 ? alertsSummary(statusAlerts) : 'Settings'}
          aria-expanded={settingsOpen}
          onClick={toggleSettings}
          data-testid="settings-toggle"
        >
          <SettingsIcon size={18} />
          {statusAlerts.length > 0 && (
            <span className="status-alert-badge" data-testid="status-alert-badge">
              {statusAlerts.length}
            </span>
          )}
        </button>
      </div>
      {/* Only on an idle map: a trip in progress outranks a lost one. */}
      {nav.phase === 'idle' && navResume.resumable && (
        <div className="nav-resume" data-testid="nav-resume-card">
          <div className="nav-resume-text">
            <div className="nav-resume-title">Resume navigation?</div>
            <div className="nav-resume-detail">
              {navResume.resumable.remainingM !== null
                ? `${fmtDistanceM(navResume.resumable.remainingM)} to go`
                : 'Your last trip was interrupted'}
              {navResume.resumable.vias.length > 0
                ? ` · ${navResume.resumable.vias.length} stop${
                    navResume.resumable.vias.length === 1 ? '' : 's'
                  } left`
                : ''}
            </div>
          </div>
          <button type="button" className="nav-resume-go" onClick={navResume.resume}>
            Resume
          </button>
          <button
            type="button"
            className="nav-resume-dismiss"
            aria-label="Dismiss"
            onClick={navResume.dismiss}
          >
            ✕
          </button>
        </div>
      )}
      {/* What the derive service is doing for the water on screen, and the
          shortlist it can turn into. Both sit under the search box because that
          is where "what is this map doing" belongs; the pill is absent entirely
          once the surface is ready, and the column keeps the panel below
          whatever the pill is saying rather than on top of it.

          It stands aside for the left-hand drawers, which take the same column
          and start 2 px below it: the bar's higher z-index meant the shortlist
          drew *through* an open Collections tree. `spotsOpen` is untouched
          while it is away and `useBestSpots` stays enabled, so closing the
          drawer brings the same shortlist back rather than re-asking the derive
          service for it. */}
      {nav.phase === 'idle' && (layers.derived || shoreAvailable) && !leftPanelOpen && (
        <div className="potential-bar">
          {!shoreOpen && <PotentialPill prep={potential} />}
          {shoreAvailable && !shoreOpen && !spotsOpen && !standBoardOpen && (
            <button type="button" className="spots-button" onClick={() => setShoreOpen(true)}>
              Shore fishing
            </button>
          )}
          {shoreAvailable && shoreOpen && (
            <ShorePanel onClose={() => setShoreOpen(false)} onPick={onPickShore} />
          )}
          {layers.derived &&
            !spotsOpen &&
            !shoreOpen &&
            potential.status !== 'zoom-in' &&
            potential.status !== 'outside' && (
              <SpotsButton onOpen={() => setSpotsOpen(true)} vocabulary={potentialVocabulary} />
            )}
          {layers.derived && spotsOpen && !shoreOpen && (
            <SpotsPanel
              state={rankedState}
              targetLabel={potentialTargetLabel}
              vocabulary={potentialVocabulary}
              saveEnabled={userData.status === 'ready'}
              onPick={onPickSpot}
              onSave={onSaveSpot}
              onClose={() => setSpotsOpen(false)}
              lakeScope={fishingLake.enabled ? fishingLake : undefined}
            />
          )}
          {/* The saved-stand board rides beside the shortlist because it is the
              same workflow's other half — but it is about places already saved,
              so it does not wait for a prepared cell. */}
          {layers.derived?.meta.derived?.vocabulary === 'hunt' && !standBoardOpen && !shoreOpen && (
            <StandBoardButton onOpen={() => setStandBoardOpen(true)} />
          )}
          {layers.derived?.meta.derived?.vocabulary === 'hunt' && standBoardOpen && (
            <StandBoardPanel
              state={standBoard}
              onPick={onPickStand}
              onClose={() => setStandBoardOpen(false)}
            />
          )}
        </div>
      )}
      {/* The weather layer's scale and timeline: present exactly while a
          weather field is switched on, like a layer's own controls. */}
      {mapDockOn && nav.phase === 'idle' && (
        <WeatherDock
          maps={weatherMaps}
          title={weatherOverlay?.meta.title ?? ''}
          shifted={
            leftPanelOpen ||
            spotsOpen ||
            standBoardOpen ||
            Boolean(target) ||
            (layers.poiOn && !leftPanelOpen)
          }
          compactHidden={Boolean(target) || route.active}
          sky={skyLayers}
          lightningOn={lightningOn}
          auroraOn={auroraOn}
          daylight={daylight}
          poiOn={layers.poiOn}
          poiCategories={layers.poiCategories}
          onTogglePoiCategory={layers.togglePoiCategory}
          onShowAllPois={layers.showAllPoiCategories}
        />
      )}
      {/* The bottom-right controls, in three clusters by what they are for.
          Top: the two primary modes — which activity the map is set up for and
          what it draws. Middle: the secondary tools (3D view, measuring).
          Bottom, nearest the corner a pointer rests in: the navigation
          utilities — zoom, orientation and position. One column owns them all
          so catalog- or profile-dependent rows above (quarry, filters) push
          the stack up instead of overlapping it. */}
      {nav.phase === 'idle' && (
        <div className={`map-control-grid${mapDockOn ? ' map-control-grid-weather' : ''}`}>
          {/* The Fish & Hunt sub-profile, one row above the layers it tunes.
              Renders nothing in the other profiles — their catalogs carry no
              derived surface. */}
          <PotentialTargetSwitch targets={potentialTargets} />
          {/* What the layers that *are* on are filtered to. Renders nothing
              when none of them has a variant to pick. */}
          <LayerFilterSwitch filters={layerFilters} />
          <div className="map-control-primary">
            <LayerQuickSwitch layers={layers} mapZoom={mapZoom} dockOn={mapDockOn} />
          </div>
          {/* The profile sits at the foot of the column, beside locate and
              follow: beside the layers button it hung halfway up the map. */}
          <div className="map-control-profile">
            <MapProfileSwitch
              active={profiles.profile.id}
              current={profiles.profile}
              profiles={profilePreferences.visibleProfiles}
              onPick={onPickProfile}
              onCustomize={openProfileSettings}
            />
          </div>
          <div className="map-control-group" role="group" aria-label="Map tools">
            <TerrainControl
              enabled={terrain3d}
              basemap={layers.basemapOn}
              onToggle={() => void terrainPreference.setValue((current) => !current)}
            />
            <button
              type="button"
              className={`map-measure-control map-control has-tip${measure.open ? ' on' : ''}`}
              aria-label="Measure distance and radius"
              data-tip="Measure distance and radius"
              aria-pressed={measure.open}
              onClick={measure.toggleOpen}
            >
              <RulerIcon size={19} />
            </button>
          </div>
          <div className="map-control-utilities">
            <div className="map-control-group map-zoom-controls" role="group" aria-label="Map view">
              <button
                type="button"
                className="map-control map-zoom-step has-tip"
                aria-label="Zoom in"
                data-tip="Zoom in"
                onClick={() => map?.zoomIn()}
              >
                +
              </button>
              <button
                type="button"
                className="map-control map-zoom-step has-tip"
                aria-label="Zoom out"
                data-tip="Zoom out"
                onClick={() => map?.zoomOut()}
              >
                −
              </button>
              {/* The needle turns with the map, so it says which way is north
                  before it is clicked. */}
              <button
                type="button"
                className="map-control has-tip"
                aria-label="Reset north"
                data-tip={terrain3d ? 'Reset north and tilt' : 'Reset north'}
                onClick={() => map?.easeTo({ bearing: 0, pitch: terrain3d ? MAP_3D_PITCH_DEG : 0 })}
              >
                <NorthIcon size={20} style={{ transform: `rotate(${-mapBearing}deg)` }} />
              </button>
            </div>
            {/* Locate and follow are both "put the map on me" — once, or
                continuously with no destination. Follow spent a full row inside
                the route planner until v0.173.0, where it read as a routing
                option, but it plans nothing. */}
            <div className="map-control-group" role="group" aria-label="My position">
              <button
                type="button"
                className="map-locate-control map-control has-tip"
                aria-label="Find my location"
                data-tip="Find my location"
                onClick={() => setLocateRequest((request) => request + 1)}
              >
                <CrosshairIcon size={19} />
              </button>
              <button
                type="button"
                className="map-follow-control map-control has-tip"
                aria-label="Follow my position without a destination"
                data-tip="Follow my position"
                onClick={onStartExplorer}
              >
                <NavArrowIcon size={19} />
              </button>
            </div>
          </div>
        </div>
      )}
      {map && measure.open && nav.phase === 'idle' && (
        <MeasureTool map={map} measure={measure} onClose={() => measure.setOpen(false)} />
      )}
      {satelliteSelection && selectedSatellite && nav.phase === 'idle' && (
        <SatellitePassCard
          element={selectedSatellite}
          layerId={satelliteSelection.layerId}
          observer={satelliteSelection.observer}
          observerSource={satelliteSelection.observerSource}
          minElevationDeg={satelliteMinElevation}
          onMinElevationChange={setSatelliteMinElevation}
          overhead={
            (satelliteSelection.layerId === SATELLITES_ID ? satelliteLayer : starlinkLayer).overhead
          }
          train={trainOf(
            (satelliteSelection.layerId === SATELLITES_ID ? satelliteLayer : starlinkLayer).trains,
            satelliteSelection.noradId,
          )}
          locating={satelliteLocating}
          locationError={satelliteLocationError}
          shifted={leftPanelOpen || spotsOpen || standBoardOpen}
          onUseMapCenter={observeSatelliteFromMapCenter}
          onUseMyLocation={observeSatelliteFromMyLocation}
          onClose={() => setSatelliteSelection(null)}
        />
      )}
      {/* One card for pins, saved places, POIs and search hits. Hidden mid-trip
          along with the rest of the map chrome. */}
      {target && nav.phase === 'idle' && (
        <PlaceCard
          target={target}
          potential={potentialExplain.data}
          standReview={
            review
              ? {
                  spot: review.state.spots[review.index]!,
                  onPrevious:
                    review.index > 0
                      ? () => onPickSpot(review.state.spots[review.index - 1]!)
                      : undefined,
                  onNext:
                    review.index + 1 < review.state.spots.length
                      ? () => onPickSpot(review.state.spots[review.index + 1]!)
                      : undefined,
                }
              : undefined
          }
          potentialTarget={potentialTargetLabel}
          saved={savedAtTarget}
          saveEnabled={userData.status === 'ready'}
          userAt={userAt}
          routeActive={route.active}
          // Both left-hand panels push the card clear of themselves: picking a
          // spot from the shortlist would otherwise open the card *behind* the
          // list it was picked from.
          shifted={leftPanelOpen || spotsOpen || standBoardOpen}
          onDirections={() => onDirectionsToTarget(target.position, target.name)}
          onSave={onSaveTarget}
          onEdit={(place) => setEditPlaceId(place.id)}
          onAddStop={onAddStop}
          onShare={onShareTarget}
          shareUrl={shareUrl}
          onWeather={() => weatherAt.setTarget(target.position)}
          onRemovePin={() => onPinChange(null)}
          onShowNearby={onShowNearbyPlace}
          nearby={nearby}
          onClose={() => setTarget(null)}
        />
      )}
      {target && nav.phase === 'idle' && nearby.view !== 'card' && (
        <TransitSheets
          nearby={nearby}
          placeName={savedAtTarget?.name ?? placeTargetTitle(target)}
          shifted={leftPanelOpen || spotsOpen || standBoardOpen}
          onShowStop={(call) => showServiceStop(call.at)}
          onShowNearbyStop={(stop) => showNearbyStop(stop.position)}
        />
      )}
      {layers.poiOn && !leftPanelOpen && !target && !route.active && nav.phase === 'idle' && (
        <PoiViewportPanel
          list={poiList}
          loading={viewportPois.loading}
          error={viewportPois.error}
          tooWide={viewportPois.tooWide}
          categories={layers.poiCategories}
          onToggleCategory={layers.togglePoiCategory}
          onShowAll={layers.showAllPoiCategories}
          onPick={onPickPoiFromList}
        />
      )}
      {exploreOpen && nav.phase === 'idle' && (
        <ExplorePanel
          key={profiles.profile.id}
          getArea={getExploreArea}
          currentArea={currentExploreArea}
          profileId={profiles.profile.id}
          settings={userData}
          onPick={onPickExplore}
          onResultsChange={setExploreResults}
          onClose={() => {
            setExploreResults([]);
            setExploreSelection(null);
            closePanels();
          }}
        />
      )}
      {/* Opened from the card's Edit action, and straight after saving a pin
          that has only its coordinates for a name. Looked up by id every render
          so a delete (from here or from a synced device) closes it. */}
      {editPlace && (
        <PlaceEditDialog
          place={editPlace}
          collections={userData.collections}
          places={userData.places}
          tracks={userData.tracks}
          onPatch={(patch) => void userData.updatePlace(editPlace.id, patch)}
          onDelete={() => void userData.deletePlace(editPlace.id)}
          onShowInCollections={() => {
            setEditPlaceId(null);
            setRevealItem({ kind: 'place', id: editPlace.id });
            setPanel('collections');
          }}
          onClose={() => setEditPlaceId(null)}
        />
      )}
      <StorageBanner storage={userData} />
      {writeError && (
        <div className="write-error-toast" role="alert">
          <span>{writeError} — the change was not saved.</span>
          <button type="button" onClick={clearWriteError} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      {undoable && (
        <div className="undo-toast" role="status">
          <span>{undoable.message}</span>
          <button type="button" className="undo-action" onClick={() => void undoable.undo()}>
            Undo
          </button>
          <button type="button" onClick={clearUndoable} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      {/* One boundary per lazy panel: a shared one hides every panel already on
          screen while the next one's code loads, so the first route of a session
          made the planner blink away and dropped focus from its stop field. */}
      <Suspense fallback={null}>
        {weatherTarget && (
          <WeatherPanel
            target={weatherTarget}
            weather={weather}
            settings={userData}
            onRetarget={weatherAt.retarget}
            onClose={() => weatherAt.setTarget(null)}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {route.active && (
          <RoutePanel
            route={route}
            transit={transit}
            places={userData.places}
            collections={userData.collections}
            getBias={getBias}
            getMyLocation={getMyLocation}
            locatingOrigin={directions.locatingOrigin}
            fetchNearby={fetchNearbyStops}
            onNavigate={onStartNavigation}
            onOpenVehicleSettings={openVehicleSettings}
            tollVehicle={vehicle.tollVehicle}
            garmin={garmin}
            onOpenGarminSettings={openGarminSettings}
            onStartTransitGuidance={startTransitGuidance}
            onSaveTrack={async (data, name, collectionId, metadata) =>
              (await userData.saveTrack(data, name, collectionId, metadata)) !== null
            }
          />
        )}
      </Suspense>
      {transit.guidanceTrip && (
        <TransitGuidance trip={transit.guidanceTrip} onStop={transit.stopGuidance} />
      )}
      <Suspense fallback={null}>
        {sidebarOpen && (
          <Sidebar
            data={userData}
            garmin={garmin}
            onEditGarminCourse={(id) => void editGarminCourse(id)}
            onRevealGarminItem={(target) => {
              setRevealItem(target);
              if (target.kind === 'track') setShowTrackId(target.id);
            }}
            pinLabels={pinLabels}
            selectedTrackId={selectedTrack?.track.id ?? null}
            revealItem={revealItem}
            onRevealed={onRevealed}
            onShowPlace={showPlace}
            onShowTrack={showTrack}
            onPlanTrack={planTrack}
            onGoToPlace={goToPlace}
            onGoToTrackStart={(track) => void goToTrackStart(track)}
            onFollowTrack={(track) => void followTrack(track)}
            onSharePlace={sharePlace}
            onImported={onImported}
            onSavePermit={savePermit}
            getMapCenter={getBias}
            map={map}
            onSelectTrack={selectTrack}
            suppressMapClicks={blockPassiveClicksRef}
            onClose={closePanels}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsPanel
            // A deep link while Settings is already open (Customise profiles)
            // must still land on its section, and the panel only reads it on mount.
            key={settingsSection}
            section={settingsSection}
            alertCount={statusAlerts.length}
            sync={sync}
            garmin={garmin}
            storage={userData}
            appearance={appearance}
            mapStyle={mapStyleEditor}
            navPrefs={navPrefs}
            vehicle={vehicle}
            transitPreferences={transitPreferences}
            layers={layers}
            mapZoom={mapZoom}
            profilePreferences={profilePreferences}
            activeProfileId={profiles.profile.id}
            onPickProfile={onPickProfile}
            onExportAll={() => void userData.exportAll()}
            transfer={userData.transfer}
            onClose={closePanels}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {/* Route detail samples terrain heights; outside coverage, skip the
            profile rather than draw an empty chart. */}
        {routePath &&
        routeTrackData &&
        !routeProfileHidden &&
        routePath.points.some((p) => p.ele !== undefined) ? (
          <ElevationProfile
            title="Planned route"
            stats={{
              distanceM: routePath.distanceM,
              ascentM: routePath.ascentM,
              descentM: routePath.descentM,
              durationMs: routePath.timeMs,
            }}
            data={routeTrackData}
            enrichment={routePath.enrichment}
            onClose={() => setRouteProfileHidden(true)}
            onHoverPoint={onProfileHover}
          />
        ) : (
          selectedTrack &&
          !route.active && (
            <ElevationProfile
              title={selectedTrack.track.name}
              stats={selectedTrack.track.stats}
              data={selectedTrack.data}
              activity={garminActivityLabel(selectedTrack.track.tags)}
              onClose={() => selectTrack(null)}
              onHoverPoint={onProfileHover}
            />
          )
        )}
      </Suspense>
    </main>
  );
}

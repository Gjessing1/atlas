import {
  planFromHash,
  quickAccessTiles,
  useExploreArea,
  useGarmin,
  useBoatCruise,
  useDepthWatch,
  useBoatMode,
  useMapProfile,
  useMapProfilePreferences,
  useMapStyleEditor,
  useMeasure,
  usePersistedSetting,
  usePinLabels,
  usePoiBrowse,
  useRoutePlanPersistence,
  useSavePermit,
  useThemeMode,
  useVehicleProfile,
} from '@atlas/app-hooks';
import {
  clampExploreRadiusM,
  decodeMapHash,
  haversineM,
  MAP_3D_VIEW_SETTING,
  mapProfile,
  NAUTICAL_CHART_ID,
  visibleOnMap,
  type ColorScheme,
  type LatLng,
  type MainSearchResult,
  type MapViewState,
  type SearchResult,
  tr,
} from '@atlas/core';
import { isRoutingProfile } from '@atlas/routing';
import type { PlaceRecord } from '@atlas/storage';
import type maplibregl from 'maplibre-gl';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

import { BoatDialog } from './boat/BoatDialog.js';
import { BoatResumeCard } from './boat/BoatResumeCard.js';
import { BoatScreen } from './boat/BoatScreen.js';
import { useBoatView } from './boat/useBoatView.js';
import { useWebBoat } from './boat/useWebBoat.js';
import { ExplorePanel, type ExploreArea } from './explore/ExplorePanel.js';
import { useLayerCatalog } from './layers/useLayerCatalog.js';
import { MapControls } from './layout/MapControls.js';
import { Topbar } from './layout/Topbar.js';
import { usePanels } from './layout/usePanels.js';
import { showInOpenMap } from './map/openMap.js';
import { useCameraPersistence } from './map/useCameraPersistence.js';
import { useExploreLayer } from './map/useExploreLayer.js';
import { useMapOverlays } from './map/useMapOverlays.js';
import { useMapViewport } from './map/useMapViewport.js';
import { useDepths } from './depth/useDepths.js';
import { useOverlayIdentify } from './map/useOverlayLayers.js';
import { usePinLabelLayer } from './map/usePinLabelLayer.js';
import { usePoiLayer } from './map/usePoiLayer.js';
import { useRouteLayers } from './map/useRouteLayers.js';
import { useSavedStandLayer } from './map/useSavedStandLayer.js';
import { useShareHash } from './map/useShareHash.js';
import { useTransitLayers } from './map/useTransitLayers.js';
import { MapView } from './MapView.js';
import { MeasureTool } from './MeasureTool.js';
import { NavOverlay } from './nav/NavOverlay.js';
import { NavResumeCard } from './nav/NavResumeCard.js';
import { speak } from './nav/browserPlatform.js';
import { fetchNearbyStops, useNavView } from './nav/useNavView.js';
import { useWebNavigation } from './nav/useWebNavigation.js';
import { PlaceEditDialog } from './place/PlaceEditDialog.js';
import { PlaceOverlay } from './place/PlaceOverlay.js';
import { usePlaceActions } from './place/usePlaceActions.js';
import { usePlaceSelection } from './place/usePlaceSelection.js';
import { PoiViewportPanel } from './poi/PoiViewportPanel.js';
import { SeaGaps } from './map/SeaGaps.js';
import { PotentialBar } from './potential/PotentialBar.js';
import { useFishHunt } from './potential/useFishHunt.js';
import { getMyLocation } from './routing/geolocate.js';
import { useDirections } from './routing/useDirections.js';
import { useRoute } from './routing/useRoute.js';
import { SatelliteOverlay } from './satellites/SatelliteOverlay.js';
import { useSatelliteView } from './satellites/useSatelliteView.js';
import { SearchBox } from './SearchBox.js';
import { Notices } from './storage/Notices.js';
import { useUserData, type ImportResult } from './storage/useUserData.js';
import { useSync } from './sync/useSync.js';
import { ProfileOverlay } from './tracks/ProfileOverlay.js';
import { useTrackView } from './tracks/useTrackView.js';
import { TransitGuidance } from './transit/TransitGuidance.js';
import { useTransitView } from './transit/useTransitView.js';
import { useWeather } from './weather/useWeather.js';
import { WeatherDock } from './weather/WeatherDock.js';

// The side/overlay panels are code-split: none of them is needed for the
// initial map render, and Sidebar pulls in the GPX/KML import machinery.
const Sidebar = lazy(() => import('./Sidebar.js').then((m) => ({ default: m.Sidebar })));
const RoutePanel = lazy(() =>
  import('./routing/RoutePanel.js').then((m) => ({ default: m.RoutePanel })),
);
const WeatherPanel = lazy(() =>
  import('./weather/WeatherPanel.js').then((m) => ({ default: m.WeatherPanel })),
);
const SettingsPanel = lazy(() =>
  import('./settings/SettingsPanel.js').then((m) => ({ default: m.SettingsPanel })),
);
const DEFAULT_VIEW: MapViewState = { center: { lat: 59.91, lng: 10.75 }, zoom: 5 }; // Oslo

// Decoded once at startup; afterwards the map keeps the hash in sync. A share
// link (hash) always wins over the persisted last view.
const hashView = decodeMapHash(window.location.hash);
const initialView = hashView ?? DEFAULT_VIEW;
// A plan carried by the link the user opened; restored once storage is ready.
const linkedPlan = hashView?.route ? planFromHash(hashView.route) : null;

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

/**
 * The web shell: it puts the features together and decides which of them has the screen.
 * Each feature owns its state in its own folder (`usePlaceSelection`, `useTransitView`,
 * `useNavView`, `useSatelliteView`, `useFishHunt`, `useTrackView`, `usePanels`).
 *
 * The hooks that draw on the map add their layers and click handlers in the order they are
 * called here, so moving one changes what is on top and which click is answered first.
 */
export function App() {
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  // Only set once the user asks to be located; the card shows distances from it.
  const [userAt, setUserAt] = useState<LatLng | null>(null);
  const [locateRequest, setLocateRequest] = useState(0);

  // The boat screen follows the boat, so a card opened there leaves the map alone.
  const cameraHeldRef = useRef(false);
  const place = usePlaceSelection(map, initialView.pin ?? null, DEFAULT_VIEW.center, cameraHeldRef);
  const { target, getCenter, clear: clearPlace, closeCard } = place;
  const panels = usePanels(map, target);
  const { explore, close: closePanels, openCollectionsAt, openSettings } = panels;

  const data = useUserData();
  const sync = useSync(data);
  const garmin = useGarmin(sync, data);
  const appearance = useThemeMode(data, useSystemColorScheme());
  const mapStyleEditor = useMapStyleEditor(data);
  useEffect(() => {
    document.documentElement.dataset['theme'] = appearance.colorScheme;
    document.documentElement.style.colorScheme = appearance.colorScheme;
  }, [appearance.colorScheme]);

  // The described vehicle shapes both the planned route and the driven one, so
  // it is read before the planner and handed straight to it.
  const vehicle = useVehicleProfile(data);
  const boatCruise = useBoatCruise(data);
  const route = useRoute(vehicle.vehicle, boatCruise.kn);
  const boat = useWebBoat(data, boatCruise);
  const boatOn = boat.phase === 'on';
  cameraHeldRef.current = boatOn;
  // A plan left open when the boat screen came up (a mark found on launch) waits behind it.
  const planning = route.active && !boatOn;
  const showPlace = useCallback((at: LatLng) => map && showInOpenMap(map, at), [map]);
  // The place card's hand-off into the planner (seeds "My location" as start).
  const directions = useDirections(route);
  const nav = useWebNavigation();
  const transit = useTransitView(map, target, route, data, nav.phase);

  // The radius / measure tool: while open it owns map clicks. State and geometry
  // are shared with Android through useMeasure (@atlas/app-hooks).
  const measure = useMeasure();
  const measuringRef = useRef(measure.open);
  measuringRef.current = measure.open;
  // Route mode, the measure tool and a transit view own map clicks; identify, the POI card and
  // the route-click handler read this ref to yield.
  const blockPassiveClicksRef = useRef(false);
  // On the boat screen a tap always asks about the chart, until somebody is overboard.
  blockPassiveClicksRef.current = boatOn
    ? boat.mob !== null
    : route.active || measure.open || transit.nearby.view !== 'card';

  useRouteLayers(
    map,
    planning ? route : { ...route, active: false },
    transit.plan.enabled,
    measuringRef,
  );
  useTransitLayers(
    map,
    transit.plan.guidanceTrip ?? (transit.plan.enabled ? transit.plan.trip : null),
  );
  // The plan survives a reload, and rides along in the shareable URL hash.
  useRoutePlanPersistence(route, data, linkedPlan);
  useShareHash(map, place.pin, route.plan);

  const profilePreferences = useMapProfilePreferences(data);
  const profiles = useMapProfile(data, profilePreferences.profiles);
  useBoatMode(profiles.profile, route);
  const terrainPreference = usePersistedSetting(data, MAP_3D_VIEW_SETTING);
  const layers = useLayerCatalog(
    data,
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

  const { zoom: mapZoom, viewport } = useMapViewport(map, initialView.zoom);
  const pois = usePoiBrowse({
    origin: '',
    active: layers.poiShown,
    viewport,
    categories: layers.poiCategories,
    userAt,
  });
  const hunt = useFishHunt(layers, viewport, data, place);
  const mapOverlays = useMapOverlays(
    map,
    layers,
    viewport,
    hunt,
    blockPassiveClicksRef,
    appearance.colorScheme === 'dark',
  );
  const { overlays } = mapOverlays;
  const depths = useDepths(layers, overlays);
  const depthWatch = useDepthWatch({
    on: boatOn,
    live: boat.status.state === 'live',
    fix: boat.fix,
    source: depths.source,
    depth: layers.depth,
    speak,
  });
  const satellites = useSatelliteView(map, overlays, setUserAt);
  const navView = useNavView(map, nav, route, data, profiles, clearPlace, boat.start);
  const { setTarget: setWeatherTarget } = place.weatherAt;
  const boatView = useBoatView(
    map,
    boat,
    useCallback(() => {
      clearPlace();
      closePanels();
      setWeatherTarget(null);
    }, [clearPlace, closePanels, setWeatherTarget]),
  );
  /** The ordinary map: nothing under way by road or by boat. */
  const idle = navView.idle && !boatOn;

  // Only draw places that are effectively visible — their own toggle on and no
  // ancestor folder hidden (@atlas/core visibleOnMap). The Sidebar still lists
  // every place so hidden ones can be shown again.
  const visiblePlaces = useMemo(
    () => visibleOnMap(data.places, data.collections),
    [data.places, data.collections],
  );
  // A saved stand draws its own rose, so which way it faces is visible on the
  // map that planned it — and it follows the same visibility rules as its pin.
  useSavedStandLayer(map, visiblePlaces);
  // Names under the pins of folders and tags the user switched labels on for.
  const pinLabels = usePinLabels(data, visiblePlaces, data.collections);
  usePinLabelLayer(map, pinLabels.features);

  const weatherTarget = place.weatherAt.target;
  const weather = useWeather(weatherTarget);

  // ---- picking ----

  usePoiLayer(map, pois.results, place.pickPoi, blockPassiveClicksRef);
  const { pickSearch, showSaved } = place;
  const onSearchSelect = useCallback(
    (result: MainSearchResult) => {
      if ('collectionTarget' in result) {
        openCollectionsAt(result.collectionTarget);
        clearPlace();
        return;
      }
      closePanels();
      pickSearch(result);
    },
    [openCollectionsAt, clearPlace, closePanels, pickSearch],
  );
  const { keepFor } = explore;
  const onPickExplore = useCallback(
    (result: SearchResult) => {
      keepFor(result);
      onSearchSelect(result);
    },
    [keepFor, onSearchSelect],
  );
  useExploreLayer(map, explore.results, onPickExplore, blockPassiveClicksRef);

  const { pick: pickSatellite, clear: clearSatellite } = satellites;
  const onSatellitePick = useCallback(
    (hit: { layerId: string; noradId: number }) => {
      const center = getCenter();
      if (center && pickSatellite(hit, center)) closeCard();
    },
    [getCenter, pickSatellite, closeCard],
  );
  useOverlayIdentify(
    map,
    overlays,
    blockPassiveClicksRef,
    place.showIdentify,
    onSatellitePick,
    mapOverlays.weatherAtTap,
    hunt.lake.canSelect && idle && !panels.leftOpen
      ? (at) => {
          clearPlace();
          hunt.lake.select(at);
        }
      : undefined,
    depths.depthAt,
    layers.chart,
  );
  // A place selection supersedes an orbit selection; this also covers POIs
  // whose own layer-specific click handler runs before the shared map handler.
  useEffect(() => {
    if (target) clearSatellite();
  }, [target, clearSatellite]);

  // ---- the library ----

  // "Directions" on the place card opens the planner with that point as the
  // destination (Android parity): the planner is the one travel-mode picker, so
  // public transport is offered there whether the trip started from a map pin
  // or from the Route button. Turn-by-turn then starts from the panel.
  const { planTo } = directions;
  const directionsTo = useCallback(
    (at: LatLng, name?: string) => {
      clearPlace();
      planTo(at, name);
    },
    [clearPlace, planTo],
  );
  const tracks = useTrackView({
    map,
    data,
    route,
    nav,
    garmin,
    startBoat: boat.start,
    closePanels,
    clearPlace,
    directionsTo,
  });
  const actions = usePlaceActions(map, data, place);
  const { editing } = actions;
  // The Go button on a collection row. The planner takes the bottom of the
  // screen, so the panel that launched the trip steps aside — the same
  // hand-off the Android favourites sheet makes.
  const goToPlace = useCallback(
    (saved: PlaceRecord) => {
      closePanels();
      directionsTo({ lat: saved.lat, lng: saved.lng }, saved.name);
    },
    [closePanels, directionsTo],
  );
  // Every pinned place, in the order Collections draws its tiles.
  const quickAccessPlaces = useMemo(() => quickAccessTiles(data.places, true).shown, [data.places]);
  const showQuickAccessPlace = useCallback(
    (saved: PlaceRecord) => {
      closePanels();
      clearPlace();
      showSaved(saved);
    },
    [closePanels, clearPlace, showSaved],
  );
  const savePermit = useSavePermit('', data);
  const { show: showTrack } = tracks;
  const onImported = useCallback(
    (result: ImportResult) => {
      const first = result.tracks[0];
      if (first) showTrack(first);
      else if (result.places[0]) showSaved(result.places[0]);
    },
    [showTrack, showSaved],
  );

  const currentExploreArea = useExploreArea(viewport);
  const getExploreArea = useCallback((): ExploreArea => {
    if (!map) return { center: DEFAULT_VIEW.center, radiusM: 5_000 };
    const center = map.getCenter();
    const { lat, lng } = map.getBounds().getNorthEast();
    const at = { lat: center.lat, lng: center.lng };
    return { center: at, radiusM: clampExploreRadiusM(haversineM(at, { lat, lng })) };
  }, [map]);
  // Auto-save the camera; restore it on startup when the URL has no view hash.
  useCameraPersistence(map, data, initialView, hashView === null);

  // A panel or list holds the left edge, so cards and the dock stand clear of it.
  const leftTaken = panels.leftOpen || hunt.listOpen;
  const dockOn = mapOverlays.timeDockOn || layers.poiShown;

  return (
    <main
      style={
        {
          height: '100%',
          position: 'relative',
          '--boat-left': `${boatView.inset.left}px`,
          '--boat-bottom': `${boatView.inset.bottom}px`,
        } as CSSProperties
      }
      data-boat={boatOn || undefined}
    >
      <MapView
        initialView={initialView}
        pin={place.pin}
        selected={target?.position ?? null}
        places={visiblePlaces}
        onPinChange={place.movePin}
        onPinDrop={place.dropPin}
        onSelect={place.pickOnMap}
        onUserLocation={setUserAt}
        onMapReady={setMap}
        suppressPoiClicks={blockPassiveClicksRef}
        colorScheme={appearance.colorScheme}
        profile={profiles.profile.id}
        customStyle={mapStyleEditor.value}
        basemap={layers.basemapOn}
        poi={layers.poiShown}
        poiCategories={layers.poiCategories}
        terrain={terrain3d}
        locateRequest={locateRequest}
        nautical={boatOn || route.profile === 'boat'}
      />
      <NavOverlay view={navView} target={target} onClearTarget={clearPlace} />
      <Topbar hidden={!idle && nav.phase !== 'preview'} panels={panels} place={place}>
        <SearchBox
          onSelect={onSearchSelect}
          onFollowTrack={(track) => void tracks.followTrack(track)}
          getBias={getCenter}
          places={data.places}
          tracks={data.tracks}
          folders={data.collections}
          quickAccess={quickAccessPlaces}
          onPickPlace={showQuickAccessPlace}
          settings={data}
        />
      </Topbar>
      {/* Only on an idle map: a trip in progress outranks a lost one. */}
      {idle && !route.active && boat.resumable ? (
        <BoatResumeCard boat={boat} />
      ) : (
        idle && <NavResumeCard resume={navView.resume} />
      )}
      {boatOn && (
        <BoatScreen
          boat={boat}
          depth={layers.depth}
          depthWatch={depthWatch}
          camera={boatView.camera}
          panelRef={boatView.panelRef}
        />
      )}
      {boatView.asked && (
        <BoatDialog
          title={tr('Steer for {name} instead?', { name: place.target?.name ?? tr('this point') })}
          body={tr('The route you are steering ends.')}
          actions={[{ label: tr('Steer here'), onPick: () => boat.start(boatView.asked) }]}
          keepLabel={tr('Keep my route')}
          onClose={() => boatView.setAsked(null)}
        />
      )}
      {idle && !panels.leftOpen && (
        <PotentialBar hunt={hunt} saveEnabled={data.status === 'ready'} />
      )}
      {idle && <SeaGaps gaps={mapOverlays.seaGaps} />}
      {/* The weather layer's scale and timeline: present exactly while a
          weather field is switched on, like a layer's own controls. */}
      {dockOn && idle && (
        <WeatherDock
          maps={mapOverlays.maps}
          title={mapOverlays.title}
          shifted={leftTaken || Boolean(target) || layers.poiShown}
          compactHidden={Boolean(target) || route.active}
          sky={mapOverlays.sky}
          lightningOn={mapOverlays.lightningOn}
          auroraOn={mapOverlays.auroraOn}
          daylight={mapOverlays.daylight}
          poiOn={layers.poiShown}
          poiCategories={layers.poiCategories}
          onTogglePoiCategory={layers.togglePoiCategory}
          onShowAllPois={layers.showAllPoiCategories}
        />
      )}
      {idle && (
        <MapControls
          map={map}
          layers={layers}
          mapZoom={mapZoom}
          dockOn={dockOn}
          targets={hunt.targets}
          profiles={profiles}
          profilePreferences={profilePreferences}
          onPickProfile={onPickProfile}
          onCustomizeProfiles={() => openSettings('profiles')}
          terrain3d={terrain3d}
          onToggleTerrain={() => void terrainPreference.setValue((current) => !current)}
          measure={measure}
          onLocate={() => setLocateRequest((request) => request + 1)}
          onFollowPosition={navView.startExplorer}
          boating={route.profile === 'boat'}
          onPlanRoute={() => {
            clearPlace();
            closePanels();
            route.start();
          }}
        />
      )}
      {map && measure.open && idle && (
        <MeasureTool map={map} measure={measure} onClose={() => measure.setOpen(false)} />
      )}
      {/* The cards are hidden mid-trip along with the rest of the map chrome. */}
      {idle && <SatelliteOverlay view={satellites} shifted={leftTaken} getCenter={getCenter} />}
      {/* A tap on the chart is still answered on the boat screen, unless it is the way
          back to a person. */}
      {(idle || (boatOn && !boat.mob)) && (
        <PlaceOverlay
          place={place}
          actions={actions}
          hunt={hunt}
          transit={transit}
          userAt={userAt}
          saveEnabled={data.status === 'ready'}
          routeActive={planning}
          shifted={leftTaken}
          onDirections={boatOn ? boatView.steerTo : directionsTo}
          onAddStop={route.addWaypoint}
        />
      )}
      {layers.poiShown && !panels.leftOpen && !target && !route.active && idle && (
        <PoiViewportPanel
          list={pois.list}
          loading={pois.loading}
          error={pois.error}
          tooWide={pois.tooWide}
          categories={layers.poiCategories}
          onToggleCategory={layers.togglePoiCategory}
          onShowAll={layers.showAllPoiCategories}
          onPick={place.pickPoiFromList}
        />
      )}
      {panels.panel === 'explore' && idle && (
        <ExplorePanel
          key={profiles.profile.id}
          getArea={getExploreArea}
          currentArea={currentExploreArea}
          profileId={profiles.profile.id}
          settings={data}
          onPick={onPickExplore}
          onResultsChange={explore.setResults}
          onClose={() => {
            explore.clear();
            closePanels();
          }}
        />
      )}
      {/* Opened from the card's Edit action, and straight after saving a pin
          that has only its coordinates for a name. */}
      {editing && (
        <PlaceEditDialog
          place={editing}
          collections={data.collections}
          places={data.places}
          tracks={data.tracks}
          onPatch={(patch) => void data.updatePlace(editing.id, patch)}
          onDelete={() => void data.deletePlace(editing.id)}
          onShowInCollections={() => {
            actions.closeEditor();
            openCollectionsAt({ kind: 'place', id: editing.id });
          }}
          onClose={actions.closeEditor}
        />
      )}
      <Notices data={data} />
      {/* One boundary per lazy panel: a shared one hides every panel already on
          screen while the next one's code loads, so the first route of a session
          made the planner blink away and dropped focus from its stop field. */}
      <Suspense fallback={null}>
        {weatherTarget && (
          <WeatherPanel
            target={weatherTarget}
            weather={weather}
            settings={data}
            onRetarget={place.weatherAt.retarget}
            onClose={() => place.weatherAt.setTarget(null)}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {planning && (
          <RoutePanel
            route={route}
            cruise={boatCruise}
            depth={layers.depth}
            depthSource={depths.source}
            onShowPlace={showPlace}
            onShowChart={
              layers.chart || !layers.catalog.some((meta) => meta.id === NAUTICAL_CHART_ID)
                ? undefined
                : () => layers.toggle(NAUTICAL_CHART_ID)
            }
            transit={transit.plan}
            places={data.places}
            collections={data.collections}
            getBias={getCenter}
            getMyLocation={getMyLocation}
            locatingOrigin={directions.locatingOrigin}
            fetchNearby={fetchNearbyStops}
            onNavigate={navView.startNavigation}
            onOpenVehicleSettings={() => openSettings('navigation')}
            tollVehicle={vehicle.tollVehicle}
            garmin={garmin}
            onOpenGarminSettings={() => openSettings('account')}
            onStartTransitGuidance={transit.startGuidance}
            onSaveTrack={async (trackData, name, collectionId, metadata) =>
              (await data.saveTrack(trackData, name, collectionId, metadata)) !== null
            }
          />
        )}
      </Suspense>
      {transit.plan.guidanceTrip && (
        <TransitGuidance trip={transit.plan.guidanceTrip} onStop={transit.plan.stopGuidance} />
      )}
      <Suspense fallback={null}>
        {panels.panel === 'collections' && (
          <Sidebar
            data={data}
            garmin={garmin}
            onEditGarminCourse={(id) => void tracks.editGarminCourse(id)}
            onRevealGarminItem={(item) => {
              panels.reveal(item);
              if (item.kind === 'track') tracks.showWhenListed(item.id);
            }}
            pinLabels={pinLabels}
            selectedTrackId={tracks.selectedId}
            revealItem={panels.revealItem}
            onRevealed={panels.onRevealed}
            onShowPlace={showSaved}
            onShowTrack={showTrack}
            onPlanTrack={tracks.planTrack}
            onGoToPlace={goToPlace}
            onGoToTrackStart={(track) => void tracks.goToStart(track)}
            onFollowTrack={(track) => void tracks.followTrack(track)}
            onSharePlace={actions.sharePlace}
            onImported={onImported}
            onSavePermit={savePermit}
            getMapCenter={getCenter}
            map={map}
            onSelectTrack={tracks.select}
            suppressMapClicks={blockPassiveClicksRef}
            onClose={closePanels}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {panels.panel === 'settings' && (
          <SettingsPanel
            // A deep link while Settings is already open (Customise profiles)
            // must still land on its section, and the panel only reads it on mount.
            key={panels.settingsSection}
            section={panels.settingsSection}
            alertCount={panels.statusAlerts.length}
            sync={sync}
            garmin={garmin}
            storage={data}
            appearance={appearance}
            mapStyle={mapStyleEditor}
            navPrefs={navView.prefs}
            vehicle={vehicle}
            transitPreferences={transit.preferences}
            layers={layers}
            mapZoom={mapZoom}
            profilePreferences={profilePreferences}
            activeProfileId={profiles.profile.id}
            onPickProfile={onPickProfile}
            onExportAll={() => void data.exportAll()}
            transfer={data.transfer}
            onClose={closePanels}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {!boatOn && <ProfileOverlay route={route} tracks={tracks} />}
      </Suspense>
    </main>
  );
}

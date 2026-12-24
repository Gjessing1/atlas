import { tr } from '@atlas/core';
import type {
  MapStyleEditorController,
  MapProfilePreferencesController,
  RegionPackJobsController,
  SyncState,
  GarminState,
  ThemeModeController,
  NavPrefsController,
  VehicleProfileController,
  TransitPreferencesController,
  PinLabelsController,
  LibraryMatches,
} from '@atlas/app-hooks';
import { libraryPlaceName, libraryTrackStart } from '@atlas/app-hooks';
import type { CollectionRevealTarget, DepthDates, LatLng, LngLatBbox } from '@atlas/core';
import type { TrackRecord } from '@atlas/storage';

import type { OverlaysController } from '../layers/useOverlays';
import type { TileSource } from '../map/useTileSource';
import type { NavPipController } from '../nav/useNavigationPip';
import type { NavigationDiagnosticsController } from '../nav/useNavigationDiagnostics';
import type { LocalPack } from '../regions/packs';
import type { ChartOffline } from '../regions/useChartOffline';
import type { OfflinePrefsController } from '../regions/useOfflinePrefs';
import type { PackDownloadsController } from '../regions/usePackDownloads';
import type { ImportOptions, ImportResult, UserData } from '../useUserData';
import type { DestinationTarget } from './DestinationCard';
import { FavoritesSheet } from './FavoritesSheet';
import { ItemEditSheet } from './ItemEditor';
import { LayersSheet, type KeepOfflineControls } from './LayersSheet';
import type { PrimarySurface, PrimarySurfaceKind } from './primarySurface';
import { SettingsSheet } from './SettingsSheet';
import type { ShareTarget } from './ShareSheet';
import { savedPlaceTarget } from './useDestination';

interface AppSheetsProps {
  data: UserData;
  sync: SyncState;
  garmin: GarminState;
  packs: LocalPack[];
  onPacksChanged: () => void;
  bottomInset: number;
  /** The map view's centre, which Collections' Nearby place sort measures from. */
  getMapCenter: () => Promise<LatLng | null>;

  /** The open primary surface; each sheet here shows only for its own kind. */
  surface: PrimarySurface | null;
  onCloseSurface: (kind: PrimarySurfaceKind) => void;
  /** System Back on a surface: to the menu when that opened it, else to the map. */
  onBackSurface: (kind: PrimarySurfaceKind) => boolean;
  /** Collections leaves the map usable behind it (see FavoritesSheet). */
  favoritesOverMap: boolean;
  mapBbox: LngLatBbox | null;
  onLibraryMatchesChange: (matches: LibraryMatches | null) => void;
  onRevealedCollectionItem: () => void;
  /** Open Collections at an item from elsewhere (Settings › Garmin courses). */
  onRevealCollectionItem: (target: CollectionRevealTarget) => void;
  /** Show a saved track on the map by id — it may have been created a moment ago. */
  onShowSavedTrack: (trackId: string) => void;
  /** "Keep this area offline" for the switched-on derived surface. */
  keepOffline?: KeepOfflineControls;
  chartOffline: ChartOffline;
  /** Of the charted depths where the map is looking. */
  depthDates: DepthDates | null;
  /** Overlay catalog + per-device state for the Layers sheet. */
  overlays: OverlaysController;
  profilePreferences: MapProfilePreferencesController;
  /** The profile on the map now, so deleting it in Settings can fall back to its base. */
  activeProfileId: string;
  onPickProfile: (id: string) => void;
  /** Basemap tile source — Settings owns the "stream tiles anyway" switch. */
  tiles: TileSource;
  appearance: ThemeModeController;
  mapStyleEditor: MapStyleEditorController;
  navPrefs: NavPrefsController;
  vehicle: VehicleProfileController;
  transitPreferences: TransitPreferencesController;
  /** Which folders and tags draw their pins' names (Collections owns the switches). */
  pinLabels: PinLabelsController;
  navDiagnostics: NavigationDiagnosticsController;
  pip: NavPipController;
  regionJobs: RegionPackJobsController;
  /** Background pack downloads (progress, resume, cancel) and their preferences. */
  downloads: PackDownloadsController;
  offlinePrefs: OfflinePrefsController;
  onDrawRegion: () => void;

  /** Open the destination card for a favorite/saved place. */
  onPickDestination: (target: DestinationTarget) => void;
  /** Plan a route from here to a saved place — Quick access's one-tap arrow. */
  onDirectionsTo: (to: { lat: number; lng: number }, name: string) => void;
  /** Frame a track on the map and open its profile (a track row's name). */
  onShowTrack: (track: TrackRecord) => void;
  /** Convert a stored/imported track to an editable snapped route. */
  onPlanTrack: (track: TrackRecord) => void;
  /** Guidance along a saved track's own line. */
  onFollowTrack: (track: TrackRecord) => void;
  /** Open the share-format chooser for a point (a place row's Share…). */
  onShare: (target: ShareTarget) => void;
  /** Open a Garmin course in the planner to reshape and replace it. */
  onEditGarminCourse: (id: string) => void;
  onImportTracks: (options?: ImportOptions) => Promise<ImportResult | null>;
  /** Resolve an iNatur permit link/id and import its boundary as a track. */
  onImportInatur: (input: string, options?: ImportOptions) => Promise<ImportResult | null>;
}

/**
 * All modal surfaces above the map: the ☰ sheets (Collections, Layers,
 * Settings) and the focused place editor. Pure wiring between the shared
 * user-data/sync hooks and the sheet components — no logic of its own.
 */
export function AppSheets({
  data,
  sync,
  garmin,
  packs,
  onPacksChanged,
  bottomInset,
  getMapCenter,
  surface,
  onCloseSurface,
  onBackSurface,
  favoritesOverMap,
  mapBbox,
  onLibraryMatchesChange,
  onRevealedCollectionItem,
  onRevealCollectionItem,
  onShowSavedTrack,
  keepOffline,
  chartOffline,
  depthDates,
  overlays,
  profilePreferences,
  activeProfileId,
  onPickProfile,
  tiles,
  appearance,
  mapStyleEditor,
  navPrefs,
  vehicle,
  transitPreferences,
  pinLabels,
  navDiagnostics,
  pip,
  regionJobs,
  downloads,
  offlinePrefs,
  onDrawRegion,
  onPickDestination,
  onDirectionsTo,
  onShowTrack,
  onPlanTrack,
  onFollowTrack,
  onShare,
  onEditGarminCourse,
  onImportTracks,
  onImportInatur,
}: AppSheetsProps) {
  const closeCollections = () => onCloseSurface('collections');
  const editPlaceId = surface?.kind === 'edit-place' ? surface.placeId : null;
  const editPlace = data.places.find((place) => place.id === editPlaceId) ?? null;
  return (
    <>
      <FavoritesSheet
        visible={surface?.kind === 'collections'}
        garmin={garmin}
        onRevealGarminItem={onRevealCollectionItem}
        onShowGarminTrack={(id) => {
          closeCollections();
          onShowSavedTrack(id);
        }}
        onEditGarminCourse={(id) => {
          closeCollections();
          onEditGarminCourse(id);
        }}
        revealItem={surface?.kind === 'collections' ? surface.reveal : null}
        onRevealed={onRevealedCollectionItem}
        onClose={closeCollections}
        onBack={() => onBackSurface('collections')}
        places={data.places}
        tracks={data.tracks}
        trackDigests={data.trackDigests}
        fillTrackDigests={data.fillTrackDigests}
        collections={data.collections}
        pinLabels={pinLabels}
        onFlyTo={(place) => onPickDestination(savedPlaceTarget(place))}
        onNavigate={(p) => {
          closeCollections();
          onDirectionsTo({ lat: p.lat, lng: p.lng }, p.name);
        }}
        onNavigateTrackStart={(track) =>
          void libraryTrackStart(track.id, data.trackDigests, data.getTrackData).then((start) => {
            if (start) onDirectionsTo(start, tr('{name} start', { name: track.name }));
          })
        }
        onSharePlace={(place) =>
          onShare({ lat: place.lat, lng: place.lng, name: libraryPlaceName(place) })
        }
        onPatch={(id, patch) => void data.updatePlace(id, patch)}
        onDelete={(id) => void data.deletePlace(id)}
        onShowTrack={onShowTrack}
        onPlanTrack={onPlanTrack}
        onFollowTrack={onFollowTrack}
        onPatchTrack={(id, patch) => void data.updateTrack(id, patch)}
        onDeleteTrack={(id) => void data.deleteTrack(id)}
        onExportTrack={(id, format) => void data.exportTrack(id, format)}
        onCreateFolder={(name, parentId) => void data.createCollection(name, parentId)}
        onRenameFolder={(id, name) => void data.renameCollection(id, name)}
        onSetFolderIcon={(id, icon) => void data.setCollectionIcon(id, icon)}
        onMoveFolder={(id, parentId) => void data.moveCollection(id, parentId)}
        onSetFolderVisible={(id, v) => void data.setCollectionVisible(id, v)}
        onDeleteFolder={(id) => void data.deleteCollection(id)}
        onSetAllVisible={(v) => void data.setAllVisible(v)}
        onShowOnlyTracks={(ids) => void data.showOnlyTracks(ids)}
        onSetTracksVisible={(ids, visible) => void data.setTracksVisible(ids, visible)}
        onExportAll={() => void data.exportAll()}
        transfer={data.transfer}
        onImport={onImportTracks}
        onImportInatur={onImportInatur}
        onDrop={(drag, target, zone) => void data.arrangeCollectionItem(drag, target, zone)}
        getMapCenter={getMapCenter}
        overMap={favoritesOverMap}
        mapBbox={mapBbox}
        onMatchesChange={onLibraryMatchesChange}
        bottomInset={bottomInset}
      />
      {editPlace ? (
        <ItemEditSheet
          key={editPlace.id}
          item={{ kind: 'place', record: editPlace }}
          places={data.places}
          tracks={data.tracks}
          collections={data.collections}
          onSave={(patch) => void data.updatePlace(editPlace.id, patch)}
          onDelete={() => void data.deletePlace(editPlace.id)}
          onClose={() => onCloseSurface('edit-place')}
          bottomInset={bottomInset}
        />
      ) : null}
      <LayersSheet
        visible={surface?.kind === 'layers'}
        onClose={() => onCloseSurface('layers')}
        onBack={() => onBackSurface('layers')}
        overlays={overlays}
        keepOffline={keepOffline}
        chartOffline={chartOffline}
        depthDates={depthDates}
        bottomInset={bottomInset}
      />
      <SettingsSheet
        visible={surface?.kind === 'settings'}
        section={surface?.kind === 'settings' ? surface.section : null}
        onClose={() => onCloseSurface('settings')}
        onBack={() => onBackSurface('settings')}
        sync={sync}
        garmin={garmin}
        packs={packs}
        onPacksChanged={onPacksChanged}
        storage={data.storage}
        storageState={data}
        tiles={tiles}
        onExportAll={() => void data.exportAll()}
        transfer={data.transfer}
        appearance={appearance}
        mapStyleEditor={mapStyleEditor}
        overlays={overlays}
        profilePreferences={profilePreferences}
        activeProfileId={activeProfileId}
        onPickProfile={onPickProfile}
        navPrefs={navPrefs}
        vehicle={vehicle}
        transitPreferences={transitPreferences}
        navDiagnostics={navDiagnostics}
        pip={pip}
        regionJobs={regionJobs}
        downloads={downloads}
        offlinePrefs={offlinePrefs}
        chartOffline={chartOffline}
        onDrawRegion={onDrawRegion}
        bottomInset={bottomInset}
      />
    </>
  );
}

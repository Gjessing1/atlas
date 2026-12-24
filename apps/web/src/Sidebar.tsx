import {
  libraryPlaces,
  libraryPlaceLine,
  libraryPlaceName,
  libraryVisibility,
  quickAccessTags,
  quickAccessTiles,
  libraryOnMapCount,
  folderContentsLine,
  libraryTrackLine,
  libraryTrackTags,
  type LibraryPlaceSort,
  type LibraryTrackSort,
  ancestorFolderIds,
  filterCollectionRecords,
  activityYears,
  librarySports,
  libraryTracks,
  libraryTracksInView,
  libraryPlacesInView,
  type LibraryMatches,
  libraryTrackAwayM,
  libraryDigestOrder,
  type LibraryView,
  parseCollectionQuery,
  promoteParentId,
  type PinLabelsController,
  type GarminState,
  canFollowTrack,
  FOLLOW_TRACK_LABEL,
  libraryPlaceActions,
  libraryTrackActions,
  type LibraryPlaceVerb,
  type LibraryTrackVerb,
  tagLabeller,
  tagOptions,
  tagQuery,
  useCollectionTree,
  cancelledImportMessage,
  useTransferActive,
} from '@atlas/app-hooks';
import { TransferProgress } from './TransferProgress.js';
import {
  trn,
  folderHasPinLabels,
  tagHasPinLabels,
  type CollectionRevealTarget,
  type LatLng,
  recentLucideIcons,
  tr,
} from '@atlas/core';
import type { ImportSummary, PlaceRecord, TrackRecord } from '@atlas/storage';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronIcon,
  EyeIcon,
  FolderIcon,
  FolderPlusIcon,
  LayersIcon,
  MapPinIcon,
  PinLabelIcon,
  PlayIcon,
  SearchIcon,
} from './icons.js';
import { useLibraryMatchesLayer } from './map/useLibraryMatchesLayer.js';
import { CollectionMenu } from './sidebar/CollectionMenu.js';
import { GarminCourses } from './settings/GarminCourses.js';
import type { ConfirmRequest } from './sidebar/ConfirmDialog.js';
import { ConfirmDialog } from './sidebar/ConfirmDialog.js';
import { PlaceIcon, FolderGlyph } from './PlaceIcon.js';
import { FolderIconDialog, GarminSendDialog, MoveDialog } from './sidebar/RowDialogs.js';
import { ItemEditor } from './sidebar/ItemEditor.js';
import { TrackThumb } from './sidebar/TrackThumb.js';
import { useMapInView } from './sidebar/useMapInView.js';
import { useSidebarDnd } from './sidebar/useSidebarDnd.js';
import { ReorderHandle } from './Reorder.js';
import type { ImportOptions, ImportResult, UserData } from './storage/useUserData.js';

interface SidebarProps {
  data: UserData;
  garmin: GarminState;
  onRevealGarminItem: (target: CollectionRevealTarget) => void;
  /** Open a Garmin course in the planner to reshape and replace it. */
  onEditGarminCourse: (id: string) => void;
  /** Which folders and tags draw their pins' names on the map. */
  pinLabels: PinLabelsController;
  selectedTrackId: string | null;
  /**
   * A place to bring into view as the sidebar opens: its folders are expanded
   * and the row is scrolled to and highlighted. Null when nothing asked.
   */
  revealItem?: CollectionRevealTarget | null;
  /** The reveal has been carried out; the caller can drop its request. */
  onRevealed?: () => void;
  onShowPlace: (place: PlaceRecord) => void;
  onShowTrack: (track: TrackRecord) => void;
  /** Convert a stored/imported track into an editable snapped route. */
  onPlanTrack: (track: TrackRecord) => void;
  /** Plan a trip to this place — a row menu's Navigate to. */
  onGoToPlace: (place: PlaceRecord) => void;
  /** Plan a trip to where a track begins — a track row's Navigate to start. */
  onGoToTrackStart: (track: TrackRecord) => void;
  /** Guidance along the saved line itself, from its start. */
  onFollowTrack: (track: TrackRecord) => void;
  /** Share a place's link: the OS share sheet where there is one, else the clipboard. */
  onSharePlace: (place: PlaceRecord) => Promise<'shared' | 'copied'>;
  onImported: (result: ImportResult) => void;
  /** Resolve and persist an iNatur permit as a filled area overlay. */
  onSavePermit: (input: string, options?: ImportOptions) => Promise<TrackRecord | null>;
  /** The map view's centre, which the Nearby place sort measures from. */
  getMapCenter: () => LatLng | null;
  /** The map the In view filter follows and the list's matches are marked on. */
  map: maplibregl.Map | null;
  /** Select a track whose mark was clicked on the map, without moving the camera. */
  onSelectTrack: (id: string) => void;
  /** True while map clicks belong to a tool (planner, ruler) rather than to the list's marks. */
  suppressMapClicks: { readonly current: boolean };
  onClose: () => void;
}

/**
 * Plain-language result of a backup restore. "Skipped" is worth saying out
 * loud: a merge that writes nothing looks broken otherwise, when in fact it
 * means the device already had newer copies of everything.
 */
function describeRestore(s: ImportSummary): string {
  const parts: string[] = [];
  const { places, tracks, collections, settings } = s;
  if (places.imported > 0) parts.push(trn(places.imported, '{n} place', '{n} places'));
  if (tracks.imported > 0) parts.push(trn(tracks.imported, '{n} track', '{n} tracks'));
  if (collections.imported > 0) {
    parts.push(trn(collections.imported, '{n} folder', '{n} folders'));
  }
  if (settings.imported > 0) parts.push(trn(settings.imported, '{n} setting', '{n} settings'));
  const skipped = s.places.skipped + s.tracks.skipped + s.collections.skipped + s.settings.skipped;
  const tail = skipped > 0 ? tr(' {skipped} already up to date.', { skipped }) : '';
  if (parts.length === 0) return tr('Backup restored — everything here was already up to date.');
  return tr('Restored {parts}.', { parts: parts.join(', ') }) + tail;
}

/**
 * Inline name field for creating/renaming a folder — Enter or blur commits,
 * Escape abandons. Replaces window.prompt, which blocks the page, cannot be
 * styled, and is outright hostile on mobile.
 */
function FolderNameInput({
  initial,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string;
  placeholder: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const commit = () => {
    const name = value.trim();
    if (name && name !== initial) onCommit(name);
    else onCancel();
  };
  return (
    <input
      className="folder-name-input"
      autoFocus
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
    />
  );
}

/**
 * A row's tags, as buttons that filter the tree to them.
 *
 * They were already written on every saved stand (`spotPlaceDraft` tags them
 * `hunt`/`spot`/`stand`) and rendered as inert text: a vocabulary the app kept
 * and the user could not use. Tapping one writes `#tag` into the filter box —
 * visibly, so it can be edited or cleared like anything else typed there.
 */
function TagChips({
  tags,
  labelOf,
  onPick,
}: {
  tags: readonly string[];
  labelOf: (tag: string) => string;
  onPick: (query: string) => void;
}) {
  if (tags.length === 0) return null;
  return (
    <div className="item-tags">
      {tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className="tag-chip"
          // The word alone is the label a screen reader would otherwise read,
          // and "stand" says nothing about what pressing it does.
          aria-label={tr('Filter by {labelOf}', { labelOf: labelOf(tag) })}
          title={tr('Filter by {labelOf}', { labelOf: labelOf(tag) })}
          onClick={() => onPick(tagQuery(labelOf(tag)))}
        >
          {labelOf(tag)}
        </button>
      ))}
    </div>
  );
}

/**
 * The "names on the map" switch, on a folder row and beside a `#tag` filter.
 * Quiet while off, like the row tools; in the accent colour while on, so a
 * labelled folder can be told apart without hovering it.
 */
function PinLabelToggle({
  on,
  what,
  onToggle,
}: {
  on: boolean;
  what: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`icon-button label-toggle${on ? ' on' : ''}`}
      title={
        on
          ? tr('Hide names of {what} on the map', { what })
          : tr('Show names of {what} on the map', { what })
      }
      aria-label={tr('Names of {what} on the map', { what })}
      aria-pressed={on}
      onClick={onToggle}
    >
      <PinLabelIcon size={18} />
    </button>
  );
}

/** What an unknown folder holds — nothing — for its contents line. */
const EMPTY_FOLDER = { children: [], places: [], tracks: [] };

export function Sidebar({
  data,
  garmin,
  onRevealGarminItem,
  onEditGarminCourse,
  pinLabels,
  selectedTrackId,
  revealItem = null,
  onRevealed,
  onShowPlace,
  onShowTrack,
  onPlanTrack,
  onGoToPlace,
  onGoToTrackStart,
  onFollowTrack,
  onSharePlace,
  onImported,
  onSavePermit,
  getMapCenter,
  map,
  onSelectTrack,
  suppressMapClicks,
  onClose,
}: SidebarProps) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  // A running export blocks an import too: one transfer at a time.
  const importing = useTransferActive(data.transfer);
  const [importOpen, setImportOpen] = useState(false);
  const [importTarget, setImportTarget] = useState('root');
  const [importFolderName, setImportFolderName] = useState('');
  // iNatur permit-boundary tool: paste an offer link/id, get its area as a
  // track. Its own toggle so the hunting workflow doesn't crowd the GPX import.
  const [inaturOpen, setInaturOpen] = useState(false);
  const [inaturInput, setInaturInput] = useState('');
  const [inaturBusy, setInaturBusy] = useState(false);
  const [inaturError, setInaturError] = useState<string | null>(null);
  // Folders whose contents are showing. Empty by default: a collection with a
  // dozen folders opened as one long wall of every place at once, and the list
  // the user came for was somewhere in the middle of it. Session-only — which
  // folders are open is a view preference, not user data.
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  // Totals from a restored backup — merges by id, so nothing new shows up in
  // the lists to tell the user it worked. Reported explicitly instead.
  const [restored, setRestored] = useState<ImportSummary | null>(null);
  // Folder id being renamed, and where a new folder is being named
  // ({ parentId } — null parent means the root level).
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ parentId: string | null } | null>(null);
  // Pending destructive action, awaiting the confirmation dialog.
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [iconFolderId, setIconFolderId] = useState<string | null>(null);
  const iconFolder = data.collections.find(({ id }) => id === iconFolderId);
  // A row's Move to folder and Send to Garmin, each its own small dialog.
  const [moving, setMoving] = useState<
    { kind: 'place'; record: PlaceRecord } | { kind: 'track'; record: TrackRecord } | null
  >(null);
  const [sendingTrack, setSendingTrack] = useState<TrackRecord | null>(null);
  // "Link copied" after a row's Share fell back to the clipboard; clears itself.
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!shareNotice) return;
    const timer = window.setTimeout(() => setShareNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [shareNotice]);
  // What the tree is narrowed to — name, tag, notes or address, with a
  // leading `#` meaning tags alone. Session-only, like the expansion state: a
  // filter is a way of looking at the list, not a property of it.
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<LibraryView>('folders');
  const [placeSort, setPlaceSort] = useState<LibraryPlaceSort>('name');
  // Where a Nearby list measures from: the map centre when the list was opened or the sort
  // chosen, not live — showing a row moves the map, and a list that re-sorted under the
  // pointer would lose the row just tapped.
  const [nearFrom, setNearFrom] = useState<LatLng | null>(null);
  const [trackSort, setTrackSort] = useState<LibraryTrackSort>('newest');
  const trackView = view === 'courses' || view === 'activities';
  const nearbyList =
    (view === 'places' && placeSort === 'nearby') || (trackView && trackSort === 'nearby');
  useEffect(() => {
    if (nearbyList) setNearFrom(getMapCenter());
  }, [nearbyList, view, getMapCenter]);
  const placeDistanceFrom = view === 'places' && placeSort === 'nearby' ? nearFrom : null;
  const trackNear = useMemo(
    () =>
      trackView && trackSort === 'nearby' && nearFrom
        ? { from: nearFrom, digests: data.trackDigests }
        : null,
    [trackView, trackSort, nearFrom, data.trackDigests],
  );
  const [reordering, setReordering] = useState(false);
  const [placeLimit, setPlaceLimit] = useState(40);
  const [trackLimit, setTrackLimit] = useState(30);
  const [sport, setSport] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  // Quick access: removing shortcuts is its own mode, and past six the rest fold away.
  const [quickEditing, setQuickEditing] = useState(false);
  const [quickExpanded, setQuickExpanded] = useState(false);
  const { drag, dropClass, dragProps, dropOnPlace, dropOnFolder } = useSidebarDnd(data);
  // On Places a search finds folders and places wherever the user is (the tree or All
  // places); tracks are found on their own tabs.
  const placesTab = view === 'folders' || view === 'places';
  const filtered = useMemo(
    () =>
      filterCollectionRecords(
        {
          collections: data.collections,
          places: data.places,
          tracks: placesTab && filter.trim() ? [] : data.tracks,
        },
        filter,
      ),
    [data.collections, data.places, data.tracks, filter, placesTab],
  );
  const viewSource = useMemo(
    () => libraryTracks(data.tracks, view === 'activities' ? 'activities' : 'courses', null, null),
    [data.tracks, view],
  );
  // Only what the map shows. Session-only, like every other way of looking at the list.
  const [inViewOnly, setInViewOnly] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const inViewBbox = useMapInView(map, panelRef, inViewOnly && (trackView || view === 'places'));
  const listedTracks = useMemo(
    () =>
      libraryTracks(
        filtered.tracks,
        view === 'activities' ? 'activities' : 'courses',
        sport,
        year,
        trackSort,
        trackNear,
      ),
    [filtered.tracks, view, sport, year, trackSort, trackNear],
  );
  const { tracks: viewTracks, pending: unmeasured } = useMemo(
    () =>
      inViewBbox
        ? libraryTracksInView(listedTracks, data.trackDigests, inViewBbox)
        : { tracks: listedTracks, pending: 0 },
    [listedTracks, data.trackDigests, inViewBbox],
  );
  // Thumbnails and the Nearby sort need each track's digest; compute the missing ones while a
  // track tab is open, the rows on screen first. Keyed by the joined ids, so a list that only
  // re-rendered does not restart the fill.
  const { fillTrackDigests } = data;
  const fillIds = useMemo(
    // The list before In view narrows it: that filter is answered *by* the digests.
    () => (trackView ? libraryDigestOrder(listedTracks, viewSource, trackSort).join('\n') : ''),
    [trackView, listedTracks, viewSource, trackSort],
  );
  useEffect(
    () => (fillIds ? fillTrackDigests(fillIds.split('\n')) : undefined),
    [fillIds, fillTrackDigests],
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    setPlaceLimit(40);
    setTrackLimit(30);
  }, [view, filter, sport, year, placeSort, trackSort, inViewBbox]);
  const sortedPlaces = useMemo(
    () =>
      libraryPlaces(
        inViewBbox ? libraryPlacesInView(filtered.places, inViewBbox) : filtered.places,
        data.collections,
        placeSort,
        nearFrom,
      ),
    [filtered.places, data.collections, placeSort, nearFrom, inViewBbox],
  );
  // A narrowed list is marked on the map, and so is the row under the pointer. The whole
  // library is not: every saved line lit up at once would point at nothing.
  const matches = useMemo<LibraryMatches | null>(() => {
    if (trackView)
      return filtered.active || sport || year || inViewBbox
        ? { tracks: viewTracks, places: [] }
        : null;
    if (filtered.active) return { tracks: [], places: filtered.places };
    return view === 'places' && inViewBbox ? { tracks: [], places: sortedPlaces } : null;
  }, [
    trackView,
    view,
    filtered.active,
    filtered.places,
    sport,
    year,
    inViewBbox,
    viewTracks,
    sortedPlaces,
  ]);
  const [hovered, setHovered] = useState<LibraryMatches | null>(null);
  useEffect(() => setHovered(null), [view, filter]);
  useLibraryMatchesLayer(
    map,
    matches,
    hovered,
    data.trackDigests,
    (kind, id) => {
      if (kind === 'track') {
        onSelectTrack(id);
        return;
      }
      const place = data.places.find((item) => item.id === id);
      if (place) onShowPlace(place);
    },
    suppressMapClicks,
  );
  // Selecting on the map brings the track's row into the list's view.
  const selectedRowRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selectedTrackId) selectedRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedTrackId]);
  const sports = useMemo(() => librarySports(viewSource), [viewSource]);
  const onMap = useMemo(
    () => libraryOnMapCount(viewTracks, data.tracks, data.collections),
    [viewTracks, data.tracks, data.collections],
  );
  const years = useMemo(() => activityYears(viewSource), [viewSource]);
  const labelOf = useMemo(
    () => tagLabeller([...data.places, ...data.tracks]),
    [data.places, data.tracks],
  );
  // A `#tag` filter naming a whole tag the user has is the place to switch that
  // tag's labels: the rows on screen are exactly the pins it would name. A
  // partial `#sta` names no tag yet, so it offers nothing.
  const filterTag = useMemo(() => {
    const query = parseCollectionQuery(filter);
    if (!query.tagOnly || !query.text) return null;
    // By its name as shown, which is what a clicked chip writes, or as stored.
    return (
      tagOptions([...data.places, ...data.tracks]).find(({ tag, label }) =>
        [tag, label].some((name) => name.toLocaleLowerCase() === query.text),
      ) ?? null
    );
  }, [filter, data.places, data.tracks]);
  // The shared tree derivation: one orphan policy for both apps (a folder whose
  // parent is gone shows at the root instead of vanishing with its subtree).
  const tree = useCollectionTree({
    collections: filtered.collections,
    places: filtered.places,
    tracks: filtered.tracks,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const garminLocationInputRef = useRef<HTMLInputElement>(null);
  const revealRowRef = useRef<HTMLLIElement>(null);
  // The just-revealed row, marked for a couple of seconds after the scroll.
  const [highlighted, setHighlighted] = useState<string | null>(null);

  /**
   * Bring a requested place into view. Opening the sidebar on a place is not
   * the same as showing it: folders start collapsed, so a place filed two deep
   * used to be nowhere on the screen that had just appeared.
   *
   * Two passes on purpose — expanding the ancestors is a state change, so the
   * row does not exist to scroll to until the render after it. The second pass
   * (once `revealRowRef` is attached) does the scrolling and reports back.
   */
  useEffect(() => {
    if (!revealItem) return;
    const item =
      revealItem.kind === 'place'
        ? data.places.find((p) => p.id === revealItem.id)
        : revealItem.kind === 'track'
          ? data.tracks.find((t) => t.id === revealItem.id)
          : data.collections.find((c) => c.id === revealItem.id);
    if (!item) {
      onRevealed?.();
      return;
    }
    // A filter left over from a moment ago can hide the very row we were asked
    // to show, so revealing clears it — the request is more specific than it is.
    setFilter('');
    setView('folders');
    setPlaceLimit(data.places.length);
    setTrackLimit(data.tracks.length);
    const parentId = 'parentId' in item ? item.parentId : item.collectionId;
    const ancestors = ancestorFolderIds(tree, parentId);
    setExpandedFolders((current) => {
      if (ancestors.every((id) => current.has(id))) return current;
      const next = new Set(current);
      for (const id of ancestors) next.add(id);
      return next;
    });
    const row = revealRowRef.current;
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // Scrolling a row into a list of near-identical rows does not say *which*
    // one was meant; the highlight does, and then gets out of the way.
    setHighlighted(`${revealItem.kind}:${revealItem.id}`);
    onRevealed?.();
  }, [revealItem, data.places, data.tracks, data.collections, tree, expandedFolders, onRevealed]);

  useEffect(() => {
    if (!highlighted) return;
    const t = setTimeout(() => setHighlighted(null), 2500);
    return () => clearTimeout(t);
  }, [highlighted]);

  const toggleExpanded = (key: string) => setExpanded((cur) => (cur === key ? null : key));
  const toggleFolder = (id: string) => {
    if (filtered.active) {
      setFilter('');
      setView('folders');
      setExpandedFolders((current) => new Set([...current, ...ancestorFolderIds(tree, id)]));
      return;
    }
    setExpandedFolders((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /**
   * Start naming a new folder. Creating inside a collapsed folder has to expand
   * it first, or the name field renders into a hidden subtree and the button
   * looks dead.
   */
  const startCreating = (parentId: string | null) => {
    if (parentId !== null) {
      setExpandedFolders((current) => {
        if (current.has(parentId)) return current;
        return new Set(current).add(parentId);
      });
    }
    setCreating({ parentId });
  };

  const closeConfirm = useCallback(() => setConfirm(null), []);

  /** Move a nested collection to its parent's parent (root from depth one). */
  const moveCollectionUp = (folder: (typeof data.collections)[number]) => {
    if (folder.parentId === null) return;
    void data.moveCollection(folder.id, promoteParentId(data.collections, folder));
  };

  // "Show all" appears once anything is hidden; otherwise the button hides all.
  // Tracks count: they are in this list, and setAllVisible now flips them too.
  const anyHidden =
    data.places.some((p) => !p.visible) ||
    data.tracks.some((t) => !t.visible) ||
    data.collections.some((c) => !c.visible);
  const hasItems = data.places.length + data.tracks.length + data.collections.length > 0;

  // Where an import lands, shared by the file import and the iNatur tool.
  const importOptions = (): ImportOptions =>
    importTarget === 'new'
      ? { newCollection: { name: importFolderName.trim() } }
      : { collectionId: importTarget === 'root' ? null : importTarget };

  const onImportFiles = async (files: FileList | null, options = importOptions()) => {
    if (!files || files.length === 0) return;
    try {
      const result = await data.importFiles([...files], options);
      setImportErrors(
        result.cancelled ? [cancelledImportMessage(result), ...result.errors] : result.errors,
      );
      setRestored(result.restored);
      onImported(result);
    } finally {
      setImportOpen(false);
      setImportFolderName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (garminLocationInputRef.current) garminLocationInputRef.current.value = '';
    }
  };

  // Resolve an iNatur offer and persist the polygon topology as a real filled
  // overlay. The record still carries GPX underneath for export and sync.
  const onResolveInatur = async () => {
    const raw = inaturInput.trim();
    if (!raw) return;
    setInaturBusy(true);
    setInaturError(null);
    try {
      const track = await onSavePermit(raw, importOptions());
      if (!track) return;
      onShowTrack(track);
      setInaturInput('');
      setInaturOpen(false);
    } catch (err) {
      setInaturError(err instanceof Error ? err.message : String(err));
    } finally {
      setInaturBusy(false);
    }
  };

  /** Right-click a row for its ⋯ menu, as a long-press opens it on Android. */
  const openRowMenu = (event: React.MouseEvent<HTMLElement>) => {
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>(
      '.collection-menu > button',
    );
    if (!trigger) return;
    event.preventDefault();
    trigger.click();
  };

  /** Carry out a place row's verb; the list and its order are `libraryPlaceActions`. */
  const placeVerb = (place: PlaceRecord, verb: LibraryPlaceVerb) => {
    switch (verb) {
      case 'navigate':
        return onGoToPlace(place);
      case 'move':
        return setMoving({ kind: 'place', record: place });
      case 'share':
        return void onSharePlace(place).then((how) => {
          if (how === 'copied')
            setShareNotice(
              tr('Link to “{libraryPlaceName}” copied', {
                libraryPlaceName: libraryPlaceName(place),
              }),
            );
        });
      case 'quick-access':
        return void data.updatePlace(place.id, { tags: quickAccessTags(place) });
      case 'edit':
        return toggleExpanded(`place:${place.id}`);
      case 'delete':
        return setConfirm({
          title: tr('Delete “{name}”?', { name: place.name }),
          confirmLabel: tr('Delete place'),
          onConfirm: () => void data.deletePlace(place.id),
        });
    }
  };

  /** Carry out a track row's verb; the list and its order are `libraryTrackActions`. */
  const trackVerb = (track: TrackRecord, verb: LibraryTrackVerb) => {
    switch (verb) {
      case 'follow':
        return onFollowTrack(track);
      case 'navigate-start':
        return onGoToTrackStart(track);
      case 'plan':
        return onPlanTrack(track);
      case 'garmin':
        return setSendingTrack(track);
      case 'move':
        return setMoving({ kind: 'track', record: track });
      case 'export-gpx':
        return void data.exportTrack(track.id, 'gpx');
      case 'export-kml':
        return void data.exportTrack(track.id, 'kml');
      case 'edit':
        return toggleExpanded(`track:${track.id}`);
      case 'delete':
        return setConfirm({
          title: tr('Delete “{name}”?', { name: track.name }),
          confirmLabel: tr('Delete track'),
          onConfirm: () => void data.deleteTrack(track.id),
        });
    }
  };

  /** The keyboard's way to do what dragging a row past its neighbour does. */
  const reorderProps = (kind: 'place' | 'folder', id: string, name: string) => {
    const siblings =
      kind === 'folder'
        ? (tree.byParent.get(tree.byId.get(id)?.folder.parentId ?? null) ?? []).map(
            ({ folder }) => folder.id,
          )
        : (
            tree.byId.get(data.places.find((place) => place.id === id)?.collectionId ?? '')
              ?.places ?? tree.places
          ).map((place) => place.id);
    const index = siblings.indexOf(id);
    return {
      className: 'reorder-grip',
      name,
      index,
      count: siblings.length,
      onMove: (step: -1 | 1) => {
        const target = siblings[index + step];
        if (target)
          void data.arrangeCollectionItem(
            { kind, id },
            { kind, id: target },
            step < 0 ? 'before' : 'after',
          );
      },
    };
  };

  /**
   * A place row: its pin, name and where it is filed, and the eye. Clicking the name shows it
   * on the map with its card, where Directions is an explicit choice; the occasional actions
   * wait in a ⋯ that recedes until the row is hovered.
   */
  const placeRow = (place: PlaceRecord) => {
    const key = `place:${place.id}`;
    const name = libraryPlaceName(place);
    const mapState = libraryVisibility(place, data.collections);
    const line = libraryPlaceLine(place, data.collections, placeDistanceFrom);
    return (
      <li
        key={key}
        // Only the row being revealed takes the ref; the effect scrolls to
        // whatever it finds attached.
        ref={revealItem?.kind === 'place' && place.id === revealItem.id ? revealRowRef : undefined}
        className={`item-row${key === highlighted ? ' revealed' : ''}`}
        onMouseEnter={() => setHovered({ tracks: [], places: [place] })}
        onMouseLeave={() => setHovered(null)}
      >
        <div
          className={`item-line${dropClass(key)}${drag?.id === place.id ? ' dragging' : ''}`}
          onContextMenu={openRowMenu}
          {...dragProps(
            key,
            'place',
            place.id,
            (d) => d.kind === 'place' && d.id !== place.id,
            (zone) => dropOnPlace(place, zone),
          )}
        >
          {reordering && <ReorderHandle {...reorderProps('place', place.id, place.name)} />}
          <span className="item-icon place-icon" style={{ color: place.color }} title={place.name}>
            <PlaceIcon icon={place.icon} size={18} />
          </span>
          <button
            type="button"
            className="item-name"
            aria-label={name}
            aria-description={`${line}. ${mapState}`}
            title={`${name}\n${line}`}
            onClick={() => onShowPlace(place)}
          >
            <span className="item-title">{name}</span>
            <span className="item-context">{line}</span>
          </button>
          <span className="row-actions">
            <CollectionMenu title={place.name}>
              {libraryPlaceActions(place).map((action) => (
                <button
                  key={action.verb}
                  type="button"
                  className={action.danger ? 'danger' : undefined}
                  aria-label={
                    action.verb === 'edit' ? tr('Edit {name}', { name: place.name }) : undefined
                  }
                  onClick={() => placeVerb(place, action.verb)}
                >
                  {action.label}
                </button>
              ))}
            </CollectionMenu>
          </span>
          <button
            type="button"
            className="icon-button visibility-toggle"
            // The tooltip says what the eye alone cannot: whether a folder hides it.
            title={mapState}
            aria-label={
              place.visible
                ? tr('Hide {name} from map', { name: place.name })
                : tr('Show {name} on map', { name: place.name })
            }
            aria-pressed={place.visible}
            onClick={() => void data.updatePlace(place.id, { visible: !place.visible })}
          >
            <EyeIcon off={mapState !== tr('On map')} size={18} />
          </button>
        </div>
        <TagChips
          tags={place.tags.filter((tag) => tag !== 'quick-access')}
          labelOf={labelOf}
          onPick={setFilter}
        />
        {expanded === key && (
          <ItemEditor
            item={{ kind: 'place', record: place }}
            places={data.places}
            tracks={data.tracks}
            collections={data.collections}
            onPatch={(patch) => void data.updatePlace(place.id, patch)}
            onDelete={() =>
              setConfirm({
                title: tr('Delete “{name}”?', { name: place.name }),
                confirmLabel: tr('Delete place'),
                onConfirm: () => void data.deletePlace(place.id),
              })
            }
          />
        )}
      </li>
    );
  };

  /**
   * A track row: sport, name, the one line that tells runs apart, and the eye. Clicking the
   * name frames it and opens its profile; editing, planning and export are in its ⋯.
   */
  const trackRow = (track: TrackRecord) => {
    const key = `track:${track.id}`;
    const mapState = libraryVisibility(track, data.collections);
    const line = libraryTrackLine(track, Date.now(), libraryTrackAwayM(track, trackNear));
    return (
      <li
        key={key}
        ref={
          revealItem?.kind === 'track' && track.id === revealItem.id
            ? revealRowRef
            : selectedTrackId === track.id
              ? selectedRowRef
              : undefined
        }
        className={`item-row${selectedTrackId === track.id ? ' selected' : ''}${key === highlighted ? ' revealed' : ''}`}
        onMouseEnter={() => setHovered({ tracks: [track], places: [] })}
        onMouseLeave={() => setHovered(null)}
      >
        <div className="item-line" onContextMenu={openRowMenu}>
          {/* Lines up with the folder chevrons in the tree; a flat list has none. */}
          {view === 'folders' && <span className="row-indent" aria-hidden="true" />}
          <TrackThumb digest={data.trackDigests.get(track.id)} />
          <button
            type="button"
            className="item-name"
            aria-label={track.name}
            aria-description={`${line}. ${mapState}`}
            title={`${track.name}\n${line}`}
            onClick={() => onShowTrack(track)}
          >
            <span className="item-title">{track.name}</span>
            <span className="item-context">{line}</span>
          </button>
          {canFollowTrack(track) && (
            <button
              type="button"
              className="icon-button library-follow-track"
              aria-label={`${FOLLOW_TRACK_LABEL} · ${track.name}`}
              title={FOLLOW_TRACK_LABEL}
              onClick={() => trackVerb(track, 'follow')}
            >
              <PlayIcon size={18} />
            </button>
          )}
          <span className="row-actions">
            <CollectionMenu title={track.name}>
              {libraryTrackActions(track, { garmin: garmin.connected === true }).map((action) => (
                <button
                  key={action.verb}
                  type="button"
                  className={action.danger ? 'danger' : undefined}
                  aria-label={
                    action.verb === 'edit' ? tr('Edit {name}', { name: track.name }) : undefined
                  }
                  onClick={() => trackVerb(track, action.verb)}
                >
                  {action.label}
                </button>
              ))}
            </CollectionMenu>
          </span>
          <button
            type="button"
            className="icon-button visibility-toggle"
            title={mapState}
            aria-label={
              track.visible
                ? tr('Hide {name} from map', { name: track.name })
                : tr('Show {name} on map', { name: track.name })
            }
            aria-pressed={track.visible}
            onClick={() => void data.updateTrack(track.id, { visible: !track.visible })}
          >
            <EyeIcon off={mapState !== tr('On map')} size={18} />
          </button>
        </div>
        <TagChips tags={libraryTrackTags(track)} labelOf={labelOf} onPick={setFilter} />
        {expanded === key && (
          <ItemEditor
            item={{ kind: 'track', record: track }}
            places={data.places}
            tracks={data.tracks}
            collections={data.collections}
            onPatch={(patch) => void data.updateTrack(track.id, patch)}
            onDelete={() =>
              setConfirm({
                title: tr('Delete “{name}”?', { name: track.name }),
                confirmLabel: tr('Delete track'),
                onConfirm: () => void data.deleteTrack(track.id),
              })
            }
          />
        )}
      </li>
    );
  };

  /** One collection level: its child folders, then its places and tracks. */
  const branch = (parentId: string | null, depth: number): React.ReactNode => {
    const node = parentId === null ? null : tree.byId.get(parentId);
    const folders = tree.byParent.get(parentId) ?? [];
    const places = parentId === null ? tree.places : (node?.places ?? []);
    const tracks = parentId === null ? tree.tracks : (node?.tracks ?? []);
    const creatingHere = creating?.parentId === parentId;
    if (
      parentId === null &&
      folders.length + places.length + tracks.length === 0 &&
      !creatingHere
    ) {
      // A filter that matched nothing is not an empty collection: saying "drop
      // a pin" to someone whose pins are all still there reads as data loss.
      return filtered.active ? (
        <p className="sidebar-empty">
          {tr('Nothing here matches ')}
          <strong>{filter.trim()}</strong>.
        </p>
      ) : (
        <p className="sidebar-empty">
          {tr(
            'Nothing saved yet. Drop a pin and save it, import a GPX/KML/KMZ file, or restore an Atlas backup.',
          )}
        </p>
      );
    }
    return (
      <ul className={`item-list${depth > 0 ? ' nested' : ''}`}>
        {creatingHere && (
          <li className="folder-row">
            <div className="item-line">
              <span className="row-indent" aria-hidden="true" />
              <span className="item-icon folder-icon">
                <FolderIcon size={16} />
              </span>
              <FolderNameInput
                initial=""
                placeholder={tr('New folder name')}
                onCommit={(name) => {
                  void data.createCollection(name, parentId);
                  setCreating(null);
                }}
                onCancel={() => setCreating(null)}
              />
            </div>
          </li>
        )}
        {folders.map(({ folder }) => {
          // While a filter is up every folder left standing is part of the
          // answer, so it opens: the whole point is to see the matches, not to
          // be told which folders they are in.
          const open = expandedFolders.has(folder.id) || filtered.active;
          const node = tree.byId.get(folder.id) ?? EMPTY_FOLDER;
          const contents = folderContentsLine(node);
          return (
            <li
              key={folder.id}
              ref={
                revealItem?.kind === 'folder' && folder.id === revealItem.id
                  ? revealRowRef
                  : undefined
              }
              className={`folder-row${`folder:${folder.id}` === highlighted ? ' revealed' : ''}`}
            >
              <div
                className={`item-line${dropClass(`folder:${folder.id}`)}${drag?.id === folder.id ? ' dragging' : ''}`}
                {...dragProps(
                  `folder:${folder.id}`,
                  'folder',
                  folder.id,
                  (d) => d.id !== folder.id,
                  (zone) => void dropOnFolder(folder, zone),
                  drag?.kind === 'place' ? 'inside' : 'all',
                )}
              >
                {reordering && (
                  <ReorderHandle {...reorderProps('folder', folder.id, folder.name)} />
                )}
                <button
                  type="button"
                  className="icon-button folder-toggle"
                  aria-label={`${open ? tr('Collapse') : tr('Expand')} ${folder.name}`}
                  aria-expanded={open}
                  onClick={() => toggleFolder(folder.id)}
                >
                  <ChevronIcon size={14} className={`folder-chevron${open ? ' open' : ''}`} />
                </button>
                <span className="item-icon folder-icon">
                  <FolderGlyph icon={folder.icon} open={open} size={16} />
                </span>
                {renaming === folder.id ? (
                  <FolderNameInput
                    initial={folder.name}
                    placeholder={tr('Folder name')}
                    onCommit={(name) => {
                      void data.renameCollection(folder.id, name);
                      setRenaming(null);
                    }}
                    onCancel={() => setRenaming(null)}
                  />
                ) : (
                  // The name is the obvious thing to click to open a folder;
                  // making the 16 px chevron the only target was the complaint.
                  // Its count sits right after it, on the same line: a count on a
                  // row of its own read as a separate entry under the folder.
                  <button
                    type="button"
                    className="folder-name"
                    aria-label={folder.name}
                    aria-description={contents}
                    aria-expanded={open}
                    title={contents}
                    onClick={() => toggleFolder(folder.id)}
                  >
                    <span className="folder-name-text">{folder.name}</span>
                    <span className="folder-count" aria-hidden="true">
                      {node.children.length + node.places.length + node.tracks.length}
                    </span>
                  </button>
                )}
                <span className="row-actions">
                  <CollectionMenu title={folder.name}>
                    {folder.parentId !== null && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={tr('Move {name} up one level', { name: folder.name })}
                        title={tr('Move up one level')}
                        onClick={() => moveCollectionUp(folder)}
                      >
                        {tr('Move up one level')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={tr('New folder inside {name}', { name: folder.name })}
                      title={tr('New subfolder')}
                      onClick={() => startCreating(folder.id)}
                    >
                      {tr('New subfolder')}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={tr('Rename {name}', { name: folder.name })}
                      onClick={() => setRenaming(folder.id)}
                    >
                      {tr('Rename')}
                    </button>
                    <button
                      type="button"
                      aria-label={tr('Change the icon of {name}', { name: folder.name })}
                      onClick={() => setIconFolderId(folder.id)}
                    >
                      {tr('Change icon')}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={tr('Delete {name}', { name: folder.name })}
                      title={tr('Delete folder (contents move up a level)')}
                      onClick={() =>
                        setConfirm({
                          title: tr('Delete folder “{name}”?', { name: folder.name }),
                          body: tr('Places, tracks and subfolders inside it move up one level.'),
                          confirmLabel: tr('Delete folder'),
                          onConfirm: () => void data.deleteCollection(folder.id),
                        })
                      }
                    >
                      {tr('Delete folder…')}
                    </button>
                    <button
                      type="button"
                      aria-label={tr('Names of {name} on the map', { name: folder.name })}
                      aria-pressed={folderHasPinLabels(pinLabels.prefs, folder.id)}
                      onClick={() => void pinLabels.toggleFolder(folder.id)}
                    >
                      <PinLabelIcon size={18} />
                      {tr('Show labels')}
                    </button>
                  </CollectionMenu>
                </span>
                {/* Showing or hiding a folder is a map setting; what is filed in it stays. */}
                <button
                  type="button"
                  className="icon-button visibility-toggle"
                  title={libraryVisibility(
                    { visible: folder.visible, collectionId: folder.parentId },
                    data.collections,
                  )}
                  aria-label={
                    folder.visible
                      ? tr('Hide collection {name} from map', { name: folder.name })
                      : tr('Show collection {name} on map', { name: folder.name })
                  }
                  aria-pressed={folder.visible}
                  onClick={() => void data.setCollectionVisible(folder.id, !folder.visible)}
                >
                  <EyeIcon off={!folder.visible} size={18} />
                </button>
              </div>
              {open && branch(folder.id, depth + 1)}
            </li>
          );
        })}
        {parentId === null && !filtered.active && (
          <>
            <li className="all-places-row">
              <button
                type="button"
                aria-label={tr('All places')}
                aria-description={trn(data.places.length, '{n} place', '{n} places')}
                onClick={() => setView('places')}
              >
                <MapPinIcon size={18} />
                <span>
                  {tr('All places')}
                  <small aria-hidden="true">{data.places.length}</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            </li>
            {places.length + tracks.length > 0 && (
              <li>
                <h4 className="sidebar-section-label">
                  {tr('Not in a folder')}
                  <span className="sidebar-section-count">{places.length + tracks.length}</span>
                </h4>
              </li>
            )}
          </>
        )}
        {places.slice(0, placeLimit).map(placeRow)}
        {places.length > placeLimit && (
          <li>
            <button type="button" onClick={() => setPlaceLimit((limit) => limit + 40)}>
              {tr('Show more places ({count} remaining)', { count: places.length - placeLimit })}
            </button>
          </li>
        )}
        {tracks.slice(0, trackLimit).map(trackRow)}
        {tracks.length > trackLimit && (
          <li>
            <button type="button" onClick={() => setTrackLimit((limit) => limit + 30)}>
              {tr('Show more tracks ({count} remaining)', { count: tracks.length - trackLimit })}
            </button>
          </li>
        )}
      </ul>
    );
  };

  /**
   * Quick access: a few personal shortcuts as tiles. A tile does what every row does — shows
   * the place with its card, whose Directions is the way there — so each tile is one target.
   * Pinning is a tag on the place, so a shortcut stays filed in its folder and is never a
   * second copy.
   */
  const renderQuickAccess = () => {
    const { shown, more } = quickAccessTiles(data.places, quickExpanded);
    const editing = quickEditing && shown.length > 0;
    return (
      <section className="quick-access" aria-label={tr('Quick access')}>
        <div className="sidebar-section-head">
          <h4>{tr('Quick access')}</h4>
          {shown.length > 0 && (
            <button type="button" className="text-link" onClick={() => setQuickEditing((v) => !v)}>
              {editing ? tr('Done') : tr('Edit')}
            </button>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="settings-note">
            {tr('Pin a saved place here from its ⋯ menu for one-click access.')}
          </p>
        ) : (
          <ul className="quick-tiles">
            {shown.map((place) => {
              const name = libraryPlaceName(place);
              return (
                <li key={`quick:${place.id}`} className="quick-tile">
                  <button
                    type="button"
                    className="quick-tile-main"
                    disabled={editing}
                    aria-label={name}
                    title={tr('Show {name} on the map', { name })}
                    onClick={() => onShowPlace(place)}
                  >
                    <span className="quick-tile-icon" style={{ background: place.color }}>
                      <PlaceIcon icon={place.icon} size={16} />
                    </span>
                    <span className="quick-tile-name">{name}</span>
                  </button>
                  {editing ? (
                    <button
                      type="button"
                      className="quick-tile-corner remove"
                      aria-label={tr('Remove {name} from Quick access', { name })}
                      onClick={() =>
                        void data.updatePlace(place.id, { tags: quickAccessTags(place) })
                      }
                    >
                      ✕
                    </button>
                  ) : null}
                </li>
              );
            })}
            {more > 0 && (
              <li className="quick-tile">
                <button
                  type="button"
                  className="quick-tile-main"
                  onClick={() => setQuickExpanded(true)}
                >
                  <span className="quick-tile-icon more">⋯</span>
                  <span className="quick-tile-name">{tr('{more} more', { more })}</span>
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
    );
  };

  /** The Folders heading, with its new-folder button where the mockup puts it. */
  const renderFoldersHead = () => (
    <div className="sidebar-section-head">
      <h4>
        {tr('Folders')}
        {data.collections.length > 0 && (
          <span className="sidebar-section-count">{data.collections.length}</span>
        )}
      </h4>
      {expandedFolders.size > 0 && (
        <button
          type="button"
          className="text-link sidebar-section-action"
          onClick={() => setExpandedFolders(new Set())}
        >
          {tr('Collapse all')}
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        aria-label={tr('New folder')}
        title={tr('New folder')}
        disabled={data.status !== 'ready'}
        onClick={() => startCreating(null)}
      >
        <FolderPlusIcon size={18} />
      </button>
    </div>
  );

  const inViewToggle = (
    <button
      type="button"
      className={`library-in-view${inViewOnly ? ' on' : ''}`}
      aria-pressed={inViewOnly}
      title={tr('List only what the map shows')}
      onClick={() => setInViewOnly((on) => !on)}
    >
      {tr('In view')}
    </button>
  );

  return (
    <aside className="sidebar" aria-label={tr('Collections')} ref={panelRef}>
      <div className="sidebar-header">
        <strong>{tr('Collections')}</strong>
        <div className="sidebar-actions">
          <CollectionMenu title={tr('Collections')}>
            <button
              type="button"
              onClick={() => setImportOpen((open) => !open)}
              disabled={importing || data.status !== 'ready'}
              title={tr(
                'Import GPX/KML/KMZ into a folder, or restore an Atlas backup (.json/.zip)',
              )}
              aria-expanded={importOpen}
            >
              {tr('Import')}
            </button>
            <button
              type="button"
              onClick={() => {
                setInaturOpen((open) => !open);
                setInaturError(null);
              }}
              disabled={data.status !== 'ready'}
              title={tr(
                'Turn an iNatur hunting/fishing permit into a saved area (paste its offer link)',
              )}
              aria-expanded={inaturOpen}
            >
              {tr('iNatur permit')}
            </button>
            <button
              type="button"
              onClick={() => void data.exportAll()}
              disabled={importing || data.status !== 'ready'}
            >
              {tr('Export all')}
            </button>
            {/* Routes & courses and Activities have their own, for what they list. */}
            {view !== 'courses' && view !== 'activities' && (
              <button
                type="button"
                onClick={() => void data.setAllVisible(anyHidden)}
                disabled={data.status !== 'ready' || !hasItems}
                title={
                  anyHidden ? tr('Show everything on the map') : tr('Hide everything from the map')
                }
              >
                {anyHidden ? tr('Show all') : tr('Hide all')}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setView('folders');
                setReordering((value) => !value);
              }}
            >
              {reordering ? tr('Done reordering') : tr('Reorder')}
            </button>
          </CollectionMenu>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label={tr('Close panel')}
          >
            ✕
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".gpx,.kml,.kmz,.json,.zip"
          multiple
          hidden
          onChange={(e) => void onImportFiles(e.target.files)}
        />
        <div className="library-tabs" role="tablist" aria-label={tr('Collections view')}>
          {(['folders', 'courses', 'activities'] as const).map((item) => {
            const on = view === item || (item === 'folders' && placesTab);
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={on}
                className={`library-tab${on ? ' active' : ''}`}
                onClick={() => {
                  setView(item);
                  setSport(null);
                  setYear(null);
                  setQuickEditing(false);
                }}
              >
                {
                  { folders: tr('Places'), courses: tr('Routes'), activities: tr('Activities') }[
                    item
                  ]
                }
              </button>
            );
          })}
        </div>
        {(placesTab || viewSource.length > 0) && (
          <div className="sidebar-filter">
            <SearchIcon size={16} className="sidebar-filter-icon" />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setFilter('');
                }
              }}
              placeholder={
                placesTab
                  ? tr('Search saved places')
                  : view === 'activities'
                    ? tr('Search activities')
                    : tr('Search routes')
              }
              aria-label={tr('Filter collections')}
            />
            {filterTag !== null && (
              <PinLabelToggle
                on={tagHasPinLabels(pinLabels.prefs, filterTag.tag)}
                what={`#${filterTag.label}`}
                onToggle={() => void pinLabels.toggleTag(filterTag.tag)}
              />
            )}
            {filtered.active && (
              <button
                type="button"
                className="icon-button"
                aria-label={tr('Clear filter')}
                onClick={() => setFilter('')}
              >
                ✕
              </button>
            )}
          </div>
        )}
        {view === 'places' && !filtered.active && (
          <div className="places-navigation">
            <button
              type="button"
              className="icon-button"
              aria-label={tr('Back to Places')}
              onClick={() => setView('folders')}
            >
              ‹
            </button>
            <strong>{tr('All places')}</strong>
            {inViewToggle}
            <select
              aria-label={tr('Sort places')}
              value={placeSort}
              onChange={(event) => setPlaceSort(event.target.value as LibraryPlaceSort)}
            >
              <option value="name">{tr('Name')}</option>
              <option value="recent">{tr('Recently added')}</option>
              <option value="folder">{tr('Folder')}</option>
              <option value="nearby">{tr('Nearest the map centre')}</option>
            </select>
          </div>
        )}
        {reordering && (
          <div className="places-navigation">
            <span>{tr('Drag a row to reorder or move it into a folder.')}</span>
            <button type="button" onClick={() => setReordering(false)}>
              {tr('Done')}
            </button>
          </div>
        )}
        {(view === 'courses' || view === 'activities') && viewSource.length > 0 && (
          <>
            <div className="library-filters">
              {inViewToggle}
              {sports.length > 0 && (
                <select
                  aria-label={tr('Library sport')}
                  value={sport ?? ''}
                  onChange={(event) => setSport(event.target.value || null)}
                >
                  <option value="">{tr('Sport')}</option>
                  {sports.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              )}
              {view === 'activities' && years.length > 0 && (
                <select
                  aria-label={tr('Activity year')}
                  value={year ?? ''}
                  onChange={(event) =>
                    setYear(event.target.value ? Number(event.target.value) : null)
                  }
                >
                  <option value="">{tr('Year')}</option>
                  {years.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label={tr('Sort tracks')}
                value={trackSort}
                onChange={(event) => setTrackSort(event.target.value as LibraryTrackSort)}
              >
                <option value="newest">{tr('Newest first')}</option>
                <option value="oldest">{tr('Oldest first')}</option>
                <option value="name">{tr('Name')}</option>
                <option value="distance">{tr('Longest first')}</option>
                <option value="nearby">{tr('Nearest first')}</option>
              </select>
            </div>
            {/* How much of the list is drawn, in one line; showing or hiding all of it is
                under Manage — the tab is for finding a track, not running a map layer. */}
            <div className="library-on-map">
              <LayersIcon size={18} />
              <span>{tr('On map · {onMap} of {count}', { onMap, count: viewTracks.length })}</span>
              {viewTracks.length > 0 && (
                <CollectionMenu
                  label={tr('Manage')}
                  title={
                    view === 'activities' ? tr('activities on the map') : tr('routes on the map')
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      void data.setTracksVisible(
                        viewTracks.map((track) => track.id),
                        true,
                      )
                    }
                  >
                    {tr('Show all {count} on map', { count: viewTracks.length })}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void data.setTracksVisible(
                        viewTracks.map((track) => track.id),
                        false,
                      )
                    }
                  >
                    {tr('Hide all {count} from map', { count: viewTracks.length })}
                  </button>
                  <button
                    type="button"
                    onClick={() => void data.showOnlyTracks(viewTracks.map((track) => track.id))}
                  >
                    {tr('Show only these {count}, hide other tracks', { count: viewTracks.length })}
                  </button>
                </CollectionMenu>
              )}
            </div>
          </>
        )}
      </div>
      {importOpen && (
        <div className="sidebar-import">
          <label>
            {tr('Import into')}
            <select value={importTarget} onChange={(event) => setImportTarget(event.target.value)}>
              <option value="root">{tr('No folder')}</option>
              {data.collections.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
              <option value="new">{tr('Create new folder…')}</option>
            </select>
          </label>
          {importTarget === 'new' && (
            <input
              value={importFolderName}
              onChange={(event) => setImportFolderName(event.target.value)}
              placeholder={tr('New folder name')}
              aria-label={tr('New import folder name')}
            />
          )}
          <button
            type="button"
            disabled={importing || (importTarget === 'new' && !importFolderName.trim())}
            onClick={() => fileInputRef.current?.click()}
          >
            {tr('Choose files')}
          </button>
          <small>
            {tr(
              'GPX, KML and KMZ tracks or waypoints use this folder. Atlas JSON/ZIP backups keep their original folders.',
            )}
          </small>
        </div>
      )}
      {inaturOpen && (
        <div className="sidebar-import">
          <label>
            {tr('iNatur offer link or id')}
            <input
              value={inaturInput}
              onChange={(event) => {
                setInaturInput(event.target.value);
                setInaturError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void onResolveInatur();
              }}
              placeholder="https://www.inatur.no/jakt/…"
              aria-label={tr('iNatur offer link or id')}
              autoFocus
            />
          </label>
          <label>
            {tr('Save into')}
            <select value={importTarget} onChange={(event) => setImportTarget(event.target.value)}>
              <option value="root">{tr('No folder')}</option>
              {data.collections.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
              <option value="new">{tr('Create new folder…')}</option>
            </select>
          </label>
          {importTarget === 'new' && (
            <input
              value={importFolderName}
              onChange={(event) => setImportFolderName(event.target.value)}
              placeholder={tr('New folder name')}
              aria-label={tr('New folder name')}
            />
          )}
          <button
            type="button"
            disabled={
              inaturBusy ||
              !inaturInput.trim() ||
              (importTarget === 'new' && !importFolderName.trim())
            }
            onClick={() => void onResolveInatur()}
          >
            {inaturBusy ? tr('Resolving…') : tr('Add permit area')}
          </button>
          {inaturError && <small className="sidebar-import-error">{inaturError}</small>}
          <small>
            {tr(
              'Paste the link (or id) of an iNatur hunting or fishing offer to save its exact boundary as a track you can see on the map.',
            )}
          </small>
        </div>
      )}
      <TransferProgress transfer={data.transfer} />
      {restored && (
        <div className="sidebar-notice">
          <p>{describeRestore(restored)}</p>
          <button type="button" className="icon-button" onClick={() => setRestored(null)}>
            ✕
          </button>
        </div>
      )}
      {importErrors.length > 0 && (
        <div className="sidebar-errors">
          {importErrors.map((err) => (
            <p key={err}>{err}</p>
          ))}
        </div>
      )}
      <div className="sidebar-body" ref={bodyRef}>
        {data.status === 'loading' && <p className="sidebar-empty">{tr('Opening your data…')}</p>}
        {data.status === 'error' && (
          <p className="sidebar-empty">
            {tr(
              'Persistent storage is unavailable in this browser (it needs OPFS + WebAssembly), so saving is disabled.',
            )}
          </p>
        )}
        {data.status === 'ready' &&
          (view === 'folders' || (view === 'places' && filtered.active) ? (
            <>
              {!filtered.active && renderQuickAccess()}
              {!filtered.active && renderFoldersHead()}
              {branch(null, 0)}
            </>
          ) : (
            <>
              {view === 'activities' && garmin.connected && (
                <div className="garmin-courses-head">
                  <h4>{tr('From Garmin Connect')}</h4>
                  <button
                    type="button"
                    disabled={garmin.busy}
                    onClick={() => void garmin.importActivities()}
                  >
                    {garmin.busy
                      ? tr('Working…')
                      : garmin.nextActivityOffset > 0
                        ? tr('Import older')
                        : tr('Import recent')}
                  </button>
                  {garmin.nextActivityOffset > 0 && (
                    <button
                      type="button"
                      disabled={garmin.busy}
                      onClick={() => void garmin.restartActivityImport()}
                    >
                      {tr('Check newest')}
                    </button>
                  )}
                </div>
              )}
              <ul className="item-list">
                {view === 'places'
                  ? sortedPlaces.slice(0, placeLimit).map(placeRow)
                  : viewTracks.slice(0, trackLimit).map(trackRow)}
              </ul>
              {view === 'places' && sortedPlaces.length > placeLimit && (
                <button type="button" onClick={() => setPlaceLimit((limit) => limit + 40)}>
                  {tr('Show more places ({count} remaining)', {
                    count: sortedPlaces.length - placeLimit,
                  })}
                </button>
              )}
              {view !== 'places' && viewTracks.length > trackLimit && (
                <button type="button" onClick={() => setTrackLimit((limit) => limit + 30)}>
                  {tr('Show more ({count} remaining)', { count: viewTracks.length - trackLimit })}
                </button>
              )}
              {unmeasured > 0 && (
                <p className="settings-note">
                  {trn(
                    unmeasured,
                    'Still measuring {n} track; more may appear.',
                    'Still measuring {n} tracks; more may appear.',
                  )}
                </p>
              )}
              {(view === 'places' ? sortedPlaces.length === 0 : viewTracks.length === 0) && (
                <div className="sidebar-empty">
                  {inViewBbox &&
                  (view === 'places' ? filtered.places.length > 0 : listedTracks.length > 0) ? (
                    <p>{tr('Nothing here is in view. Move the map, or turn off In view.')}</p>
                  ) : filtered.active || (view !== 'places' && viewSource.length > 0) ? (
                    <p>{tr('Nothing matches these filters.')}</p>
                  ) : (
                    <>
                      <h4>
                        {view === 'places'
                          ? tr('Save your first place')
                          : view === 'courses'
                            ? tr('Your next route starts here')
                            : tr('Your adventures, in one place')}
                      </h4>
                      <p>
                        {view === 'places'
                          ? tr('Save a pin from the map, or import places from a file.')
                          : view === 'courses'
                            ? tr('Plan a route on the map and save it here, or import a GPX file.')
                            : tr('Import recordings from Garmin Connect or a GPX file.')}
                      </p>
                      <button type="button" onClick={() => setImportOpen(true)}>
                        {tr('Import GPX / KML')}
                      </button>
                      {view === 'courses' && (
                        <button type="button" onClick={onClose}>
                          {tr('Back to map to plan a route')}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {view === 'courses' && garmin.connected && (
                <div className="garmin-library">
                  <GarminCourses
                    garmin={garmin}
                    onReveal={onRevealGarminItem}
                    onEditRoute={onEditGarminCourse}
                  />
                </div>
              )}
              {view === 'places' && garmin.connected && (
                <div className="garmin-library">
                  <h4>{tr('Garmin saved locations')}</h4>
                  <p className="settings-note">
                    {tr(
                      'Export waypoints as GPX from Garmin Explore, then import the file here. Garmin Connect does not provide these watch locations through this connection.',
                    )}
                  </p>
                  <input
                    ref={garminLocationInputRef}
                    type="file"
                    accept=".gpx,.kml,.kmz"
                    hidden
                    onChange={(event) => {
                      const folder = data.collections.find(
                        (item) => item.name === 'Garmin locations' && item.parentId === null,
                      );
                      void onImportFiles(
                        event.target.files,
                        folder
                          ? { collectionId: folder.id }
                          : { newCollection: { name: 'Garmin locations' } },
                      );
                    }}
                  />
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => garminLocationInputRef.current?.click()}
                  >
                    {tr('Import saved locations')}
                  </button>
                </div>
              )}
              {(view === 'courses' || view === 'activities') && garmin.error && (
                <p className="settings-note settings-error" role="alert">
                  {garmin.error}
                </p>
              )}
            </>
          ))}
      </div>
      {confirm && <ConfirmDialog request={confirm} onCancel={closeConfirm} />}
      {iconFolder && (
        <FolderIconDialog
          folder={iconFolder}
          recent={recentLucideIcons([...data.places, ...data.collections])}
          onPick={(icon) => void data.setCollectionIcon(iconFolder.id, icon)}
          onClose={() => setIconFolderId(null)}
        />
      )}
      {moving && (
        <MoveDialog
          name={moving.record.name}
          collectionId={moving.record.collectionId}
          collections={data.collections}
          onMove={(collectionId) =>
            void (moving.kind === 'place'
              ? data.updatePlace(moving.record.id, { collectionId })
              : data.updateTrack(moving.record.id, { collectionId }))
          }
          onClose={() => setMoving(null)}
        />
      )}
      {sendingTrack && (
        <GarminSendDialog
          track={sendingTrack}
          garmin={garmin}
          onClose={() => setSendingTrack(null)}
        />
      )}
      {shareNotice && (
        <p className="sidebar-toast" role="status">
          {shareNotice}
        </p>
      )}
    </aside>
  );
}

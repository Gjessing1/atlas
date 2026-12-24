import {
  useRouteDepths,
  useSeaRoute,
  type BoatDepth,
  type BoatCruise,
  type SavedRouteMetadata,
} from '@atlas/app-hooks';
import {
  altChipLabel,
  fmtDistanceM,
  fmtCompactDuration,
  fmtDuration,
  fmtEta,
  fmtKm,
  modeTimeLabel,
  stopAlongLabel,
  stopRole,
  stopTitle,
  waypointLabel,
  type LatLng,
  tr,
} from '@atlas/core';
import {
  routeStopCategories,
  useRouteStops,
  useStopSearch,
  useTollEstimate,
  type FetchNearbyFn,
  type StopGeocodeFn,
} from '@atlas/app-hooks';
import { buildGpx, type TrackData } from '@atlas/gpx';
import { boatLegs, type DepthSource } from '@atlas/navigation';
import type { GarminState } from '@atlas/app-hooks';
import {
  pathViaLabels,
  ROUTING_PROFILES,
  routePathToTrackData,
  routeSurfaceBreakdown,
  roundTripOffered,
  routeOptionsFor,
  routeOptionsSummary,
  routeActionsFor,
  type RouteActionInfo,
  type RouteActionKey,
  type RoutePath,
  tollAssumptionsLabel,
  tollChargeLabel,
  tollSummaryLabel,
  type TollVehicle,
  vehicleChipLabel,
} from '@atlas/routing';
import type { CollectionRecord, PlaceRecord } from '@atlas/storage';
import type { TransitTrip } from '@atlas/transit';
import { formatRoadWeatherWarning } from '@atlas/traffic';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useBottomSheet } from '../BottomSheet.js';
import { ReorderHandle } from '../Reorder.js';
import {
  CarIcon,
  CrosshairIcon,
  MoreIcon,
  ROUTE_ACTION_ICON,
  ROUTING_ICON,
  SlidersIcon,
  TrainIcon,
} from '../icons.js';
import { GarminCourseEditBar, GarminReplaceConfirm } from '../settings/GarminCourseEdit.js';
import { RouteDepths } from '../depth/RouteDepths.js';
import { BoatLegLine, BoatTotals, CruiseSpeed, SeaOnTheWay } from './BoatPlan.js';
import { TransitResults } from './TransitResults.js';
import { useGeocode } from './useGeocode.js';
import type { RoutePlanner } from './useRoute.js';
import type { TransitPlan } from './useTransit.js';

function downloadText(fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** Search box that adds a stop by name: saved places first, then addresses (Photon). */
function StopSearch({
  places,
  geocode,
  placeholder,
  ariaLabel,
  initialQuery = '',
  autoFocus = false,
  transit,
  onPick,
  onCancel,
}: {
  places: PlaceRecord[];
  geocode: StopGeocodeFn;
  /** Says which end this box fills, so the box is not a mystery slot. */
  placeholder: string;
  ariaLabel: string;
  /**
   * Pre-filled text when editing an existing stop — selected on focus, so the
   * first keystroke replaces the old name instead of appending to it.
   */
  initialQuery?: string;
  autoFocus?: boolean;
  transit: boolean;
  onPick: (position: LatLng, name: string, transitStopId?: string) => void;
  /** Present when this box is re-pointing an existing stop — leaves it as is. */
  onCancel?: () => void;
}) {
  const { query, setQuery, hits, reset, statusText } = useStopSearch({
    geocode,
    places,
    initialQuery,
    limit: 8,
    transit,
  });
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [highlighted, setHighlighted] = useState(0);
  const active = Math.min(highlighted, hits.length - 1);
  const pick = (hit: (typeof hits)[number]) => {
    onPick(hit.position, hit.name, hit.transitStopId);
    reset();
    setHighlighted(0);
    // Stay in the box: picking a result moves focus to the button
    // that then disappears, so every further stop cost a click
    // back into the field before it could be typed. A trip with
    // five stops is five stops, not five stops and five clicks.
    // (Not while re-pointing an existing stop — that editor closes.)
    if (!onCancel) input.current?.focus();
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'ArrowDown' && hits.length > 0) {
      event.preventDefault();
      setHighlighted(Math.min(active + 1, hits.length - 1));
    } else if (event.key === 'ArrowUp' && hits.length > 0) {
      event.preventDefault();
      setHighlighted(Math.max(active - 1, 0));
    } else if (event.key === 'Enter' && hits[active]) {
      event.preventDefault();
      pick(hits[active]);
    }
  };

  return (
    <div className="route-stop-search">
      <div className="route-stop-input-row">
        <input
          ref={input}
          type="search"
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlighted(0);
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls={hits.length > 0 ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={hits.length > 0 ? `${listId}-${active}` : undefined}
          aria-label={ariaLabel}
          autoFocus={autoFocus}
          onFocus={autoFocus ? (e) => e.currentTarget.select() : undefined}
        />
        {onCancel && (
          <button
            type="button"
            className="icon-button"
            onClick={onCancel}
            aria-label={tr('Cancel edit')}
          >
            ✕
          </button>
        )}
      </div>
      {statusText && (
        <p className="route-stop-status" role="status">
          {statusText}
        </p>
      )}
      {hits.length > 0 && (
        <ul role="listbox" id={listId} aria-label={tr('{ariaLabel}: matches', { ariaLabel })}>
          {hits.map((hit, i) => (
            <li key={`${hit.position.lat}/${hit.position.lng}/${i}`} role="presentation">
              <button
                type="button"
                role="option"
                id={`${listId}-${i}`}
                aria-selected={i === active}
                className={i === active ? 'highlighted' : undefined}
                onMouseEnter={() => setHighlighted(i)}
                onClick={() => pick(hit)}
              >
                <span className="result-name">
                  {hit.saved ? '★ ' : ''}
                  {hit.name}
                </span>
                {hit.label && <span className="result-label">{hit.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Stops on the route, browsed by category — the planner's twin of the mid-drive
 * "add a stop" panel (rules in `useRouteStops`). One tap per category, results
 * in route order with how far along and how far off each one is; picking one
 * inserts it into the right leg.
 */
function AlongRouteStops({
  route,
  path,
  fetchNearby,
  onPicked,
}: {
  route: RoutePlanner;
  path: RoutePath;
  fetchNearby: FetchNearbyFn;
  /** Close the browser once a stop has joined the plan. */
  onPicked: () => void;
}) {
  // Always open: the disclosure that used to live here is now the toolbar's
  // "Stops along route" button, which is where a driver looks for it.
  // Kept as a constant so useRouteStops keeps its "only search while the
  // panel is showing" contract.
  const open = true;
  const waypoints = useMemo(() => route.waypoints.map((w) => w.pos), [route.waypoints]);
  const { category, setCategory, hits, status } = useRouteStops({
    path,
    waypoints,
    profile: route.profile,
    active: open,
    fetchNearby,
  });
  const categories = routeStopCategories(route.profile);

  return (
    <div className="route-along-search">
      <div className="route-along-categories" role="tablist" aria-label={tr('Stop category')}>
        {categories.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={category === item.id}
            className={`route-along-category${category === item.id ? ' on' : ''}`}
            onClick={() => setCategory(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {status === 'loading' && <p className="route-hint">{tr('Looking along the route…')}</p>}
      {status === 'error' && <p className="route-hint">{tr('Search unavailable right now.')}</p>}
      {status === 'ready' && hits.length === 0 && (
        <p className="route-hint">{tr('Nothing in this category along this route.')}</p>
      )}
      {hits.length > 0 && (
        <ul>
          {hits.map((hit) => (
            <li key={`${hit.name}/${hit.position.lat}/${hit.position.lng}`}>
              <button
                type="button"
                onClick={() => {
                  route.insertWaypoint(hit.insertIndex, hit.position, hit.name);
                  onPicked();
                }}
              >
                <span className="result-name">{hit.name}</span>
                <span className="result-label">
                  <strong>{stopAlongLabel(hit.alongM)}</strong>
                  {/* Only worth saying when it is a real detour. */}
                  {hit.offRouteM > 250
                    ? tr(' · {distanceM} off route', { distanceM: fmtDistanceM(hit.offRouteM) })
                    : ''}
                  {hit.label ? ` · ${hit.label}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NO_LEGS: readonly number[] = [];

/** Route-planning panel: profile, stops, round trip, result stats, GPX export. */
export function RoutePanel({
  route,
  cruise,
  depth,
  depthSource,
  onShowPlace,
  onShowChart,
  transit,
  places,
  collections,
  getBias,
  getMyLocation,
  locatingOrigin,
  fetchNearby,
  onNavigate,
  onOpenVehicleSettings,
  onStartTransitGuidance,
  onSaveTrack,
  garmin,
  onOpenGarminSettings,
  tollVehicle,
}: {
  route: RoutePlanner;
  /** The speed a boat plan is timed at. */
  cruise: BoatCruise;
  /** What a boat plan is checked against: the draft, and the charted depths where there are any. */
  depth: BoatDepth;
  depthSource: DepthSource | null;
  onShowPlace: (at: LatLng) => void;
  /** Put the nautical chart on the map; absent while it is on, or not to be had. */
  onShowChart?: (() => void) | undefined;
  /** Public transport for the same plan — a travel mode beside the road profiles. */
  transit: TransitPlan;
  /** Saved places, offered in the stop search alongside geocoder results. */
  places: PlaceRecord[];
  /** Destination folders for saving this plan as a synced track. */
  collections: CollectionRecord[];
  /** Current map center, biasing the geocoder towards the viewport. */
  getBias: () => LatLng | null;
  /** A GPS fix for the "My location" shortcut, or null when unavailable. */
  getMyLocation: () => Promise<LatLng | null>;
  /** A "Directions" hand-off is still waiting for the browser's fix. */
  locatingOrigin: boolean;
  /** Category POIs near a point — the same explore seam the mid-drive panel uses. */
  fetchNearby: FetchNearbyFn;
  /**
   * Start turn-by-turn to the last stop in the current profile, via the plan's
   * intermediate stops. This panel is the app's only travel-mode picker, so
   * guidance starts from here.
   */
  onNavigate: (destination: LatLng, viaPoints: LatLng[]) => void;
  /** Start a destination-free live map in the selected travel mode. */
  /** Open Settings → Navigation, where the vehicle is described. */
  onOpenVehicleSettings: () => void;
  /** Start the timetable-driven passenger companion for one selected journey. */
  onStartTransitGuidance: (trip: TransitTrip) => void;
  onSaveTrack: (
    data: TrackData,
    name: string,
    collectionId: string | null,
    metadata: SavedRouteMetadata,
  ) => Promise<boolean>;
  garmin: GarminState;
  onOpenGarminSettings: () => void;
  /** How toll stations charge the saved vehicle — prices the selected path. */
  tollVehicle: TollVehicle;
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [garminOpen, setGarminOpen] = useState(false);
  const [garminName, setGarminName] = useState('');
  const [garminDevice, setGarminDevice] = useState('');
  // Waypoint id whose search box is open for re-pointing, or null.
  const [editing, setEditing] = useState<number | null>(null);
  const [pointActionsId, setPointActionsId] = useState<number | null>(null);
  const [pointName, setPointName] = useState('');
  const [locating, setLocating] = useState(false);
  const [locateFailed, setLocateFailed] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  // The mode-dependent toolbar's fold, and the category browser one of its
  // buttons opens. Both live here rather than in their own components so the
  // toolbar can own what it shows.
  const [moreOpen, setMoreOpen] = useState(false);
  const [alongOpen, setAlongOpen] = useState(false);
  // The route's terms, folded away until asked for. Closed on every open of
  // the planner: the terms persist, so the common case is a plan under the
  // same ones as last time, and a fold that remembers being open would spend
  // the space this fold exists to give back.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [saveName, setSaveName] = useState(tr('Planned route'));
  const [saveCollection, setSaveCollection] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // On the phone layout this panel is a draggable bottom sheet; swiping it down
  // past its peek closes the planner, the same as the ✕. Inert on desktop.
  const sheet = useBottomSheet({ onDismiss: route.stop, initial: 'half' });
  const geocode = useGeocode(getBias);
  const path = route.paths?.[route.selectedPath];
  const surfaces = useMemo(
    () => routeSurfaceBreakdown(path?.enrichment, path?.distanceM ?? 0),
    [path],
  );
  const tolls = useTollEstimate(path, route.profile, tollVehicle);
  const tollLabel = tollSummaryLabel(tolls);
  const transitMode = transit.enabled;
  // Trip times sit under the mode icons only for a point-to-point plan, where
  // comparing modes makes sense; a loop or a single stop has nothing to compare.
  const showModeTimes = !route.roundTrip && route.waypoints.length >= 2;
  // Transit's chip time comes from its own board, not a costing; the board is
  // asked as soon as the plan has two ends, so this fills in alongside the
  // other modes rather than only after transit is picked.
  const transitTimeMs = transit.trips?.[0]?.durationMs;
  // Turn-by-turn goes to the plan's last stop; a loop has no destination to
  // be guided to that isn't where the traveller already is.
  const destination = !route.roundTrip
    ? route.waypoints[route.waypoints.length - 1]?.pos
    : undefined;
  // "via …" labels distinguishing the alternatives (needs instructions).
  const vias = useMemo(() => (route.paths ? pathViaLabels(route.paths) : []), [route.paths]);

  // What the driving plan is actually being costed for. Read from the merged
  // preferences rather than the setting, so the chip can only ever say what was
  // sent to the engine.
  const vehicleLabel = vehicleChipLabel(route.profile, route.preferences.vehicle);
  // What the collapsed options button says — shared with Android, so one plan
  // cannot be described two ways.
  const optionsSummary = routeOptionsSummary(route.profile, route.preferences, route.roundTrip);

  const stops = route.waypoints;
  // A boat plan is the points placed and the straight legs between them: nothing
  // is routed, so nothing below may speak of paths, surfaces, climbs or tolls.
  const boat = route.profile === 'boat' && !transitMode;
  const plan = useMemo(
    () => (boat ? boatLegs(route.waypoints, cruise.kn) : null),
    [boat, route.waypoints, cruise.kn],
  );
  const sea = useSeaRoute('', boat ? route.waypoints : null, cruise.kn, Date.now());
  const boatLines = useMemo(
    () =>
      boat
        ? stops.slice(1).map((to, i) => [stops[i]!.pos, ...(stops[i]!.trackAfter ?? []), to.pos])
        : null,
    [boat, stops],
  );
  const routeDepths = useRouteDepths(
    depthSource,
    boatLines,
    plan?.legs.map((leg) => leg.distanceM) ?? NO_LEGS,
    depth.safeM,
  );
  const pointTitle = (w: (typeof stops)[number], i: number) =>
    boat ? (w.name ?? tr('Point {i}', { i: i + 1 })) : stopTitle(w);
  const roundTripOption = roundTripOffered(route.profile);
  // Which end the add-a-stop box fills: the first stop is the start, anything
  // after it extends the route, which in transit mode means the destination.
  const nextRole = route.missingStart || stops.length === 0 ? 'start' : 'destination';

  // A stop that disappears (cleared, removed, reversed away) must not leave an
  // orphaned editor bound to an id that no longer exists.
  useEffect(() => {
    if (editing !== null && !stops.some((w) => w.id === editing)) setEditing(null);
  }, [editing, stops]);

  // A cleared or shortened plan closes the stops browser. Without this, a fresh
  // plan re-opened it the moment it reached two stops — and firing an explore
  // request nobody asked for is worse than a panel that has to be re-opened.
  useEffect(() => {
    if (stops.length < 2) setAlongOpen(false);
  }, [stops.length]);

  /**
   * Put the current position at the front of the plan. Always the start, never
   * the destination: "navigate to where I already am" is not a journey anyone
   * plans, and a control whose meaning flips with the stop count is worse than
   * one that does a single predictable thing.
   */
  const addMyLocation = async () => {
    setLocating(true);
    setLocateFailed(false);
    try {
      const here = await getMyLocation();
      if (!here) {
        setLocateFailed(true);
        return;
      }
      if (stops.length === 0) route.addWaypoint(here, tr('My location'));
      else route.insertWaypoint(0, here, tr('My location'));
    } finally {
      setLocating(false);
    }
  };

  const exportGpx = () => {
    if (!path) return;
    const profile = ROUTING_PROFILES.find((p) => p.id === route.profile);
    const name = tr('Atlas {label} route', {
      label: profile?.label.toLowerCase() ?? route.profile,
    });
    downloadText(
      `atlas-route-${route.profile}.gpx`,
      buildGpx(routePathToTrackData(path, name)),
      'application/gpx+xml',
    );
  };

  // The URL hash already carries the plan (useShareHash), so the current URL
  // is the share link — same contract as the pin popup's "Copy link".
  const copyLink = () => {
    void navigator.clipboard.writeText(window.location.href).then(
      () => setCopied(true),
      () => setCopied(false), // clipboard denied: leave the button as-is
    );
  };
  // Any edit to the plan invalidates the "copied" confirmation.
  useEffect(() => setCopied(false), [route.waypoints, route.profile, route.roundTripKm]);
  useEffect(() => setSaved(false), [path]);

  const saveRoute = async () => {
    if (!path || !saveName.trim()) return;
    setSaving(true);
    const ok = await onSaveTrack(
      routePathToTrackData(path, saveName.trim()),
      saveName.trim(),
      saveCollection || null,
      { profile: route.profile, durationMs: path.timeMs },
    );
    setSaving(false);
    setSaved(ok);
    if (ok) setSaveOpen(false);
  };

  /**
   * Whether each secondary action can currently act. Placement is the shared
   * descriptor's job (`routeActionsFor`); existence stays here, because it is
   * read off this panel's own state. An action that cannot act is absent from
   * both the visible row and the fold — never greyed out, and never a dead
   * entry behind "More".
   */
  const actionAvailable: Record<RouteActionKey, boolean> = {
    // Every one of these needs a computed path to act on, which a timetable
    // never produces: a journey is legs and times, not a track.
    alongRoute: Boolean(path) && !transitMode && !route.roundTrip && stops.length >= 2,
    saveTrack: Boolean(path) && !transitMode,
    exportGpx: Boolean(path) && !transitMode,
    sendGarmin: Boolean(path) && !transitMode && route.profile !== 'car',
    // Reverse works in transit mode too — swapping the ends is the commonest
    // thing anyone does to a journey ("now get me home"), and unlike Optimize
    // it means something to a timetable, which ignores via points entirely.
    reverse: !route.roundTrip && stops.length >= 2,
    optimize: !transitMode && !route.roundTrip && stops.length >= 4,
    clear: stops.length > 0,
    share: stops.length > 0,
  };
  const toolbar = routeActionsFor(route.profile);
  const primaryActions = toolbar.primary.filter((action) => actionAvailable[action.key]);
  const moreActions = toolbar.more.filter((action) => actionAvailable[action.key]);

  /**
   * One toolbar button: the glyph, with the descriptor's sentence as its name.
   *
   * `labelled` is the fold under ⋯, which shows the words beside the glyph —
   * an icon-only row is only legible for actions a mode leads with, and the
   * fold is where the unfamiliar ones live. Two states are worth saying out
   * loud rather than drawing: a saved track and a copied link, both of which
   * are otherwise silent.
   */
  const renderAction = (action: RouteActionInfo, labelled = false) => {
    const Icon = ROUTE_ACTION_ICON[action.key];
    const done =
      (action.key === 'saveTrack' && saved) || (action.key === 'share' && copied) ? true : false;
    const label =
      action.key === 'saveTrack' && saved
        ? tr('Saved as track')
        : action.key === 'share' && copied
          ? tr('Link copied')
          : action.label;
    const title =
      action.key === 'optimize'
        ? tr('Reorder intermediate stops for a shorter tour')
        : action.key === 'share'
          ? tr('Copy a link that reopens this plan')
          : action.label;
    const onClick = {
      alongRoute: () => setAlongOpen((open) => !open),
      saveTrack: () => {
        setSaved(false);
        setSaveOpen((open) => !open);
      },
      exportGpx: exportGpx,
      sendGarmin: () => {
        if (!garmin.connected) onOpenGarminSettings();
        else {
          garmin.clearCourseResult();
          setGarminName(tr('Atlas {profile} route', { profile: route.profile }));
          setGarminDevice('');
          void garmin.loadDevices();
          setGarminOpen((open) => !open);
        }
      },
      reverse: route.reverse,
      optimize: route.optimize,
      clear: route.clear,
      share: copyLink,
    }[action.key];
    return (
      <button
        key={action.key}
        type="button"
        className={labelled ? 'route-action route-action-labelled' : 'route-action'}
        aria-label={label}
        aria-expanded={action.key === 'alongRoute' ? alongOpen : undefined}
        data-done={done || undefined}
        title={title}
        onClick={onClick}
      >
        <Icon size={18} />
        {labelled && <span>{label}</span>}
      </button>
    );
  };

  return (
    <div
      className={boat ? 'route-panel route-panel-boat' : 'route-panel'}
      ref={sheet.sheetRef}
      data-sheet-snap={sheet.snap}
    >
      {/* Phone-only drag handle; hidden on desktop, where the panel floats. A
          field gaining focus raises the sheet so the keyboard can't bury it. */}
      <div className="sheet-grabber" {...sheet.grabberProps}>
        <span className="sheet-grabber-pill" aria-hidden="true" />
      </div>
      <div
        className="route-panel-body"
        onFocusCapture={(e) => {
          if (e.target instanceof HTMLInputElement) sheet.ensureVisible();
        }}
      >
        <div className="route-header">
          <strong>{boat ? tr('Boat route') : tr('Route')}</strong>
          {route.loading && <span className="route-loading">{tr('Routing…')}</span>}
          {locatingOrigin && <span className="route-loading">{tr('Getting location…')}</span>}
          <button
            type="button"
            className="icon-button"
            onClick={route.stop}
            aria-label={tr('Close route planning')}
          >
            ✕
          </button>
        </div>

        <div className="route-profiles" role="group" aria-label={tr('Routing profile')}>
          {ROUTING_PROFILES.map((p) => {
            const Icon = ROUTING_ICON[p.id];
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={!transitMode && p.id === route.profile}
                onClick={() => {
                  transit.setEnabled(false);
                  route.setProfile(p.id);
                }}
              >
                <span className="mode-label">
                  <Icon size={18} /> {p.label}
                </span>
                {showModeTimes && (
                  <span className="mode-time">{modeTimeLabel(route.modeTimes[p.id])}</span>
                )}
              </button>
            );
          })}
          {transit.offered && (
            <button
              type="button"
              aria-pressed={transitMode}
              onClick={() => transit.setEnabled(true)}
              title={tr('Public transport departures (Norway, live from Entur)')}
            >
              <span className="mode-label">
                <TrainIcon size={18} />
                {tr(' Transit')}
              </span>
              {showModeTimes && transitTimeMs !== undefined && (
                <span className="mode-time">{fmtCompactDuration(transitTimeMs)}</span>
              )}
            </button>
          )}
        </div>

        {/* Planner-wide controls sit with the profile choice, aligned to its
            right edge. The stop stack below is now only stops: From, To, then
            the always-open field for the next one. */}
        {editing === null && (
          <div className="route-source-row">
            {stops[0]?.name !== tr('My location') && (
              <button
                type="button"
                className="route-chip"
                disabled={locating}
                aria-label={tr('Use my location as the start')}
                onClick={() => void addMyLocation()}
              >
                <CrosshairIcon size={14} /> {locating ? tr('Locating…') : tr('My location')}
              </button>
            )}
            {!transitMode && (roundTripOption || routeOptionsFor(route.profile).length > 0) && (
              <button
                type="button"
                className={optionsSummary.count > 0 ? 'route-chip route-chip-set' : 'route-chip'}
                aria-expanded={optionsOpen}
                aria-label={optionsSummary.ariaLabel}
                onClick={() => setOptionsOpen((open) => !open)}
              >
                <SlidersIcon size={14} /> {optionsSummary.label}
              </button>
            )}
            {!transitMode && vehicleLabel && (
              <button
                type="button"
                className="route-chip route-chip-set"
                onClick={onOpenVehicleSettings}
                title={tr('Height, width and cruising speed — opens Settings → Navigation')}
                aria-label={tr('Vehicle: {vehicleLabel}. Change in settings', { vehicleLabel })}
              >
                <CarIcon size={14} /> {vehicleLabel}
              </button>
            )}
          </div>
        )}

        {!transitMode && (
          <>
            <GarminCourseEditBar garmin={garmin} path={path ?? null} profile={route.profile} />
            <GarminReplaceConfirm garmin={garmin} />
          </>
        )}

        <div className="route-edit-history" role="group" aria-label={tr('Point edits')}>
          <button
            type="button"
            onClick={route.undo}
            disabled={!route.canUndo}
            aria-label={tr('Undo point edit')}
          >
            {tr('Undo')}
          </button>
          <button
            type="button"
            onClick={route.redo}
            disabled={!route.canRedo}
            aria-label={tr('Redo point edit')}
          >
            {tr('Redo')}
          </button>
        </div>

        {route.waypoints.length > 0 ? (
          <ol className={boat ? 'route-waypoints route-waypoints-boat' : 'route-waypoints'}>
            {route.waypoints.map((w, i) => {
              const role = boat ? null : stopRole(i, route.waypoints.length, route.roundTrip);
              const leg = plan?.legs[i];
              const isEditing = editing === w.id;
              return (
                <li
                  key={w.id}
                  className={dragIndex === i ? 'dragging' : undefined}
                  draggable={!isEditing}
                  onDragStart={() => setDragIndex(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) route.reorderWaypoint(dragIndex, i);
                    setDragIndex(null);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                >
                  {/* Named ends read as a plan ("From … To …"); a multi-stop road
                    route keeps the lettered markers that match the map pins. */}
                  <ReorderHandle
                    className="route-wp-handle"
                    name={pointTitle(w, i)}
                    index={i}
                    count={route.waypoints.length}
                    onMove={(step) => route.reorderWaypoint(i, i + step)}
                  />
                  {!boat && !route.roundTrip && w.straightAfter && (
                    <span className="route-leg-tag">{tr('Direct →')}</span>
                  )}
                  <span
                    className={role ? 'route-wp-role' : 'route-wp-label'}
                    aria-hidden={role ? undefined : 'true'}
                  >
                    {boat
                      ? i + 1
                      : (role ?? waypointLabel(i, route.roundTrip, route.waypoints.length))}
                  </span>
                  {isEditing ? (
                    <div className="route-wp-edit">
                      <StopSearch
                        places={places}
                        geocode={geocode}
                        placeholder={boat ? tr('Move this point to…') : tr('Change this stop…')}
                        ariaLabel={boat ? tr('Move this point to a place') : tr('Change this stop')}
                        initialQuery={w.name ?? ''}
                        autoFocus
                        transit={transitMode}
                        onPick={(position, name, transitStopId) => {
                          route.replaceWaypoint(w.id, position, name, transitStopId);
                          setEditing(null);
                        }}
                        onCancel={() => setEditing(null)}
                      />
                    </div>
                  ) : (
                    <>
                      {/* A stop that cannot be changed without deleting it is the
                        thing every other maps app lets you click. Editing in
                        place also keeps its position in the order. */}
                      <button
                        type="button"
                        className={`route-wp-tap ${w.name || boat ? 'route-wp-name' : 'route-wp-coords'}`}
                        title={w.name}
                        onClick={() => setEditing(w.id)}
                        aria-label={tr('Change {pointTitle}', { pointTitle: pointTitle(w, i) })}
                      >
                        {pointTitle(w, i)}
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={tr('Point {i} actions', { i: i + 1 })}
                        aria-expanded={pointActionsId === w.id}
                        onClick={() => {
                          setPointActionsId(pointActionsId === w.id ? null : w.id);
                          setPointName(w.name ?? '');
                        }}
                      >
                        ⋯
                      </button>
                      {(route.roundTrip || (i > 0 && i < route.waypoints.length - 1)) && (
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => route.removeWaypoint(w.id)}
                          aria-label={
                            boat
                              ? tr('Remove {pointTitle}', { pointTitle: pointTitle(w, i) })
                              : tr('Remove stop {waypointLabel}', {
                                  waypointLabel: waypointLabel(
                                    i,
                                    route.roundTrip,
                                    route.waypoints.length,
                                  ),
                                })
                          }
                        >
                          ✕
                        </button>
                      )}
                    </>
                  )}
                  {leg && <BoatLegLine leg={leg} sea={sea.legs[i]} />}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="route-hint">
            {boat
              ? tr('Click the map where the trip starts, then wherever you will change course.')
              : route.roundTrip
                ? tr('Click the map to set the starting point.')
                : tr('Click the map to add start and destination.')}
          </p>
        )}
        {pointActionsId !== null &&
          (() => {
            const index = route.waypoints.findIndex((w) => w.id === pointActionsId);
            if (index < 0) return null;
            const point = route.waypoints[index]!;
            const close = () => setPointActionsId(null);
            return (
              <div
                className="route-list-point-actions"
                role="group"
                aria-label={tr('Point {index} actions', { index: index + 1 })}
              >
                <button
                  type="button"
                  onClick={() => {
                    route.removeWaypoint(point.id);
                    close();
                  }}
                >
                  {tr('Remove')}
                </button>
                {/* Dragging a row needs a mouse; these are the same move for touch. */}
                {([-1, 1] as const).map(
                  (step) =>
                    route.waypoints[index + step] && (
                      <button
                        key={step}
                        type="button"
                        onClick={() => {
                          route.reorderWaypoint(index, index + step);
                          close();
                        }}
                      >
                        {step < 0 ? tr('Move earlier') : tr('Move later')}
                      </button>
                    ),
                )}
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      route.makeStart(point.id);
                      close();
                    }}
                  >
                    {tr('Make start')}
                  </button>
                )}
                {index < route.waypoints.length - 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        route.makeFinish(point.id);
                        close();
                      }}
                    >
                      {tr('Make finish')}
                    </button>
                    {boat && point.trackAfter && (
                      <button
                        type="button"
                        onClick={() => {
                          route.setLegStraight(point.id, false);
                          close();
                        }}
                      >
                        {tr('Straight leg to next')}
                      </button>
                    )}
                    {!boat && !route.roundTrip && (
                      <button
                        type="button"
                        onClick={() => {
                          route.setLegStraight(point.id, !point.straightAfter);
                          close();
                        }}
                      >
                        {point.straightAfter
                          ? tr('Follow paths to next')
                          : tr('Straight line to next')}
                      </button>
                    )}
                    {!boat && !route.roundTrip && point.trackAfter && (
                      <button
                        type="button"
                        onClick={() => {
                          route.setLegStraight(point.id, false);
                          close();
                        }}
                      >
                        {tr('Route along paths to next')}
                      </button>
                    )}
                  </>
                )}
                <input
                  aria-label={tr('Point name')}
                  placeholder={tr('Name it')}
                  value={pointName}
                  onChange={(event) => setPointName(event.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    route.renameWaypoint(point.id, pointName);
                    close();
                  }}
                >
                  {tr('Save name')}
                </button>
              </div>
            );
          })()}
        {route.waypoints.some((w) => route.offPathM[w.id]) && (
          <div className="route-leg-warnings" role="status">
            {route.waypoints.map((w, i) =>
              route.offPathM[w.id] ? (
                <p key={w.id}>
                  {tr(
                    'Point {i} is {offPathM} m from the routed path. The line uses the nearest mapped way.',
                    { i: i + 1, offPathM: route.offPathM[w.id] },
                  )}
                </p>
              ) : null,
            )}
          </div>
        )}

        {/* The always-empty next stop, sitting at the end of the list where the
          stop it adds will appear — fill it and it clears itself for the one
          after, so a five-stop trip is typed in one pass. It used to sit above
          the list, which read as a search box for the plan rather than as its
          next row. While a stop is being re-pointed it stands down: two open
          search boxes with two different meanings is how you end up appending a
          stop you meant to replace. */}
        {editing === null && (
          <StopSearch
            places={places}
            geocode={geocode}
            placeholder={
              boat
                ? tr('Add a point: harbour or saved place…')
                : nextRole === 'start'
                  ? tr('Start: address or saved place…')
                  : // A loop comes home to its start, so nothing entered after the
                    // first point is a destination — it is somewhere to go by way of.
                    route.roundTrip || stops.length >= 2
                    ? tr('Add a stop…')
                    : tr('Destination: address or saved place…')
            }
            ariaLabel={
              boat
                ? tr('Search for a point')
                : nextRole === 'start'
                  ? tr('Search for a start')
                  : route.roundTrip
                    ? tr('Search for a stop on the loop')
                    : tr('Search for a destination')
            }
            transit={transitMode}
            onPick={(position, name, transitStopId) => {
              route.addWaypoint(position, name, transitStopId);
            }}
          />
        )}

        {/* The fold: every term of the plan, as the chips that state it. Chips
          say the constraint they impose ("No ferries"), never the thing avoided
          — a lit chip reading "Ferries" is genuinely ambiguous about whether
          ferries are wanted or refused, and that is expensive on a route about
          to put a vehicle on a boat. */}
        {optionsOpen && !transitMode && (
          <div className="route-options" role="group" aria-label={tr('Route options')}>
            {routeOptionsFor(route.profile).map((option) => (
              <button
                key={option.key}
                type="button"
                className="route-chip"
                role="switch"
                aria-checked={route.preferences[option.key]}
                title={option.label}
                onClick={() => route.setPreference(option.key, !route.preferences[option.key])}
              >
                {option.chipLabel}
              </button>
            ))}
            {roundTripOption && (
              <button
                type="button"
                className="route-chip"
                role="switch"
                aria-checked={route.roundTrip}
                title={tr('Come back to the start instead of ending at a destination')}
                onClick={() => route.setRoundTrip(!route.roundTrip)}
              >
                {tr('Round trip')}
              </button>
            )}
            {/* Driving only: a described vehicle changes both the road chosen
              and the arrival time, but it lives in Settings → Navigation, where
              a driver planning a trip has no reason to look. Reads
              `preferences.vehicle` — what will actually be sent to the engine —
              never the raw setting. */}
            {route.profile === 'car' && !vehicleLabel && (
              <button
                type="button"
                className="route-chip"
                onClick={onOpenVehicleSettings}
                title={tr('Height, width and cruising speed — opens Settings → Navigation')}
                aria-label={tr('Vehicle: describe a taller or slower one')}
              >
                <CarIcon size={14} />
                {tr(' Vehicle')}
              </button>
            )}
            {/* The loop's length and direction, once there is a loop to
              describe — inert beside a switch that is off. */}
            {route.roundTrip && (
              <div className="route-roundtrip">
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={route.roundTripKm}
                  onChange={(e) => route.setRoundTripKm(Math.max(Number(e.target.value) || 1, 1))}
                  aria-label={tr('Round trip distance in kilometers')}
                />
                <span>{tr('km')}</span>
                <select
                  value={route.roundTripDirection}
                  onChange={(event) =>
                    route.setRoundTripDirection(
                      event.currentTarget.value as typeof route.roundTripDirection,
                    )
                  }
                  aria-label={tr('Round trip direction')}
                >
                  <option value="either">{tr('Either direction')}</option>
                  <option value="clockwise">{tr('Clockwise')}</option>
                  <option value="counterclockwise">{tr('Counterclockwise')}</option>
                </select>
                <button
                  type="button"
                  onClick={route.newLoop}
                  disabled={route.waypoints.length === 0}
                >
                  {tr('New loop')}
                </button>
              </div>
            )}
          </div>
        )}
        {/* A silent no-op would read as a dead button; say why nothing happened. */}
        {locateFailed && (
          <p className="route-hint">
            {tr('No location fix — check location permission, or click the map.')}
          </p>
        )}
        {!route.roundTrip && route.waypoints.length === 1 && (
          <p className="route-hint">
            {boat && !route.missingStart
              ? tr('Click the map to add the next point.')
              : route.missingStart
                ? tr('Click the map to add the start.')
                : tr('Click the map to add the destination.')}
          </p>
        )}
        {/* Via points and route-line clicks belong to the road profiles: a
          timetable cannot honour either, so the advice would be a lie here.
          A loop's drawn line runs through synthesized shaping points as well as
          the traveller's own, so an insert index read off it would land in the
          wrong slot — clicking the line is off there, and the hint says only
          what a loop can actually do. */}
        {!transitMode && route.waypoints.length >= 2 && (
          <p className="route-hint route-hint-quiet">
            {boat
              ? tr('Drag a point to move it, or a leg to bend it around something')
              : tr('Drag to reorder · drag a marker to move it') +
                (route.roundTrip ? '' : tr(' · click the line for a via point'))}
          </p>
        )}

        {!transitMode && route.error && <div className="route-error">{route.error}</div>}

        {/* The answer, and the one thing you do with it, in the same block.
          Both used to be somewhere else: "Start navigation" was a full-width
          accent slab directly under the stops, and the distance/time/ETA the
          panel was opened for sat last — under the slab, under six same-weight
          secondary buttons, off the bottom of a phone sheet. So the loudest
          thing on screen was the commitment and the quietest was what you were
          committing to. Now the trip time leads, the rest of the numbers read
          under it, and Start is a button beside them rather than a band across
          them. It is still the only accent-filled control in the panel.

          `route-stats` wraps the whole result — figures, ferry and surface —
          because those three are one readout of one path. */}
        {!transitMode && (path || destination) && (
          <div className="route-stats">
            <div className="route-summary">
              <div className="route-summary-figures">
                {plan && plan.legs.length > 0 ? (
                  <BoatTotals
                    distanceM={plan.distanceM}
                    timeMs={plan.timeMs}
                    cruiseKn={cruise.kn}
                  />
                ) : path && !boat ? (
                  <>
                    <strong className="route-summary-time">{fmtDuration(path.timeMs)}</strong>
                    <span className="route-summary-detail">
                      {tr('{km} · ETA {eta}', {
                        km: fmtKm(path.distanceM),
                        eta: fmtEta(path.timeMs),
                      })}
                    </span>
                    {/* Climb gets its own line rather than a fourth clause on
                        the one above: with Start beside it the detail line has
                        about 190px, and "↗ 455 m ↘ 455 m" is what pushed it
                        into a wrap that read as a broken layout. The profile
                        adapter fills terrain heights where coverage exists;
                        0/0 still means "unknown" elsewhere. */}
                    {(path.ascentM > 0 || path.descentM > 0) && (
                      <span className="route-summary-detail">
                        ↗ {Math.round(path.ascentM)} m ↘ {Math.round(path.descentM)} m
                      </span>
                    )}
                    {path.roadWeather?.warnings[0] && (
                      <span className="route-weather-warning">
                        ⚠ {formatRoadWeatherWarning(path.roadWeather.warnings[0])}
                        {' · '}
                        {tr('{km} along route', { km: fmtKm(path.roadWeather.warnings[0].atM) })}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="route-summary-detail">
                    {route.loading
                      ? tr('Routing…')
                      : // The place-card hand-off lands here with the destination
                        // alone, and no route can be drawn until there is a start.
                        // Say what Start will do rather than leaving the button
                        // beside an empty readout.
                        stops.length === 1
                        ? boat
                          ? tr('Start steers for it from where you are.')
                          : tr('Guidance starts from where you are.')
                        : null}
                  </span>
                )}
              </div>
              {/* This panel is the only travel-mode picker, so guidance starts
                here. Transit has no turn-by-turn — it shows the journey board
                below instead of a button that would promise directions it
                cannot give. The visible word is short because the block it sits
                in already says what is being started; the accessible name keeps
                the full sentence. */}
            </div>
            {boat && <CruiseSpeed cruise={cruise} />}
            {plan && plan.legs.length > 0 && <SeaOnTheWay sea={sea} />}
            {/* A ferry is timetabled and, on foot or by bike, the one stretch you
              cannot simply set off along. Non-car routes avoid ferries where a
              land route exists, so if one survived, it is the only way across
              and the traveller needs to know before setting out. */}
            {path?.hasFerry && (
              <div className="route-ferry-note">
                {tr('⛴️ This route crosses by ferry')}
                {route.profile === 'car'
                  ? '.'
                  : tr(' — there is no land route. Check sailing times, or try public transport.')}
              </div>
            )}
            {/* What the toll roads on this path cost, priced for the saved
              vehicle. The total leads; the assumptions it rests on and the
              station-by-station charges are one tap away, because a figure
              that cannot be checked is a figure nobody should trust.
              `avoidTolls` is only a preference — the urban rings cannot be
              avoided — so this is what makes that choice legible. */}
            {tolls && tollLabel && (
              <details className="route-tolls" data-testid="route-tolls">
                <summary>{tollLabel}</summary>
                <p className="route-tolls-assumptions">{tollAssumptionsLabel(tolls)}</p>
                <ul>
                  {tolls.charges.map((charge, i) => (
                    <li key={`${charge.atM}-${i}`}>
                      <span>{charge.name}</span>
                      <span>{tollChargeLabel(charge)}</span>
                    </li>
                  ))}
                </ul>
                <button type="button" className="link-button" onClick={onOpenVehicleSettings}>
                  {tr('Change vehicle')}
                </button>
              </details>
            )}
            {tolls && !tollLabel && route.preferences.avoidTolls && (
              <div className="route-tolls-none">{tr('No toll stations on this route.')}</div>
            )}
            {surfaces.length > 0 && (
              <div className="surface-breakdown" aria-label={tr('Route surfaces')}>
                <strong>{tr('Surface')}</strong>
                {surfaces.map((surface) => (
                  <span key={surface.label}>
                    {surface.label} {surface.percent}%
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {boat && (
          <RouteDepths
            depths={routeDepths}
            depth={depth}
            onShowPlace={(at) => {
              // Pulled right up, the sheet hides the place it is asked to show.
              if (sheet.snap === 'full') sheet.setSnap('half');
              onShowPlace(at);
            }}
          />
        )}
        {boat && (
          <div className="boat-plan-note">
            {tr('Legs are straight and go exactly where you put the points.')}
            {!depthSource && tr(' Atlas does not check them for land or shallow water.')}
            {onShowChart && (
              <button type="button" onClick={onShowChart}>
                {tr('Show the nautical chart')}
              </button>
            )}
          </div>
        )}

        {/* Beside the result, not below the toolbar: an alternative is a choice
          about the answer, so it belongs where the answer is read. */}
        {!transitMode && route.paths && route.paths.length > 1 && (
          <div className="route-alternatives" role="group" aria-label={tr('Route alternatives')}>
            {route.paths.map((p, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === route.selectedPath}
                onClick={() => route.selectPath(i)}
              >
                {altChipLabel(route.paths!, i, vias)} · {fmtKm(p.distanceM)}
              </button>
            ))}
          </div>
        )}

        {/* One toolbar per travel mode (`routeActionsFor`, @atlas/routing), not
          the same six buttons at one weight for everyone: driving leads with
          the stops along the way, walking with the track it will keep and
          carry, and the rest fold under ⋯ — one tap away, never gone.
          Availability still decides existence: an action that cannot act is
          absent from both rows rather than folded into a menu of dead entries,
          so with no stops the whole toolbar is gone.

          Glyphs, since v0.175.0: these are the panel's *secondary* actions, and
          six of them spelled out wrapped into two bands of text that outweighed
          the answer above them. Drawn, they are one short row, and Share looks
          like Share. The words survive as the accessible name, the tooltip and
          the fold's own labels. */}
        {(primaryActions.length > 0 || moreActions.length > 0) && (
          <div className="route-actions" role="group" aria-label={tr('Route actions')}>
            {primaryActions.map((action) => renderAction(action))}
            {moreActions.length > 0 && (
              <button
                type="button"
                className="route-action route-more"
                aria-expanded={moreOpen}
                aria-label={tr('More route actions')}
                title={tr('More route actions')}
                onClick={() => setMoreOpen((open) => !open)}
              >
                <MoreIcon size={18} />
              </button>
            )}
          </div>
        )}
        {moreOpen && moreActions.length > 0 && (
          <div className="route-actions route-actions-more">
            {moreActions.map((action) => renderAction(action, true))}
          </div>
        )}

        {/* The category browser the toolbar's "Stops along route" opens: fuel,
          charging and rest areas on a drive, cafés and viewpoints on foot. */}
        {alongOpen && path && !route.roundTrip && !transitMode && route.waypoints.length >= 2 && (
          <AlongRouteStops
            route={route}
            path={path}
            fetchNearby={fetchNearby}
            onPicked={() => setAlongOpen(false)}
          />
        )}

        {garminOpen && path && !transitMode && (
          <div className="route-save-track">
            <label>
              {tr('Garmin course name')}
              <input
                value={garminName}
                onChange={(event) => setGarminName(event.currentTarget.value)}
              />
            </label>
            {garmin.devices.length > 0 && (
              <label>
                {tr('Device')}
                <select
                  value={garminDevice}
                  onChange={(event) => setGarminDevice(event.currentTarget.value)}
                >
                  <option value="">{tr('Save in Garmin Connect only')}</option>
                  {garmin.devices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="primary"
              disabled={garmin.busy || !garminName.trim()}
              onClick={() =>
                void garmin.uploadCourse(
                  path,
                  garminName.trim(),
                  route.profile,
                  garminDevice || undefined,
                )
              }
            >
              {garmin.busy ? tr('Sending…') : tr('Send course')}
            </button>
            {garmin.error && <p role="alert">{garmin.error}</p>}
            {garmin.lastCourseUrl && garminDevice && (
              <p role="status">
                {garmin.lastCourseQueued
                  ? tr('Queued for your device. Sync it in Garmin Connect.')
                  : tr(
                      'Course saved, but device delivery was not confirmed. Send it from Garmin Connect.',
                    )}
              </p>
            )}
            {garmin.lastCourseUrl && (
              <p>
                <a href={garmin.lastCourseUrl} target="_blank" rel="noreferrer">
                  {tr('Open course in Garmin Connect')}
                </a>
              </p>
            )}
          </div>
        )}

        {saveOpen && path && !transitMode && (
          <div className="route-save-track">
            <label>
              {tr('Track name')}
              <input
                value={saveName}
                onChange={(event) => setSaveName(event.currentTarget.value)}
                autoFocus
              />
            </label>
            <label>
              {tr('Folder')}
              <select
                value={saveCollection}
                onChange={(event) => setSaveCollection(event.currentTarget.value)}
              >
                <option value="">{tr('No folder')}</option>
                {[...collections]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((collection) => (
                    <option key={collection.id} value={collection.id}>
                      {collection.name}
                    </option>
                  ))}
              </select>
            </label>
            <div>
              <button
                type="button"
                className="primary"
                disabled={saving || !saveName.trim()}
                onClick={() => void saveRoute()}
              >
                {saving ? tr('Saving…') : tr('Save')}
              </button>
              <button type="button" onClick={() => setSaveOpen(false)}>
                {tr('Cancel')}
              </button>
            </div>
          </div>
        )}

        {transitMode && route.waypoints.length > 2 && (
          <p className="route-hint">
            {tr('Public transport plans between the first and last stop; via points are ignored.')}
          </p>
        )}
        {transitMode && (
          <TransitResults transit={transit} onStartGuidance={onStartTransitGuidance} />
        )}
        {!transitMode && destination && (
          <button
            type="button"
            className="route-navigate route-navigate-sticky"
            aria-label={tr('Start navigation')}
            disabled={!boat && !route.roundTrip && route.waypoints.some((w) => w.straightAfter)}
            title={
              !boat && !route.roundTrip && route.waypoints.some((w) => w.straightAfter)
                ? tr(
                    'Guidance follows mapped paths. Save or export this direct-line plan as a track.',
                  )
                : undefined
            }
            onClick={() =>
              onNavigate(
                destination,
                route.waypoints.slice(1, -1).map((w) => w.pos),
              )
            }
          >
            {tr('Start')}
          </button>
        )}
        {!transitMode &&
          !boat &&
          !route.roundTrip &&
          route.waypoints.some((w) => w.straightAfter) && (
            <p className="route-hint">
              {tr(
                'Direct legs are included in the distance, elevation profile and GPX. Turn them back to Follow paths for guided navigation.',
              )}
            </p>
          )}
      </div>
    </div>
  );
}

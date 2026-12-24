import {
  buildGpx,
  computeTrackStats,
  parseTrackDigest,
  type TrackData,
  type TrackDigest,
} from '@atlas/gpx';
import {
  sanitizeFileName,
  slicedTransfer,
  type LibraryTransfer,
  type TrackSummary,
} from './libraryTransfer.js';
import { TransferMonitor } from './transferMonitor.js';
import { plannedRouteMetadata, type SavedRouteMetadata } from './libraryViews.js';
import {
  abortError,
  fmtIsoDay,
  inaturSegments,
  inaturTrackName,
  isAbortError,
  type InaturArea,
  type LucideIconId,
  tr,
} from '@atlas/core';
import type {
  AtlasStorage,
  CollectionRecord,
  DeletedRecord,
  ImportSummary,
  NewPlace,
  NewTrack,
  PlacePatch,
  PlaceRecord,
  StorageUnavailableReason,
  TrackPatch,
  TrackRecord,
} from '@atlas/storage';
import { storageUnavailableReason } from '@atlas/storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveCollectionDrop,
  type CollectionDragItem,
  type CollectionDropZone,
} from './collectionDnd.js';

/**
 * Platform seams for useUserData. Must be referentially stable across renders
 * (module const or useMemo) — `openStorage` identity gates the open effect.
 *
 * `TFile` is whatever the platform's picker hands the importer (a DOM `File`
 * on web, a `{ name, uri }` from expo-document-picker on Android).
 */
export interface UserDataPlatform<TFile extends { name: string }> {
  openStorage: () => Promise<AtlasStorage>;
  /**
   * Optional: resolve once a storage that was `busy` may be free again — on
   * web, when the page holding the exclusive OPFS handles goes away. Lets a
   * second tab come alive by itself instead of leaving the user at a dead end
   * with no clue that closing the other one is what unblocks it.
   *
   * Rejection (including on abort) means "stop waiting", never "retry now".
   */
  awaitAvailability?: (signal: AbortSignal) => Promise<void>;
  /**
   * Platform page lifecycle. Web uses pagehide/pageshow so an entry kept alive
   * in the back/forward cache releases OPFS while frozen and reacquires it on
   * return. The callbacks themselves initiate the handover imperatively; they
   * do not depend on a React cleanup running before the page is frozen.
   */
  subscribeStorageLifecycle?: (callbacks: { pause: () => void; resume: () => void }) => () => void;
  /**
   * Read a picked/dropped file: its bytes, or its text where the platform reads that natively.
   * One larger than `maxBytes` must be refused before it is read into memory.
   */
  readFile: (file: TFile, maxBytes: number) => Promise<Uint8Array | string>;
  /** Where parsing and packing run. Defaults to slices on the calling thread. */
  transfer?: LibraryTransfer;
  /** What one picked file may hold, by what the platform's memory can take. */
  transferLimits?: TransferLimits;
  /** Deliver a single exported file (browser download / OS share sheet). */
  saveTextFile: (name: string, body: string, mime: string) => Promise<void>;
  /**
   * Deliver the full-export zip, when the platform can save binary files.
   * When absent, exportAll falls back to sharing the JSON dump alone.
   */
  saveZipFile?: (name: string, bytes: Uint8Array) => Promise<void>;
}

export interface TransferLimits {
  /** Largest file read. */
  fileBytes: number;
  /** Most an archive may expand to. */
  expandedBytes: number;
}

const MB = 1024 * 1024;
const DEFAULT_LIMITS: TransferLimits = { fileBytes: 256 * MB, expandedBytes: 511 * MB };

/** Refuse a file over the limit, in words the import's error line can show. */
export function assertFileSize(size: number, maxBytes: number): void {
  if (size > maxBytes)
    throw new Error(
      tr('is {size} MB; the largest file that can be imported here is {maxBytes} MB', {
        size: Math.ceil(size / MB),
        maxBytes: Math.floor(maxBytes / MB),
      }),
    );
}

/**
 * GPX text gathered before it is saved. Everything below this is one transaction, so cancelling
 * leaves nothing behind; a pick of hundreds of activities is saved in groups of whole files,
 * since a phone cannot hold them all.
 */
const SAVE_GROUP_CHARS = 32 * MB;

/** Parsed tracks kept in memory. A long recording is tens of MB as points. */
const TRACK_CACHE_SIZE = 8;

export interface ImportResult {
  tracks: TrackRecord[];
  places: PlaceRecord[];
  errors: string[];
  /**
   * Totals from any full-backup file in the batch (null when none was picked).
   * A restore merges by id rather than creating records, so its results do not
   * appear in `tracks`/`places` — the UI reports it separately.
   */
  restored: ImportSummary | null;
  /** The user stopped it. What the lists hold was already saved, and stays. */
  cancelled: boolean;
}

/** Where regular GPX/KML/KMZ records should be filed after import. */
export interface ImportOptions {
  /** Existing collection, or null/the default for the root. */
  collectionId?: string | null;
  /** Create this collection lazily when the file contains importable records. */
  newCollection?: { name: string; parentId?: string | null };
}

const addSummary = (a: ImportSummary | null, b: ImportSummary): ImportSummary => {
  if (!a) return b;
  const add = (x: { imported: number; skipped: number }, y: typeof x): typeof x => ({
    imported: x.imported + y.imported,
    skipped: x.skipped + y.skipped,
  });
  return {
    collections: add(a.collections, b.collections),
    places: add(a.places, b.places),
    tracks: add(a.tracks, b.tracks),
    settings: add(a.settings, b.settings),
  };
};

/** Total records a restore actually wrote — what the UI reports as "restored". */
export const importedCount = (s: ImportSummary): number =>
  s.collections.imported + s.places.imported + s.tracks.imported + s.settings.imported;

/** What to tell the user after they stopped an import. */
export function cancelledImportMessage(result: ImportResult): string {
  const kept = result.tracks.length + result.places.length;
  if (kept === 0 && !result.restored) return tr('Import cancelled. Nothing was saved.');
  const what = kept > 0 ? tr('{kept} item(s)', { kept }) : tr('A backup');
  return tr('Import cancelled. {what} saved before that stayed in your library.', { what });
}

/**
 * The last deletion, offered back to the user as an undo. Deletes are immediate
 * (no confirmation dialog) — this is what makes that safe, so the UI must
 * surface it whenever it is non-null.
 */
export interface UndoableDelete {
  /** Ready-to-show message, e.g. `Deleted "Preikestolen"`. */
  message: string;
  undo: () => Promise<void>;
}

/**
 * Whether the user's data is actually open, and what to say (and offer) when
 * it is not. Broken out of `UserData` because the surfaces that report it —
 * a banner, the Account panel — have no business with the rest of the API.
 */
export interface StorageAvailability {
  /** 'error' means persistent storage is unavailable. */
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  /**
   * Why, when `status` is 'error'. `'busy'` is the recoverable one: another
   * page holds the database and this one takes over when that page closes, so
   * the UI should say *that* rather than offer a pointless retry.
   */
  errorReason: StorageUnavailableReason | null;
  /** Open again after a failure. A no-op unless `status` is 'error'. */
  retry: () => void;
}

export interface UserData<TFile> extends StorageAvailability {
  /** Latest failed storage write, for a dismissible toast — null when none. */
  writeError: string | null;
  clearWriteError: () => void;
  /** Latest deletion, for an undo toast — null when none is pending. */
  undoable: UndoableDelete | null;
  /** Drop the pending undo (toast dismissed or timed out). */
  clearUndoable: () => void;
  collections: CollectionRecord[];
  places: PlaceRecord[];
  tracks: TrackRecord[];

  /** The open storage (null until ready) — for wiring the sync engine only. */
  storage: AtlasStorage | null;
  /** Reload all lists from storage, e.g. after sync applied remote changes. */
  refreshAll: () => Promise<void>;

  savePlace: (input: NewPlace) => Promise<PlaceRecord | null>;
  updatePlace: (id: string, patch: PlacePatch) => Promise<void>;
  deletePlace: (id: string) => Promise<void>;
  /** Persist a drag-and-drop arrangement of places (ids in their new order). */
  reorderPlaces: (orderedIds: string[]) => Promise<void>;
  /** Persist a drag-and-drop arrangement of folders (ids in their new order). */
  reorderCollections: (orderedIds: string[]) => Promise<void>;
  /** Apply the shared place/folder drop rules and refresh the affected lists. */
  arrangeCollectionItem: (
    drag: CollectionDragItem,
    target: CollectionDragItem,
    zone: CollectionDropZone,
  ) => Promise<void>;

  /** One at a time, and never two of either: see `transfer` for its progress and Cancel. */
  importFiles: (files: TFile[], options?: ImportOptions) => Promise<ImportResult>;
  /** The import or export under way (read it with `useTransferStatus`). */
  transfer: TransferMonitor;
  /** Save generated geometry (for example a planned route) as a synced track. */
  saveTrack: (
    data: TrackData,
    name: string,
    collectionId?: string | null,
    metadata?: SavedRouteMetadata,
  ) => Promise<TrackRecord | null>;
  /**
   * Save a resolved iNatur permit as a filled, synced area overlay with a GPX
   * boundary underneath for normal export and cross-app portability.
   */
  savePermitArea: (area: InaturArea, collectionId?: string | null) => Promise<TrackRecord | null>;
  updateTrack: (id: string, patch: TrackPatch) => Promise<void>;
  deleteTrack: (id: string) => Promise<void>;
  /** Parsed geometry for a track (the last few are kept in memory). */
  getTrackData: (id: string) => Promise<TrackData | null>;
  /** What the library keeps about a GPX, for a caller saving one itself (Garmin). */
  summarizeGpx: (gpx: string) => Promise<TrackSummary>;
  /**
   * Each track's start and thumbnail line, by id, for the ones computed so far — what library
   * rows draw and the Nearby sort ranks by. A track with no entry is still to be computed or
   * has no geometry.
   */
  trackDigests: ReadonlyMap<string, TrackDigest>;
  /**
   * Compute the missing digests among `ids`, in that order, in the background: one GPX parse
   * at a time with a yield between, each cached on the device so it is paid once. Pass the
   * list as shown, so the rows on screen fill first. Returns a cancel; a newer call also
   * supersedes an older one.
   */
  fillTrackDigests: (ids: readonly string[]) => () => void;
  /** Export one track as .gpx (stored original) or .kml (converted). */
  exportTrack: (id: string, format: 'gpx' | 'kml') => Promise<void>;

  createCollection: (name: string, parentId?: string | null) => Promise<CollectionRecord | null>;
  renameCollection: (id: string, name: string) => Promise<void>;
  moveCollection: (id: string, parentId: string | null) => Promise<void>;
  setCollectionVisible: (id: string, visible: boolean) => Promise<void>;
  /** Give a folder an icon of its own; null puts the plain folder back. */
  setCollectionIcon: (id: string, icon: LucideIconId | null) => Promise<void>;
  deleteCollection: (id: string) => Promise<void>;

  /** Show or hide every place and folder at once (the "show/hide all" action). */
  setAllVisible: (visible: boolean) => Promise<void>;
  /** Keep only selected tracks drawn; places are unaffected. */
  showOnlyTracks: (ids: readonly string[]) => Promise<void>;
  /**
   * Show or hide just these tracks, leaving every other one as it is. Showing also opens the
   * folders above them, since a track in a hidden folder is not drawn.
   */
  setTracksVisible: (ids: readonly string[], visible: boolean) => Promise<void>;

  /** Everything exportable (rule 5): zip when the platform can, else JSON. */
  exportAll: () => Promise<void>;
  getSetting: (key: string) => Promise<string | null>;
  /**
   * Save a setting, answering whether it actually landed.
   *
   * Auto-save, so nothing awaits this in the common case — but it no longer
   * *discards* the storage promise either. A record write that fails goes
   * through `reportWriteFailure` and the user sees it (rule: never silently
   * lose user data); this used to be the one write that could fail in silence,
   * leaving a preference changed in memory, gone after restart, and looking
   * saved the whole time. Settings carry commute configuration, route plans and
   * vehicle dimensions now — the same promise, and the same channel.
   *
   * Never rejects: a caller that wants to know reads the boolean, and one that
   * doesn't cannot leave an unhandled rejection behind.
   */
  setSetting: (key: string, value: string) => Promise<boolean>;
}

/** Stored digests as the clients use them: parseable ones only, no-geometry rows left out. */
function readTrackDigests(stored: ReadonlyMap<string, unknown>): Map<string, TrackDigest> {
  const digests = new Map<string, TrackDigest>();
  for (const [id, value] of stored) {
    const digest = parseTrackDigest(value);
    if (digest) digests.set(id, digest);
  }
  return digests;
}

export { sanitizeFileName };

/**
 * The one permit-area persistence shape used by both apps: interoperable GPX
 * boundary plus the topology the map needs to fill holes correctly.
 */
export function permitTrackInput(
  area: InaturArea,
  collectionId: string | null = null,
): { data: TrackData; input: NewTrack } {
  const name = inaturTrackName(area);
  const data: TrackData = { name, segments: inaturSegments(area), waypoints: [] };
  return {
    data,
    input: {
      name,
      gpx: buildGpx(data),
      stats: computeTrackStats(data) as unknown as Record<string, number>,
      collectionId,
      tags: ['iNatur permit'],
      area: {
        kind: 'area',
        source: 'inatur',
        sourceId: area.offerId,
        polygons: area.polygons,
        bbox: area.bbox,
      },
    },
  };
}

/**
 * Serializes the storage lifecycle: each open waits for every previous
 * instance's close to finish. Module-level because the underlying resource is
 * too — the web driver takes exclusive OPFS handles, so a remount (StrictMode,
 * platform change) must not race a new open against a still-closing
 * predecessor. Never left rejected, so one failed close cannot wedge the app.
 */
let storageCloseChain: Promise<unknown> = Promise.resolve();

/**
 * All user data (collections/places/tracks) as React state, with mutations
 * that write through to persistent storage and refresh — every change is
 * saved immediately (auto-save everywhere), there is no explicit save step.
 * Local data is authoritative — the server only syncs (ARCHITECTURE.md
 * rule 3).
 */
export function useUserData<TFile extends { name: string }>(
  platform: UserDataPlatform<TFile>,
): UserData<TFile> {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [errorReason, setErrorReason] = useState<StorageUnavailableReason | null>(null);
  // Bumping this re-runs the open effect: the user pressing Retry, or the
  // platform reporting that whoever held the database has let go. `manual`
  // separates the two — a press deserves the visible "loading" it asked for,
  // a background attempt must leave what the UI already says alone.
  const [attempt, setAttempt] = useState({ n: 0, manual: false });
  const statusRef = useRef(status);
  statusRef.current = status;
  const [writeError, setWriteError] = useState<string | null>(null);
  const [undoable, setUndoable] = useState<UndoableDelete | null>(null);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [places, setPlaces] = useState<PlaceRecord[]>([]);
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [storage, setStorage] = useState<AtlasStorage | null>(null);
  const storageRef = useRef<AtlasStorage | null>(null);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const transfer = platform.transfer ?? slicedTransfer;
  const [monitor] = useState(() => new TransferMonitor());
  // Newest last. The promise is what is kept, so a second request joins a parse under way.
  const trackDataCache = useRef(
    new Map<string, { version: number | undefined; data: Promise<TrackData | null> }>(),
  );
  const rememberTrack = useCallback(
    (id: string, version: number | undefined, data: Promise<TrackData | null>) => {
      const cache = trackDataCache.current;
      cache.delete(id);
      cache.set(id, { version, data });
      while (cache.size > TRACK_CACHE_SIZE) cache.delete(cache.keys().next().value!);
    },
    [],
  );
  const [trackDigests, setTrackDigests] = useState<ReadonlyMap<string, TrackDigest>>(
    () => new Map(),
  );
  const fillGeneration = useRef(0);

  const clearWriteError = useCallback(() => setWriteError(null), []);
  const clearUndoable = useCallback(() => setUndoable(null), []);
  // A rejected write means the change was NOT saved — surface it rather than
  // letting it look like a no-op (never *silently* lose user data).
  const reportWriteFailure = useCallback((action: string, err: unknown) => {
    console.error(`${action} failed`, err);
    setWriteError(
      tr('{action} failed — {reason}', {
        action: tr(action),
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  }, []);

  /**
   * Arm the undo for a delete. Deletions are immediate rather than
   * confirm()-gated — the snapshot storage hands back can re-create the record
   * under its original id, which is the friendlier trade (and the only one that
   * works on touch, where a modal confirm is a tap-through reflex).
   */
  const offerUndo = useCallback(
    (deleted: DeletedRecord | null, refresh: () => Promise<void>) => {
      if (!deleted) return;
      const name = typeof deleted.data['name'] === 'string' ? deleted.data['name'] : 'item';
      setUndoable({
        message: tr('Deleted "{name}"', { name }),
        undo: async () => {
          try {
            await storageRef.current?.restore(deleted);
            await refresh();
          } catch (err) {
            reportWriteFailure('Undoing the delete', err);
          }
          setUndoable(null);
        },
      });
    },
    [reportWriteFailure],
  );

  /**
   * Try again after a failure. Guarded on the error state because a reopen of
   * a working database would close it first — a stray call must not take the
   * app offline for a moment.
   */
  const retry = useCallback(() => {
    if (statusRef.current === 'error') setAttempt((a) => ({ n: a.n + 1, manual: true }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const waiting = new AbortController();
    let removeLifecycle: () => void = () => undefined;
    let pauseFinished: Promise<unknown> = Promise.resolve();
    let resuming = false;

    const showStorageError = (err: unknown): StorageUnavailableReason => {
      console.error('Persistent storage unavailable', err);
      const reason = storageUnavailableReason(err);
      setStorage(null);
      setError(err instanceof Error ? err.message : String(err));
      setErrorReason(reason);
      setStatus('error');
      return reason;
    };

    const loadStorageState = async (s: AtlasStorage): Promise<void> => {
      const [c, p, t, d] = await Promise.all([
        s.listCollections(),
        s.listPlaces(),
        s.listTracks(),
        s.listTrackDigests(),
      ]);
      if (cancelled) return;
      storageRef.current = s;
      setCollections(c);
      setPlaces(p);
      setTracks(t);
      setTrackDigests(readTrackDigests(d));
      setStorage(s);
      setError(null);
      setErrorReason(null);
      setStatus('ready');
    };

    const resumeStorage = (s: AtlasStorage): void => {
      if (cancelled || resuming) return;
      resuming = true;
      void (async () => {
        let waitAgain = false;
        try {
          // A synthetic or very quick pageshow can arrive before the worker
          // has answered pause. Reacquisition is strictly ordered behind it.
          await pauseFinished;
          await s.resume();
          if (!cancelled) await loadStorageState(s);
        } catch (err) {
          if (!cancelled) {
            const reason = showStorageError(err);
            waitAgain = reason === 'busy' && Boolean(platform.awaitAvailability);
          }
        } finally {
          resuming = false;
        }
        if (waitAgain && !cancelled) {
          platform.awaitAvailability!(waiting.signal).then(
            () => resumeStorage(s),
            () => undefined,
          );
        }
      })();
    };

    // Retrying in the background behind a stated error keeps the error stated:
    // flipping back to 'loading' on every attempt made the banner blink.
    if (attempt.manual || statusRef.current !== 'error') setStatus('loading');
    const opened = storageCloseChain.then(() => platform.openStorage());
    opened.then(
      async (s) => {
        if (cancelled) return;
        await loadStorageState(s);
        if (cancelled) return;
        removeLifecycle =
          platform.subscribeStorageLifecycle?.({
            pause: () => {
              if (cancelled) return;
              // Stop every app-level consumer immediately, then post the pause
              // request in this event turn. A React effect cleanup is too late
              // for a page the browser is about to freeze into its BFCache.
              storageRef.current = null;
              setStorage(null);
              setStatus('loading');
              pauseFinished = s.pause().catch((err: unknown) => {
                // resume() is still attempted: a failed pause may mean the VFS
                // remained active, in which case resume is safely a no-op.
                console.error('Pausing persistent storage failed', err);
              });
            },
            resume: () => resumeStorage(s),
          }) ?? (() => undefined);
      },
      (err: unknown) => {
        if (cancelled) return;
        const reason = showStorageError(err);
        // Somebody else has it: wait for them to let go and take over, rather
        // than making the user work out that a second tab is the problem.
        if (reason === 'busy' && platform.awaitAvailability) {
          platform.awaitAvailability(waiting.signal).then(
            () => {
              if (!cancelled) setAttempt((a) => ({ n: a.n + 1, manual: false }));
            },
            () => undefined,
          );
        }
      },
    );
    return () => {
      cancelled = true;
      waiting.abort();
      monitor.cancel();
      removeLifecycle();
      storageRef.current = null;
      // Close whatever this effect opened — even when the open resolves after
      // cleanup, the chained close still releases it (no leaked instance, no
      // dangling exclusive OPFS handles).
      storageCloseChain = opened
        .then(
          (s) => s.close(),
          () => undefined,
        )
        .catch(() => undefined);
    };
  }, [platform, attempt, monitor]);

  const refreshPlaces = useCallback(async () => {
    if (storageRef.current) setPlaces(await storageRef.current.listPlaces());
  }, []);
  const refreshTracks = useCallback(async () => {
    const s = storageRef.current;
    if (!s) return;
    const [t, d] = await Promise.all([s.listTracks(), s.listTrackDigests()]);
    setTracks(t);
    setTrackDigests(readTrackDigests(d));
  }, []);

  const fillTrackDigests = useCallback(
    (ids: readonly string[]) => {
      const generation = ++fillGeneration.current;
      const live = () => fillGeneration.current === generation;
      void (async () => {
        const s = storageRef.current;
        if (!s || ids.length === 0) return;
        try {
          const missing = new Map(
            (await s.listTracksWithoutDigest()).map((row) => [row.id, row.contentVersion]),
          );
          const computed = new Map<string, TrackDigest>();
          const flush = () => {
            if (computed.size === 0) return;
            const batch = new Map(computed);
            computed.clear();
            setTrackDigests((current) => new Map([...current, ...batch]));
          };
          let lastFlush = Date.now();
          for (const id of ids) {
            if (!live()) break;
            const version = missing.get(id);
            if (version === undefined) continue;
            const gpx = await s.getTrackGpx(id);
            if (gpx === null) continue;
            const digest = await transfer.run({ kind: 'track-summary', gpx }).then(
              (summary) => summary.digest,
              () => null,
            );
            if ((await s.setTrackDigest(id, version, digest)) && digest) computed.set(id, digest);
            // A batch per ~quarter second: rows fill in visibly without a render per track.
            if (Date.now() - lastFlush > 250) {
              flush();
              lastFlush = Date.now();
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          // Flushed even when superseded: what was computed is cached already, and the newer
          // fill skips it as done, so only this pass can put it in state.
          flush();
        } catch (err) {
          // A cache that failed to fill only costs thumbnails; the list itself is unaffected.
          console.error('Filling track digests failed', err);
        }
      })();
      return () => {
        if (live()) fillGeneration.current++;
      };
    },
    [transfer],
  );
  const refreshCollections = useCallback(async () => {
    if (storageRef.current) setCollections(await storageRef.current.listCollections());
  }, []);
  const refreshAll = useCallback(async () => {
    await Promise.all([refreshCollections(), refreshPlaces(), refreshTracks()]);
  }, [refreshCollections, refreshPlaces, refreshTracks]);

  const savePlace = useCallback(
    async (input: NewPlace) => {
      const s = storageRef.current;
      if (!s) return null;
      try {
        const place = await s.createPlace(input);
        await refreshPlaces();
        return place;
      } catch (err) {
        reportWriteFailure('Saving place', err);
        return null;
      }
    },
    [refreshPlaces, reportWriteFailure],
  );

  const updatePlace = useCallback(
    async (id: string, patch: PlacePatch) => {
      try {
        await storageRef.current?.updatePlace(id, patch);
        await refreshPlaces();
      } catch (err) {
        reportWriteFailure('Updating place', err);
      }
    },
    [refreshPlaces, reportWriteFailure],
  );

  const deletePlace = useCallback(
    async (id: string) => {
      try {
        const deleted = (await storageRef.current?.deletePlace(id)) ?? null;
        await refreshPlaces();
        offerUndo(deleted, refreshPlaces);
      } catch (err) {
        reportWriteFailure('Deleting place', err);
      }
    },
    [refreshPlaces, reportWriteFailure, offerUndo],
  );

  const reorderPlaces = useCallback(
    async (orderedIds: string[]) => {
      try {
        await storageRef.current?.reorderPlaces(orderedIds);
        await refreshPlaces();
      } catch (err) {
        reportWriteFailure('Reordering places', err);
      }
    },
    [refreshPlaces, reportWriteFailure],
  );

  const reorderCollections = useCallback(
    async (orderedIds: string[]) => {
      try {
        await storageRef.current?.reorderCollections(orderedIds);
        await refreshCollections();
      } catch (err) {
        reportWriteFailure('Reordering folders', err);
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const arrangeCollectionItem = useCallback(
    async (
      drag: CollectionDragItem,
      target: CollectionDragItem,
      zone: CollectionDropZone,
    ): Promise<void> => {
      const s = storageRef.current;
      if (!s) return;
      const operations = resolveCollectionDrop({ collections, places, drag, target, zone });
      if (operations.length === 0) return;
      try {
        for (const operation of operations) {
          switch (operation.type) {
            case 'move-place':
              await s.updatePlace(operation.id, { collectionId: operation.collectionId });
              break;
            case 'move-folder':
              await s.moveCollection(operation.id, operation.parentId);
              break;
            case 'reorder-places':
              await s.reorderPlaces(operation.orderedIds);
              break;
            case 'reorder-folders':
              await s.reorderCollections(operation.orderedIds);
              break;
          }
        }
        await Promise.all([refreshCollections(), refreshPlaces()]);
      } catch (err) {
        reportWriteFailure('Arranging collections', err);
      }
    },
    [collections, places, refreshCollections, refreshPlaces, reportWriteFailure],
  );

  const importFiles = useCallback(
    async (files: TFile[], options: ImportOptions = {}): Promise<ImportResult> => {
      const s = storageRef.current;
      const result: ImportResult = {
        tracks: [],
        places: [],
        errors: [],
        restored: null,
        cancelled: false,
      };
      if (!s) return result;
      const signal = monitor.begin('import', 'Reading files');
      if (!signal) {
        result.errors.push(tr('Another import or export is still running'));
        return result;
      }
      const limits = platform.transferLimits ?? DEFAULT_LIMITS;

      // A requested folder is created with the first records filed in it. Backups restore
      // their own hierarchy and are never rewritten into it.
      const folderName = options.newCollection?.name.trim();
      let newCollection = folderName
        ? { name: folderName, parentId: options.newCollection?.parentId ?? null }
        : undefined;
      let collectionId = options.newCollection ? null : (options.collectionId ?? null);

      const emptyGroup = () => ({
        names: [] as string[],
        tracks: [] as NewTrack[],
        places: [] as NewPlace[],
        chars: 0,
      });
      let group = emptyGroup();
      const saveGroup = async (): Promise<void> => {
        const { names, tracks: newTracks, places: newPlaces } = group;
        group = emptyGroup();
        if (names.length === 0) return;
        if (signal.aborted) throw abortError();
        monitor.update({ label: tr('Saving'), cancellable: false });
        try {
          const saved = await s.importRecords({
            tracks: newTracks.map((track) => ({ ...track, collectionId })),
            places: newPlaces.map((place) => ({ ...place, collectionId })),
            newCollection,
          });
          if (saved.collection) {
            collectionId = saved.collection.id;
            newCollection = undefined;
          }
          result.tracks = result.tracks.concat(saved.tracks);
          result.places = result.places.concat(saved.places);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          for (const name of names)
            result.errors.push(tr('{name}: could not be saved — {reason}', { name, reason }));
        }
        monitor.update({ cancellable: true });
      };

      try {
        for (const [index, file] of files.entries()) {
          const { name } = file;
          const progress = (fraction: number) =>
            monitor.update({
              label:
                files.length > 1
                  ? tr('{index} of {count} · {name}', {
                      index: index + 1,
                      count: files.length,
                      name,
                    })
                  : name,
              fraction: (index + fraction) / files.length,
            });
          try {
            progress(0);
            const content = await platform.readFile(file, limits.fileBytes);
            const contents = await transfer.run(
              { kind: 'read-file', name, content, expandedBytes: limits.expandedBytes },
              { signal, onProgress: progress },
            );
            if (contents.kind === 'backup') {
              if (signal.aborted) throw abortError();
              monitor.update({ label: tr('Restoring backup'), cancellable: false });
              result.restored = addSummary(result.restored, await s.importAll(contents.dump));
              monitor.update({ cancellable: true });
              continue;
            }
            group.names.push(name);
            if (contents.track) {
              group.tracks.push(contents.track);
              group.chars += contents.track.gpx.length;
            }
            group.places = group.places.concat(contents.places);
          } catch (err) {
            if (isAbortError(err)) throw err;
            result.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
          }
          if (group.chars >= SAVE_GROUP_CHARS) await saveGroup();
        }
        await saveGroup();
      } catch (err) {
        if (!isAbortError(err)) throw err;
        result.cancelled = true;
      } finally {
        monitor.end();
      }
      // A restore also brings folders (and settings) in, so refresh all three.
      await refreshAll();
      return result;
    },
    [platform, transfer, monitor, refreshAll],
  );

  const saveTrack = useCallback(
    async (
      data: TrackData,
      name: string,
      collectionId: string | null = null,
      metadata?: SavedRouteMetadata,
    ): Promise<TrackRecord | null> => {
      const s = storageRef.current;
      if (!s) return null;
      try {
        const routeMetadata = plannedRouteMetadata(metadata);
        const savedName = name.trim() || data.name?.trim() || tr('Planned route');
        const track = await s.createTrack({
          name: savedName,
          gpx: buildGpx({ ...data, name: savedName }),
          stats: { ...computeTrackStats(data), ...routeMetadata.stats } as unknown as Record<
            string,
            number
          >,
          tags: routeMetadata.tags,
          collectionId,
        });
        rememberTrack(track.id, track.contentVersion, Promise.resolve(data));
        await refreshTracks();
        return track;
      } catch (err) {
        reportWriteFailure('Saving route', err);
        return null;
      }
    },
    [refreshTracks, rememberTrack, reportWriteFailure],
  );

  const savePermitArea = useCallback(
    async (area: InaturArea, collectionId: string | null = null): Promise<TrackRecord | null> => {
      const s = storageRef.current;
      if (!s) return null;
      try {
        const { data, input } = permitTrackInput(area, collectionId);
        const track = await s.createTrack(input);
        rememberTrack(track.id, track.contentVersion, Promise.resolve(data));
        await refreshTracks();
        return track;
      } catch (err) {
        reportWriteFailure('Saving permit area', err);
        return null;
      }
    },
    [refreshTracks, rememberTrack, reportWriteFailure],
  );

  const updateTrack = useCallback(
    async (id: string, patch: TrackPatch) => {
      try {
        await storageRef.current?.updateTrack(id, patch);
        await refreshTracks();
      } catch (err) {
        reportWriteFailure('Updating track', err);
      }
    },
    [refreshTracks, reportWriteFailure],
  );

  const deleteTrack = useCallback(
    async (id: string) => {
      try {
        const deleted = (await storageRef.current?.deleteTrack(id)) ?? null;
        trackDataCache.current.delete(id);
        await refreshTracks();
        // Undoing re-reads the GPX from storage, so the dropped cache entry
        // costs one parse, not the track.
        offerUndo(deleted, refreshTracks);
      } catch (err) {
        reportWriteFailure('Deleting track', err);
      }
    },
    [refreshTracks, reportWriteFailure, offerUndo],
  );

  const getTrackData = useCallback(
    (id: string): Promise<TrackData | null> => {
      const version = tracksRef.current.find((track) => track.id === id)?.contentVersion;
      const cached = trackDataCache.current.get(id);
      if (cached && (version === undefined || cached.version === version)) {
        rememberTrack(id, cached.version, cached.data);
        return cached.data;
      }
      const data = (async () => {
        const gpx = await storageRef.current?.getTrackGpx(id);
        return gpx ? transfer.run({ kind: 'track-data', gpx }) : null;
      })().catch((err: unknown) => {
        console.error('Failed to parse stored track', id, err);
        return null;
      });
      rememberTrack(id, version, data);
      // A read that found nothing (storage was closing, say) is tried again next time.
      void data.then((found) => {
        if (!found && trackDataCache.current.get(id)?.data === data)
          trackDataCache.current.delete(id);
      });
      return data;
    },
    [transfer, rememberTrack],
  );

  const summarizeGpx = useCallback(
    (gpx: string) => transfer.run({ kind: 'track-summary', gpx }),
    [transfer],
  );

  const exportTrack = useCallback(
    async (id: string, format: 'gpx' | 'kml') => {
      const s = storageRef.current;
      if (!s) return;
      const track = (await s.listTracks()).find((t) => t.id === id);
      const gpx = await s.getTrackGpx(id);
      if (!track || !gpx) return;
      const body = format === 'gpx' ? gpx : await transfer.run({ kind: 'track-kml', gpx });
      const mime =
        format === 'gpx' ? 'application/gpx+xml' : 'application/vnd.google-earth.kml+xml';
      await platform.saveTextFile(`${sanitizeFileName(track.name)}.${format}`, body, mime);
    },
    [platform, transfer],
  );

  const createCollection = useCallback(
    async (name: string, parentId: string | null = null) => {
      try {
        const collection = (await storageRef.current?.createCollection(name, parentId)) ?? null;
        await refreshCollections();
        return collection;
      } catch (err) {
        reportWriteFailure('Creating folder', err);
        return null;
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const renameCollection = useCallback(
    async (id: string, name: string) => {
      try {
        await storageRef.current?.renameCollection(id, name);
        await refreshCollections();
      } catch (err) {
        reportWriteFailure('Renaming folder', err);
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const moveCollection = useCallback(
    async (id: string, parentId: string | null) => {
      try {
        await storageRef.current?.moveCollection(id, parentId);
        await refreshCollections();
      } catch (err) {
        reportWriteFailure('Moving collection', err);
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const setCollectionVisible = useCallback(
    async (id: string, visible: boolean) => {
      try {
        await storageRef.current?.setCollectionVisible(id, visible);
        await refreshCollections();
      } catch (err) {
        reportWriteFailure('Updating folder', err);
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const setCollectionIcon = useCallback(
    async (id: string, icon: LucideIconId | null) => {
      try {
        await storageRef.current?.updateCollection(id, { icon });
        await refreshCollections();
      } catch (err) {
        reportWriteFailure('Updating folder', err);
      }
    },
    [refreshCollections, reportWriteFailure],
  );

  const deleteCollection = useCallback(
    async (id: string) => {
      try {
        const deleted = (await storageRef.current?.deleteCollection(id)) ?? null;
        await refreshAll();
        // Undo also re-parents the contents the delete moved up a level, so
        // places and tracks have to be reloaded too.
        offerUndo(deleted, refreshAll);
      } catch (err) {
        reportWriteFailure('Deleting folder', err);
      }
    },
    [refreshAll, reportWriteFailure, offerUndo],
  );

  const setAllVisible = useCallback(
    async (visible: boolean) => {
      const s = storageRef.current;
      if (!s) return;
      try {
        // Tracks are in the list this button sits above — on both clients now —
        // so "Hide all" that left every track drawn was answering a different
        // question from the one the user asked.
        const [ps, ts, cs] = await Promise.all([
          s.listPlaces(),
          s.listTracks(),
          s.listCollections(),
        ]);
        // Only flip rows that differ, so we don't churn updated_at (and the sync
        // outbox) for records already in the wanted state.
        await Promise.all([
          ...ps.filter((p) => p.visible !== visible).map((p) => s.updatePlace(p.id, { visible })),
          ...ts.filter((t) => t.visible !== visible).map((t) => s.updateTrack(t.id, { visible })),
          ...cs
            .filter((c) => c.visible !== visible)
            .map((c) => s.setCollectionVisible(c.id, visible)),
        ]);
        await Promise.all([refreshPlaces(), refreshTracks(), refreshCollections()]);
      } catch (err) {
        reportWriteFailure('Updating visibility', err);
      }
    },
    [refreshPlaces, refreshTracks, refreshCollections, reportWriteFailure],
  );

  const changeTrackVisibility = useCallback(
    async (ids: readonly string[], others: 'hide' | 'keep', visible = true) => {
      const s = storageRef.current;
      if (!s) return;
      try {
        const wanted = new Set(ids);
        const [tracks, folders] = await Promise.all([s.listTracks(), s.listCollections()]);
        const byId = new Map(folders.map((folder) => [folder.id, folder]));
        const parents = new Set<string>();
        for (const track of tracks) {
          if (!visible || !wanted.has(track.id)) continue;
          let id = track.collectionId;
          while (id && !parents.has(id)) {
            parents.add(id);
            id = byId.get(id)?.parentId ?? null;
          }
        }
        const target = (id: string): boolean | null =>
          wanted.has(id) ? visible : others === 'hide' ? false : null;
        await Promise.all([
          ...tracks
            .filter((track) => {
              const next = target(track.id);
              return next !== null && track.visible !== next;
            })
            .map((track) => s.updateTrack(track.id, { visible: target(track.id)! })),
          ...folders
            .filter((folder) => parents.has(folder.id) && !folder.visible)
            .map((folder) => s.setCollectionVisible(folder.id, true)),
        ]);
        await Promise.all([refreshTracks(), refreshCollections()]);
      } catch (err) {
        reportWriteFailure('Updating track visibility', err);
      }
    },
    [refreshTracks, refreshCollections, reportWriteFailure],
  );
  const showOnlyTracks = useCallback(
    (ids: readonly string[]) => changeTrackVisibility(ids, 'hide'),
    [changeTrackVisibility],
  );
  const setTracksVisible = useCallback(
    (ids: readonly string[], visible: boolean) => changeTrackVisibility(ids, 'keep', visible),
    [changeTrackVisibility],
  );

  const exportAll = useCallback(async () => {
    const s = storageRef.current;
    if (!s) return;
    const signal = monitor.begin('export', 'Preparing backup');
    if (!signal) return;
    const control = { signal, onProgress: (fraction: number) => monitor.update({ fraction }) };
    try {
      const dump = await s.exportAll();
      const name = `atlas-export-${fmtIsoDay(Date.now())}`;
      if (platform.saveZipFile) {
        const zip = await transfer.run({ kind: 'backup-zip', dump }, control);
        await platform.saveZipFile(`${name}.zip`, zip);
      } else {
        const json = await transfer.run({ kind: 'backup-json', dump }, control);
        await platform.saveTextFile(`${name}.json`, json, 'application/json');
      }
    } catch (err) {
      if (!isAbortError(err)) reportWriteFailure('Exporting', err);
    } finally {
      monitor.end();
    }
  }, [platform, transfer, monitor, reportWriteFailure]);

  const getSetting = useCallback(
    (key: string) => storageRef.current?.getSetting(key) ?? Promise.resolve(null),
    [],
  );

  const setSetting = useCallback(
    async (key: string, value: string) => {
      const storage = storageRef.current;
      // No storage at all is the known, already-visible state (the OPFS
      // single-tab lock, a browser with no persistence): the UI says so through
      // `status`, and reporting every preference write against it would bury
      // that one message under a hundred. Still `false` — it did not save.
      if (!storage) return false;
      try {
        await storage.setSetting(key, value);
        return true;
      } catch (err) {
        reportWriteFailure('Saving setting', err);
        return false;
      }
    },
    [reportWriteFailure],
  );

  return {
    status,
    error,
    errorReason,
    retry,
    writeError,
    clearWriteError,
    undoable,
    clearUndoable,
    collections,
    places,
    tracks,
    storage: status === 'ready' ? storage : null,
    refreshAll,
    savePlace,
    updatePlace,
    deletePlace,
    reorderPlaces,
    reorderCollections,
    arrangeCollectionItem,
    importFiles,
    transfer: monitor,
    saveTrack,
    savePermitArea,
    updateTrack,
    deleteTrack,
    getTrackData,
    summarizeGpx,
    trackDigests,
    fillTrackDigests,
    exportTrack,
    createCollection,
    renameCollection,
    moveCollection,
    setCollectionVisible,
    setCollectionIcon,
    deleteCollection,
    setAllVisible,
    showOnlyTracks,
    setTracksVisible,
    exportAll,
    getSetting,
    setSetting,
  };
}

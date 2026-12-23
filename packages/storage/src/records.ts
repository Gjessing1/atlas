import type { PlaceStand } from '@atlas/core';

/** A folder for organizing places and tracks; collections may nest via parentId. */
export interface CollectionRecord {
  id: string;
  name: string;
  parentId: string | null;
  /** A Lucide icon id (see @atlas/core LUCIDE_ICONS), or null for the plain folder. */
  icon: string | null;
  /** Whether this folder (and its places) is drawn on the map; hides its subtree when off. */
  visible: boolean;
  /** Manual list position (drag-and-drop); lists sort by this, then name. */
  sortIndex: number;
  createdAt: number;
  updatedAt: number;
}

/** A saved place: favorite, named pin, saved search result. */
export interface PlaceRecord {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Human-readable postal/street address, when known. */
  address: string;
  /**
   * What kind of place this is ("Restaurant · Fast food", "Viewpoint"), as the card showed it
   * when the place was saved; '' when nothing said (a dropped pin). A synced field, not a line
   * in `notes`, so lists can show it without guessing which line of prose it is.
   */
  category: string;
  collectionId: string | null;
  notes: string;
  tags: string[];
  /** The pin's icon: a Lucide id, or an emoji on older places (see @atlas/core storedIcon). */
  icon: string;
  /** Marker colour as a hex string (see @atlas/core PLACE_COLORS). */
  color: string;
  /** Whether the pin is drawn on the map (its folder may still hide it — see @atlas/core placeIsVisible). */
  visible: boolean;
  /** Manual list position (drag-and-drop); lists sort by this, then name. */
  sortIndex: number;
  /**
   * The hunting stand this place was saved *as*, when it came from the Fish &
   * Hunt shortlist. Same precedent as `TrackRecord.area`: a typed payload on the
   * record, so the plan syncs through the ordinary LWW row and survives offline
   * instead of being prose in `notes` that only the editor ever renders.
   */
  stand: PlaceStand | null;
  createdAt: number;
  updatedAt: number;
}

/** A saved track's metadata; the GPX body is fetched separately (it can be large). */
export interface TrackAreaOverlay {
  /** Filled-area overlays are still backed by GPX for interoperable export. */
  kind: 'area';
  /** Where the authoritative boundary came from. */
  source: 'inatur';
  /** iNatur offer id, so the saved item remains traceable to the permit. */
  sourceId: string;
  /** Polygon → ring → [lng,lat], with holes retained after the exterior ring. */
  polygons: [number, number][][][];
  /** [west,south,east,north], used to frame the saved area without parsing GPX. */
  bbox: [number, number, number, number];
}

export interface TrackRecord {
  id: string;
  name: string;
  /** Cached summary statistics (structurally @atlas/gpx's TrackStats; storage stays format-agnostic). */
  stats: Record<string, number>;
  collectionId: string | null;
  notes: string;
  tags: string[];
  /** Whether the track is currently drawn on the map. */
  visible: boolean;
  /**
   * Optional filled geometry for an area-shaped record. The GPX remains the
   * exportable boundary; this topology is what lets the map preserve holes.
   */
  area: TrackAreaOverlay | null;
  /**
   * Changes only when the GPX does, unlike `updatedAt`: the key for anything cached from the
   * parsed file. Device-local; neither synced nor exported.
   */
  contentVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface NewPlace {
  name: string;
  lat: number;
  lng: number;
  address?: string;
  category?: string;
  collectionId?: string | null;
  notes?: string;
  tags?: string[];
  icon?: string;
  color?: string;
  /** Set when this pin is a planned hunting stand rather than an ordinary place. */
  stand?: PlaceStand | null;
}

export interface NewTrack {
  name: string;
  /** Canonical GPX 1.1 document for the track (rule: everything exportable). */
  gpx: string;
  stats?: Record<string, number>;
  collectionId?: string | null;
  notes?: string;
  tags?: string[];
  /** Filled overlay geometry when this GPX represents an area rather than a path. */
  area?: TrackAreaOverlay | null;
  /** The digest of this GPX when the caller already has it (see `setTrackDigest`). */
  digest?: unknown;
}

/** Records from picked files, saved together (see AtlasStorage.importRecords). */
export interface ImportRecords {
  tracks: NewTrack[];
  places: NewPlace[];
  /** A folder to create for them; every record is filed in it. */
  newCollection?: { name: string; parentId: string | null };
}

export interface ImportedRecords {
  tracks: TrackRecord[];
  places: PlaceRecord[];
  collection: CollectionRecord | null;
}

export interface PlacePatch {
  name?: string;
  lat?: number;
  lng?: number;
  address?: string;
  category?: string;
  collectionId?: string | null;
  notes?: string;
  tags?: string[];
  icon?: string;
  color?: string;
  visible?: boolean;
  sortIndex?: number;
}

/** Editable fields of a folder (name via renameCollection; the rest here). */
export interface CollectionPatch {
  parentId?: string | null;
  icon?: string | null;
  visible?: boolean;
  sortIndex?: number;
}

export interface TrackPatch {
  name?: string;
  collectionId?: string | null;
  notes?: string;
  tags?: string[];
  visible?: boolean;
}

/** The record kinds that sync between devices via the server. */
export type SyncEntity = 'collection' | 'place' | 'track' | 'setting';

/**
 * How much of a record an outbox upsert needs to send. Track metadata can be
 * merged into the server's existing full payload without carrying the GPX
 * document again; every create/bootstrap/restore remains a full snapshot.
 */
export type SyncPayloadScope = 'full' | 'track-metadata';

/**
 * A pending local mutation awaiting push. One entry per record — last-write-wins
 * means only the latest state matters, so newer mutations overwrite older entries.
 */
export interface OutboxEntry {
  entity: SyncEntity;
  /** Record id, or the settings key for entity 'setting'. */
  id: string;
  op: 'upsert' | 'delete';
  updatedAt: number;
  scope: SyncPayloadScope;
}

/**
 * One record state travelling through sync, in either direction.
 * `data` normally holds the full record payload (minus id/updatedAt); null for
 * deletes. A track metadata edit sets `partial`, omits only `gpx`, and is
 * materialized into a full record by the server before it is stored or pulled.
 */
export interface SyncChange {
  entity: SyncEntity;
  id: string;
  updatedAt: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  partial?: boolean;
}

/**
 * What a delete removed, in the shape needed to put it back (undo). `data` is
 * the same payload `readSyncRecord` produces, so restoring reuses the sync
 * upsert path. Deleting a folder moves its contents up a level rather than
 * deleting them, so a folder's snapshot also lists the children to re-parent.
 */
export interface DeletedRecord {
  entity: SyncEntity;
  id: string;
  data: Record<string, unknown>;
  movedChildren?: { entity: SyncEntity; id: string }[];
}

/** A track in a dump: its record with the GPX, less what only this device can use. */
export type ExportedTrack = Omit<TrackRecord, 'contentVersion'> & { gpx: string };

/** Complete dump of user data, for export-all / backup. */
export interface ExportedData {
  exportedAt: number;
  collections: CollectionRecord[];
  places: PlaceRecord[];
  tracks: ExportedTrack[];
  settings: Record<string, string>;
}

/** What an import merged in, per entity (see AtlasStorage.importAll). */
export interface ImportSummary {
  collections: { imported: number; skipped: number };
  places: { imported: number; skipped: number };
  tracks: { imported: number; skipped: number };
  settings: { imported: number; skipped: number };
}

/**
 * Read an untrusted parsed-JSON value as an export dump. Returns null when the
 * file is not an Atlas export at all; individual records that are unusable
 * (missing id, non-finite coordinates) are dropped rather than failing the whole
 * restore — a backup with one bad row should still give the user back the rest.
 *
 * Field-level defaults are deliberately absent here: `importAll` feeds these
 * payloads through the same normalisation the sync-pull path uses, so an export
 * written by an older version reads exactly like an older peer's change.
 */
export function parseExportedData(input: unknown): ExportedData | null {
  if (typeof input !== 'object' || input === null) return null;
  const raw = input as Record<string, unknown>;
  // The one required marker: every dump carries these four keys.
  const listOf = (key: string): unknown[] | null =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : null;
  const collections = listOf('collections');
  const places = listOf('places');
  const tracks = listOf('tracks');
  if (!collections || !places || !tracks) return null;

  const withId = (v: unknown): Record<string, unknown> | null => {
    if (typeof v !== 'object' || v === null) return null;
    const r = v as Record<string, unknown>;
    return typeof r['id'] === 'string' && r['id'] !== '' ? r : null;
  };
  const settings: Record<string, string> = {};
  const rawSettings = raw['settings'];
  if (typeof rawSettings === 'object' && rawSettings !== null) {
    for (const [k, v] of Object.entries(rawSettings as Record<string, unknown>)) {
      if (typeof v === 'string') settings[k] = v;
    }
  }
  return {
    exportedAt: typeof raw['exportedAt'] === 'number' ? raw['exportedAt'] : Date.now(),
    collections: collections.map(withId).filter((r) => r !== null) as unknown as CollectionRecord[],
    // A place with no usable position cannot be put on a map — drop it.
    places: places
      .map(withId)
      .filter(
        (r) => r !== null && Number.isFinite(r['lat']) && Number.isFinite(r['lng']),
      ) as unknown as PlaceRecord[],
    tracks: tracks
      .map(withId)
      .filter((r) => r !== null && typeof r['gpx'] === 'string') as unknown as ExportedTrack[],
    settings,
  };
}

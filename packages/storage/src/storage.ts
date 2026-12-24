import {
  DEFAULT_PLACE_COLOR,
  DEFAULT_PLACE_ICON,
  LEGACY_PLACE_ICON,
  LOCAL_SETTING_PREFIX,
  parsePlaceStand,
  readSetting,
  settingScopeOf,
  type PlaceStand,
  type SettingDefinition,
  tr,
} from '@atlas/core';

import type { SqlDriver, SqlRow, SqlStatement, SqlValue } from './driver.js';
import { migrate } from './migrations.js';
import type {
  CollectionPatch,
  CollectionRecord,
  DeletedRecord,
  ExportedData,
  ImportedRecords,
  ImportRecords,
  ImportSummary,
  NewPlace,
  NewTrack,
  OutboxEntry,
  PlacePatch,
  PlaceRecord,
  SyncChange,
  SyncEntity,
  SyncPayloadScope,
  TrackAreaOverlay,
  TrackPatch,
  TrackRecord,
} from './records.js';

/**
 * Settings whose keys start with this prefix stay on this device — they are
 * never enqueued for sync (used e.g. for the sync cursor itself).
 *
 * Defined in `@atlas/core` and re-exported here, where every existing importer
 * already looks for it. One constant rather than two: a typed
 * `SettingDefinition` checks its key against the same string this file tests
 * `startsWith` on, so "declared local" and "treated as local" cannot drift.
 */
export { LOCAL_SETTING_PREFIX };

/**
 * The LWW timestamp to import a dumped record under. Hand-edited or
 * older-format dumps may carry no usable updated_at; falling back to createdAt
 * (then to 0) keeps such a record importable while making sure it can never
 * out-rank a real local edit.
 */
function stampOf(updatedAt: unknown, createdAt: unknown): number {
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt)) return updatedAt;
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) return createdAt;
  return 0;
}

function parseTags(value: SqlValue | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseStats(value: SqlValue | undefined): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * A stored stand payload, validated on the way out (`@atlas/core` owns the
 * shape). A malformed value reads as "no stand" rather than throwing: this row
 * may have been written by a newer build or arrived over sync, and one bad
 * payload must not make the whole place list unreadable.
 */
function parsePlaceStandColumn(value: SqlValue | undefined): PlaceStand | null {
  if (value == null || value === '') return null;
  try {
    return parsePlaceStand(JSON.parse(String(value)));
  } catch {
    return null;
  }
}

/** The column value for a stand arriving over sync or from a dump: valid, or NULL. */
function standJson(value: unknown): string | null {
  const stand = parsePlaceStand(value);
  return stand ? JSON.stringify(stand) : null;
}

function parseTrackArea(value: SqlValue | undefined): TrackAreaOverlay | null {
  if (value == null || value === '') return null;
  try {
    const parsed = JSON.parse(String(value)) as Partial<TrackAreaOverlay>;
    const coordinate = (point: unknown): point is [number, number] =>
      Array.isArray(point) &&
      point.length === 2 &&
      typeof point[0] === 'number' &&
      typeof point[1] === 'number' &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1]);
    const polygonsOk =
      Array.isArray(parsed.polygons) &&
      parsed.polygons.every(
        (polygon) =>
          Array.isArray(polygon) &&
          polygon.length > 0 &&
          polygon.every(
            (ring) =>
              Array.isArray(ring) && ring.length >= 3 && ring.every((point) => coordinate(point)),
          ),
      );
    const bboxOk =
      Array.isArray(parsed.bbox) &&
      parsed.bbox.length === 4 &&
      parsed.bbox.every((n) => typeof n === 'number' && Number.isFinite(n));
    if (
      parsed.kind !== 'area' ||
      parsed.source !== 'inatur' ||
      typeof parsed.sourceId !== 'string' ||
      !parsed.sourceId ||
      !polygonsOk ||
      !bboxOk
    ) {
      return null;
    }
    return parsed as TrackAreaOverlay;
  } catch {
    return null;
  }
}

function rowToCollection(r: SqlRow): CollectionRecord {
  return {
    id: String(r['id']),
    name: String(r['name']),
    parentId: r['parent_id'] === null ? null : String(r['parent_id']),
    icon: r['icon'] == null ? null : String(r['icon']),
    visible: r['visible'] == null ? true : Number(r['visible']) !== 0,
    sortIndex: r['sort_index'] == null ? 0 : Number(r['sort_index']),
    createdAt: Number(r['created_at']),
    updatedAt: Number(r['updated_at']),
  };
}

function rowToPlace(r: SqlRow): PlaceRecord {
  return {
    id: String(r['id']),
    name: String(r['name']),
    lat: Number(r['lat']),
    lng: Number(r['lng']),
    address: r['address'] == null ? '' : String(r['address']),
    category: r['category'] == null ? '' : String(r['category']),
    collectionId: r['collection_id'] === null ? null : String(r['collection_id']),
    notes: String(r['notes']),
    tags: parseTags(r['tags']),
    icon: r['icon'] == null ? LEGACY_PLACE_ICON : String(r['icon']),
    color: r['color'] == null ? DEFAULT_PLACE_COLOR : String(r['color']),
    visible: r['visible'] == null ? true : Number(r['visible']) !== 0,
    sortIndex: r['sort_index'] == null ? 0 : Number(r['sort_index']),
    stand: parsePlaceStandColumn(r['stand']),
    createdAt: Number(r['created_at']),
    updatedAt: Number(r['updated_at']),
  };
}

function rowToTrack(r: SqlRow): TrackRecord {
  return {
    id: String(r['id']),
    name: String(r['name']),
    stats: parseStats(r['stats']),
    collectionId: r['collection_id'] === null ? null : String(r['collection_id']),
    notes: String(r['notes']),
    tags: parseTags(r['tags']),
    visible: Number(r['visible']) !== 0,
    area: parseTrackArea(r['area']),
    contentVersion: Number(r['content_version']),
    createdAt: Number(r['created_at']),
    updatedAt: Number(r['updated_at']),
  };
}

const TRACK_COLUMNS =
  'id, name, stats, collection_id, notes, tags, visible, area, content_version, created_at, updated_at';

/** A record about to be written, with the statements that write it. */
interface Created<T> {
  record: T;
  statements: SqlStatement[];
}

/**
 * The user-data repository: collections (folders), places (favorites/pins),
 * tracks (GPX), and settings. All writes stamp `updated_at` for the
 * last-write-wins sync. Async throughout — the web driver crosses a worker
 * boundary. Every mutation commits its authoritative rows *and* their outbox
 * entries in one driver batch, so an interruption can never strand data that
 * silently fails to sync, or stop a multi-row operation halfway.
 */
export class AtlasStorage {
  /**
   * Highest LWW stamp this instance has issued or observed. Backs `tick()`,
   * the monotonic hybrid clock all mutations stamp `updated_at` from: raw
   * `Date.now()` would let a device whose clock stepped backwards issue edits
   * that lose to its own earlier ones, and a device whose clock lags another
   * device issue edits that lose to remote state it has already seen.
   */
  private lastVersion = 0;

  constructor(private readonly driver: SqlDriver) {}

  /** Run pending migrations; call once before anything else. */
  async init(): Promise<void> {
    await migrate(this.driver);
    // Seed the clock from everything stored: covers stamps issued before a
    // restart (in-memory state is gone) and remote stamps applied earlier.
    // The outbox is included because a pending delete's stamp lives only there.
    for (const table of ['collections', 'places', 'tracks', 'settings', 'outbox']) {
      const rows = await this.driver.query(`SELECT MAX(updated_at) AS m FROM ${table}`);
      const max = Number(rows[0]?.['m'] ?? 0);
      if (Number.isFinite(max) && max > this.lastVersion) this.lastVersion = max;
    }
  }

  /**
   * Issue the next LWW stamp: wall clock when it is ahead, else one past the
   * highest stamp seen. Every local mutation must outrank whatever state this
   * device has stored or observed, whatever the wall clock claims. (The server
   * clamps stamps that claim to be implausibly far in the future, bounding how
   * far one broken clock can drag this forward — see @atlas/sync.)
   */
  private tick(): number {
    const v = Math.max(Date.now(), this.lastVersion + 1);
    this.lastVersion = v;
    return v;
  }

  /**
   * Release the underlying database (web: closes the worker's SQLite handle,
   * freeing the exclusive OPFS locks, then terminates the worker). The
   * instance is unusable afterwards.
   */
  async close(): Promise<void> {
    await this.driver.close?.();
  }

  /**
   * Temporarily relinquish a platform's exclusive database resources while
   * keeping this repository instance resumable. A no-op on drivers such as
   * Android and node SQLite that have no cross-page ownership constraint.
   */
  async pause(): Promise<void> {
    await this.driver.pause?.();
  }

  /** Reacquire resources released by pause(). */
  async resume(): Promise<void> {
    await this.driver.resume?.();
  }

  // ---- collections ----

  async listCollections(): Promise<CollectionRecord[]> {
    const rows = await this.driver.query('SELECT * FROM collections ORDER BY sort_index, name');
    return rows.map(rowToCollection);
  }

  async createCollection(name: string, parentId: string | null = null): Promise<CollectionRecord> {
    const { record, statements } = this.newCollection(name, parentId);
    await this.driver.batch(statements);
    return record;
  }

  private newCollection(name: string, parentId: string | null): Created<CollectionRecord> {
    const now = this.tick();
    const record: CollectionRecord = {
      id: crypto.randomUUID(),
      name,
      parentId,
      icon: null,
      visible: true,
      // created_at dwarfs the renumbered ranks (1..n), so new rows list last.
      sortIndex: now,
      createdAt: now,
      updatedAt: now,
    };
    const statements = [
      {
        sql: `INSERT INTO collections (id, name, parent_id, created_at, updated_at, visible, sort_index)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          record.id,
          record.name,
          record.parentId,
          record.createdAt,
          record.updatedAt,
          record.visible ? 1 : 0,
          record.sortIndex,
        ],
      },
      this.enqueueStmt('collection', record.id, 'upsert', now),
    ];
    return { record, statements };
  }

  async renameCollection(id: string, name: string): Promise<void> {
    const now = this.tick();
    await this.driver.batch([
      {
        sql: 'UPDATE collections SET name = ?, updated_at = ? WHERE id = ?',
        params: [name, now, id],
      },
      this.enqueueStmt('collection', id, 'upsert', now),
    ]);
  }

  /** Show or hide a folder (and, via effective visibility, everything under it). */
  async setCollectionVisible(id: string, visible: boolean): Promise<void> {
    await this.updateCollection(id, { visible });
  }

  async updateCollection(id: string, patch: CollectionPatch): Promise<void> {
    await this.applyPatch('collections', 'collection', id, {
      parent_id: patch.parentId,
      icon: patch.icon,
      visible: patch.visible === undefined ? undefined : patch.visible ? 1 : 0,
      sort_index: patch.sortIndex,
    });
  }

  /**
   * Move a collection under another collection, or back to the root. The
   * explicit hierarchy check keeps malformed UI/sync input from creating a
   * parent cycle that would strand the whole subtree.
   */
  async moveCollection(id: string, parentId: string | null): Promise<void> {
    const rows = await this.driver.query('SELECT id, parent_id FROM collections');
    const parents = new Map(
      rows.map((row) => [
        String(row['id']),
        row['parent_id'] === null ? null : String(row['parent_id']),
      ]),
    );
    if (!parents.has(id)) throw new Error('Collection not found');
    if (parentId !== null && !parents.has(parentId)) throw new Error('Parent collection not found');

    const visited = new Set<string>();
    let ancestor = parentId;
    while (ancestor !== null && !visited.has(ancestor)) {
      if (ancestor === id) throw new Error('A collection cannot be moved into its own subtree');
      visited.add(ancestor);
      ancestor = parents.get(ancestor) ?? null;
    }

    if (parents.get(id) === parentId) return;
    await this.updateCollection(id, { parentId });
  }

  /**
   * Delete a collection. Its contents and child collections move to its
   * parent (or the root) — deleting a folder never deletes user data.
   * Returns a snapshot for undo (null when the id is unknown).
   */
  async deleteCollection(id: string): Promise<DeletedRecord | null> {
    const snapshot = await this.readSyncRecord('collection', id);
    const rows = await this.driver.query('SELECT parent_id FROM collections WHERE id = ?', [id]);
    if (rows.length === 0 || snapshot === null) return null;
    const parentId = rows[0]!['parent_id'] ?? null;
    const now = this.tick();
    // Read the affected rows first, then apply the whole reparent + delete as
    // one transaction — a folder deletion must never stop halfway up a tree.
    const movedChildren: { entity: SyncEntity; id: string }[] = [];
    const statements: SqlStatement[] = [];
    for (const [table, entity] of [
      ['places', 'place'],
      ['tracks', 'track'],
    ] as const) {
      const moved = await this.driver.query(`SELECT id FROM ${table} WHERE collection_id = ?`, [
        id,
      ]);
      statements.push({
        sql: `UPDATE ${table} SET collection_id = ?, updated_at = ? WHERE collection_id = ?`,
        params: [parentId, now, id],
      });
      for (const row of moved) {
        statements.push(this.enqueueStmt(entity, String(row['id']), 'upsert', now));
        movedChildren.push({ entity, id: String(row['id']) });
      }
    }
    const children = await this.driver.query('SELECT id FROM collections WHERE parent_id = ?', [
      id,
    ]);
    statements.push({
      sql: 'UPDATE collections SET parent_id = ?, updated_at = ? WHERE parent_id = ?',
      params: [parentId, now, id],
    });
    for (const row of children) {
      statements.push(this.enqueueStmt('collection', String(row['id']), 'upsert', now));
      movedChildren.push({ entity: 'collection', id: String(row['id']) });
    }
    statements.push({ sql: 'DELETE FROM collections WHERE id = ?', params: [id] });
    statements.push(this.enqueueStmt('collection', id, 'delete', now));
    await this.driver.batch(statements);
    return { entity: 'collection', id, data: snapshot.data, movedChildren };
  }

  // ---- places ----

  async listPlaces(): Promise<PlaceRecord[]> {
    const rows = await this.driver.query('SELECT * FROM places ORDER BY sort_index, name');
    return rows.map(rowToPlace);
  }

  async createPlace(input: NewPlace): Promise<PlaceRecord> {
    const { record, statements } = this.newPlace(input);
    await this.driver.batch(statements);
    return record;
  }

  private newPlace(input: NewPlace): Created<PlaceRecord> {
    const now = this.tick();
    const record: PlaceRecord = {
      id: crypto.randomUUID(),
      name: input.name,
      lat: input.lat,
      lng: input.lng,
      address: input.address ?? '',
      category: input.category ?? '',
      collectionId: input.collectionId ?? null,
      notes: input.notes ?? '',
      tags: input.tags ?? [],
      icon: input.icon ?? DEFAULT_PLACE_ICON,
      color: input.color ?? DEFAULT_PLACE_COLOR,
      visible: true,
      // created_at dwarfs the renumbered ranks (1..n), so new rows list last.
      sortIndex: now,
      stand: input.stand ?? null,
      createdAt: now,
      updatedAt: now,
    };
    const statements = [
      {
        sql: `INSERT INTO places (id, name, lat, lng, address, collection_id, notes, tags,
                                  created_at, updated_at, icon, color, visible, sort_index, stand,
                                  category)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          record.id,
          record.name,
          record.lat,
          record.lng,
          record.address,
          record.collectionId,
          record.notes,
          JSON.stringify(record.tags),
          record.createdAt,
          record.updatedAt,
          record.icon,
          record.color,
          record.visible ? 1 : 0,
          record.sortIndex,
          record.stand ? JSON.stringify(record.stand) : null,
          record.category,
        ],
      },
      this.enqueueStmt('place', record.id, 'upsert', now),
    ];
    return { record, statements };
  }

  async updatePlace(id: string, patch: PlacePatch): Promise<void> {
    await this.applyPatch('places', 'place', id, {
      name: patch.name,
      lat: patch.lat,
      lng: patch.lng,
      address: patch.address,
      category: patch.category,
      collection_id: patch.collectionId,
      notes: patch.notes,
      tags: patch.tags === undefined ? undefined : JSON.stringify(patch.tags),
      icon: patch.icon,
      color: patch.color,
      visible: patch.visible === undefined ? undefined : patch.visible ? 1 : 0,
      sort_index: patch.sortIndex,
    });
  }

  /**
   * Persist a drag-and-drop arrangement: the ids in their new order get
   * sequential sort indexes (1..n). Only rows whose position actually changed
   * are written, so an unchanged drop doesn't churn updated_at or the outbox.
   */
  async reorderPlaces(orderedIds: string[]): Promise<void> {
    await this.reorderRows('places', 'place', orderedIds);
  }

  async reorderCollections(orderedIds: string[]): Promise<void> {
    await this.reorderRows('collections', 'collection', orderedIds);
  }

  private async reorderRows(
    table: 'places' | 'collections',
    entity: SyncEntity,
    orderedIds: string[],
  ): Promise<void> {
    const rows = await this.driver.query(`SELECT id, sort_index FROM ${table}`);
    const current = new Map(rows.map((r) => [String(r['id']), Number(r['sort_index'])]));
    const statements: SqlStatement[] = [];
    const now = this.tick();
    for (const [i, id] of orderedIds.entries()) {
      const sortIndex = i + 1;
      if (!current.has(id) || current.get(id) === sortIndex) continue;
      statements.push(...this.patchStmts(table, entity, id, { sort_index: sortIndex }, now));
    }
    // One transaction — a reorder either lands whole or not at all.
    if (statements.length > 0) await this.driver.batch(statements);
  }

  /** Delete a place, returning a snapshot for undo (null when unknown). */
  async deletePlace(id: string): Promise<DeletedRecord | null> {
    const snapshot = await this.readSyncRecord('place', id);
    await this.driver.batch([
      { sql: 'DELETE FROM places WHERE id = ?', params: [id] },
      this.enqueueStmt('place', id, 'delete', this.tick()),
    ]);
    return snapshot && { entity: 'place', id, data: snapshot.data };
  }

  // ---- tracks ----

  async listTracks(): Promise<TrackRecord[]> {
    const rows = await this.driver.query(`SELECT ${TRACK_COLUMNS} FROM tracks ORDER BY name`);
    return rows.map(rowToTrack);
  }

  /** The stored GPX document for a track, or null when the id is unknown. */
  async getTrackGpx(id: string): Promise<string | null> {
    const rows = await this.driver.query('SELECT gpx FROM tracks WHERE id = ?', [id]);
    return rows.length > 0 ? String(rows[0]!['gpx']) : null;
  }

  /**
   * Every stored track digest by track id, as the JSON the client wrote (storage stays
   * format-agnostic; @atlas/gpx owns the shape). A track whose digest is still to be computed
   * is absent; one with no geometry maps to null.
   */
  async listTrackDigests(): Promise<Map<string, unknown>> {
    const rows = await this.driver.query('SELECT id, digest FROM tracks WHERE digest IS NOT NULL');
    const digests = new Map<string, unknown>();
    for (const row of rows) {
      try {
        digests.set(String(row['id']), JSON.parse(String(row['digest'])));
      } catch {
        // A corrupt cache entry is the same as a missing one: recomputed on the next fill.
      }
    }
    return digests;
  }

  /** Tracks whose digest is still to be computed, with the version it must be computed for. */
  async listTracksWithoutDigest(): Promise<{ id: string; contentVersion: number }[]> {
    const rows = await this.driver.query(
      'SELECT id, content_version FROM tracks WHERE digest IS NULL',
    );
    return rows.map((row) => ({
      id: String(row['id']),
      contentVersion: Number(row['content_version']),
    }));
  }

  /**
   * Cache a digest computed from the GPX of version `contentVersion`. Not a user edit: it neither
   * stamps `updated_at` nor enters the outbox. Refused (false) when the GPX has changed
   * since — a remote change or a delete raced the computation — so it is computed again.
   */
  async setTrackDigest(id: string, contentVersion: number, digest: unknown): Promise<boolean> {
    await this.driver.batch([
      {
        sql: 'UPDATE tracks SET digest = ? WHERE id = ? AND content_version = ?',
        params: [JSON.stringify(digest ?? null), id, contentVersion],
      },
    ]);
    const rows = await this.driver.query(
      'SELECT 1 FROM tracks WHERE id = ? AND content_version = ? AND digest IS NOT NULL',
      [id, contentVersion],
    );
    return rows.length > 0;
  }

  async createTrack(input: NewTrack): Promise<TrackRecord> {
    const { record, statements } = this.newTrack(input);
    await this.driver.batch(statements);
    return record;
  }

  private newTrack(input: NewTrack): Created<TrackRecord> {
    const now = this.tick();
    const record: TrackRecord = {
      id: crypto.randomUUID(),
      name: input.name,
      stats: input.stats ?? {},
      collectionId: input.collectionId ?? null,
      notes: input.notes ?? '',
      tags: input.tags ?? [],
      visible: true,
      area: input.area ?? null,
      contentVersion: now,
      createdAt: now,
      updatedAt: now,
    };
    const statements = [
      {
        sql: `INSERT INTO tracks (id, name, gpx, stats, collection_id, notes, tags,
                                  visible, area, created_at, updated_at, content_version, digest)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          record.id,
          record.name,
          input.gpx,
          JSON.stringify(record.stats),
          record.collectionId,
          record.notes,
          JSON.stringify(record.tags),
          1,
          input.area ? JSON.stringify(input.area) : null,
          record.createdAt,
          record.updatedAt,
          record.contentVersion,
          input.digest === undefined ? null : JSON.stringify(input.digest),
        ],
      },
      this.enqueueStmt('track', record.id, 'upsert', now),
    ];
    return { record, statements };
  }

  /**
   * Save the records read from picked files in one transaction, with the folder they were to
   * be filed in: all of them or none, and never an empty folder left by an import that failed.
   */
  async importRecords(input: ImportRecords): Promise<ImportedRecords> {
    const statements: SqlStatement[] = [];
    const add = <T>(created: Created<T>): T => {
      statements.push(...created.statements);
      return created.record;
    };
    const { newCollection } = input;
    const collection =
      newCollection && input.tracks.length + input.places.length > 0
        ? add(this.newCollection(newCollection.name, newCollection.parentId))
        : null;
    const filed = <T extends { collectionId?: string | null }>(record: T): T =>
      collection ? { ...record, collectionId: collection.id } : record;
    const tracks = input.tracks.map((track) => add(this.newTrack(filed(track))));
    const places = input.places.map((place) => add(this.newPlace(filed(place))));
    if (statements.length > 0) await this.driver.batch(statements);
    return { tracks, places, collection };
  }

  async updateTrack(id: string, patch: TrackPatch): Promise<void> {
    const now = this.tick();
    const statements = this.patchStmts(
      'tracks',
      'track',
      id,
      {
        name: patch.name,
        collection_id: patch.collectionId,
        notes: patch.notes,
        tags: patch.tags === undefined ? undefined : JSON.stringify(patch.tags),
        visible: patch.visible === undefined ? undefined : patch.visible ? 1 : 0,
      },
      now,
      'track-metadata',
    );
    if (statements.length > 0) await this.driver.batch(statements);
  }

  /** Delete a track, returning a snapshot for undo (null when unknown). */
  async deleteTrack(id: string): Promise<DeletedRecord | null> {
    const snapshot = await this.readSyncRecord('track', id);
    await this.driver.batch([
      { sql: 'DELETE FROM tracks WHERE id = ?', params: [id] },
      this.enqueueStmt('track', id, 'delete', this.tick()),
    ]);
    return snapshot && { entity: 'track', id, data: snapshot.data };
  }

  /**
   * Put back a record removed by delete*, under its original id, and re-parent
   * the children a folder deletion moved up. The restore is a normal local
   * mutation: it stamps a fresh updated_at and enqueues an upsert, so LWW
   * carries the undo to other devices rather than letting the older delete win.
   */
  async restore(deleted: DeletedRecord): Promise<void> {
    const now = this.tick();
    const statements: SqlStatement[] = [
      this.upsertStmt({
        entity: deleted.entity,
        id: deleted.id,
        updatedAt: now,
        deleted: false,
        data: deleted.data,
      }),
      this.enqueueStmt(deleted.entity, deleted.id, 'upsert', now),
    ];
    for (const child of deleted.movedChildren ?? []) {
      if (child.entity === 'collection') {
        statements.push({
          sql: 'UPDATE collections SET parent_id = ?, updated_at = ? WHERE id = ?',
          params: [deleted.id, now, child.id],
        });
      } else {
        const table = child.entity === 'place' ? 'places' : 'tracks';
        statements.push({
          sql: `UPDATE ${table} SET collection_id = ?, updated_at = ? WHERE id = ?`,
          params: [deleted.id, now, child.id],
        });
      }
      statements.push(this.enqueueStmt(child.entity, child.id, 'upsert', now));
    }
    await this.driver.batch(statements);
  }

  // ---- settings ----

  async getSetting(key: string): Promise<string | null> {
    const rows = await this.driver.query('SELECT value FROM settings WHERE key = ?', [key]);
    return rows.length > 0 ? String(rows[0]!['value']) : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const now = this.tick();
    const statements: SqlStatement[] = [this.settingUpsertStmt(key, value, now)];
    if (!key.startsWith(LOCAL_SETTING_PREFIX))
      statements.push(this.enqueueStmt('setting', key, 'upsert', now));
    await this.driver.batch(statements);
  }

  /**
   * Read a setting through its definition — decoded, defaulted, never throwing.
   *
   * The typed pair to {@link AtlasStorage.getSetting}, for callers that hold a
   * storage handle rather than a React seam (the widget bridge, sync, a script).
   */
  async readSetting<T>(definition: SettingDefinition<T>): Promise<T> {
    return readSetting(definition, await this.getSetting(definition.key));
  }

  /**
   * Write a setting through its definition, taking the sync decision **from the
   * definition** rather than from the shape of its key.
   *
   * That is the difference worth having. `setSetting` reads the key and decides
   * by `startsWith`, which is correct but silent: nothing anywhere states what
   * a given value was *meant* to do, so a key typed without its prefix simply
   * starts syncing and no layer is in a position to notice. A definition says
   * `local` or `synced` in words, and the two are checked against each other
   * here — belt and braces with `defineSetting`, which already refuses to build
   * a contradictory one, because this is the layer that would actually publish
   * a device's private row to every other device on the account.
   */
  async writeSetting<T>(definition: SettingDefinition<T>, value: T): Promise<void> {
    const { key, scope } = definition;
    if (scope !== settingScopeOf(key)) {
      throw new Error(
        `setting "${key}" declares scope "${scope}" but its key says "${settingScopeOf(key)}"`,
      );
    }
    const now = this.tick();
    const statements: SqlStatement[] = [this.settingUpsertStmt(key, definition.encode(value), now)];
    if (scope === 'synced') statements.push(this.enqueueStmt('setting', key, 'upsert', now));
    await this.driver.batch(statements);
  }

  // ---- export ----

  /** Everything the user owns, in one structure (rule: no feature traps data). */
  async exportAll(): Promise<ExportedData> {
    const [collections, places, trackRows, settingRows] = await Promise.all([
      this.listCollections(),
      this.listPlaces(),
      this.driver.query('SELECT * FROM tracks ORDER BY name'),
      this.driver.query('SELECT key, value FROM settings'),
    ]);
    const settings: Record<string, string> = {};
    for (const row of settingRows) settings[String(row['key'])] = String(row['value']);
    return {
      exportedAt: Date.now(),
      collections,
      places,
      tracks: trackRows.map((r) => {
        const { contentVersion: _local, ...track } = rowToTrack(r);
        return { ...track, gpx: String(r['gpx']) };
      }),
      settings,
    };
  }

  /**
   * Merge an export dump back in (restore / backup import). Records merge by
   * id under the same last-write-wins rule sync uses, so importing is safe to
   * repeat, safe to do onto a device that already has data, and safe to do on
   * two devices at once: a record only lands if the dump's copy is newer than
   * the local one. Unlike a sync pull this *does* write the outbox — an import
   * is a local mutation and must propagate to the user's other devices.
   *
   * A dump has no tombstones, so import only ever adds or updates; it can never
   * delete. Restoring an old backup therefore cannot remove newer work.
   */
  async importAll(dump: ExportedData): Promise<ImportSummary> {
    const summary: ImportSummary = {
      collections: { imported: 0, skipped: 0 },
      places: { imported: 0, skipped: 0 },
      tracks: { imported: 0, skipped: 0 },
      settings: { imported: 0, skipped: 0 },
    };
    // Compare against local state first, then commit every accepted record in
    // one transaction — a restore lands whole or not at all, never a torn tree.
    const statements: SqlStatement[] = [];
    const merge = async (
      entity: SyncEntity,
      id: string,
      updatedAt: number,
      data: Record<string, unknown>,
      into: { imported: number; skipped: number },
    ): Promise<void> => {
      const local = await this.localUpdatedAt(entity, id);
      if (local !== null && local >= updatedAt) {
        into.skipped += 1;
        return;
      }
      // Same rule as a pull: a dump written before stands existed says nothing
      // about them, and restoring it must not strip a plan off a local pin.
      const change = await this.keepUnmentioned({ entity, id, updatedAt, deleted: false, data });
      statements.push(this.upsertStmt(change));
      statements.push(this.enqueueStmt(entity, id, 'upsert', updatedAt));
      // Observe the dump's stamp, as with a pulled change: later local edits
      // must out-rank what was just restored.
      if (updatedAt > this.lastVersion) this.lastVersion = updatedAt;
      into.imported += 1;
    };
    // Folders first, so places and tracks land on a parent that already exists.
    for (const c of dump.collections) {
      const updatedAt = stampOf(c.updatedAt, c.createdAt);
      await merge(
        'collection',
        c.id,
        updatedAt,
        {
          name: c.name,
          parentId: c.parentId,
          icon: c.icon,
          visible: c.visible,
          sortIndex: c.sortIndex,
          createdAt: c.createdAt,
        },
        summary.collections,
      );
    }
    for (const p of dump.places) {
      await merge(
        'place',
        p.id,
        stampOf(p.updatedAt, p.createdAt),
        {
          name: p.name,
          lat: p.lat,
          lng: p.lng,
          address: p.address,
          category: p.category,
          collectionId: p.collectionId,
          notes: p.notes,
          tags: p.tags,
          icon: p.icon,
          color: p.color,
          visible: p.visible,
          sortIndex: p.sortIndex,
          stand: p.stand,
          createdAt: p.createdAt,
        },
        summary.places,
      );
    }
    for (const t of dump.tracks) {
      await merge(
        'track',
        t.id,
        stampOf(t.updatedAt, t.createdAt),
        {
          name: t.name,
          gpx: t.gpx,
          stats: t.stats,
          collectionId: t.collectionId,
          notes: t.notes,
          tags: t.tags,
          visible: t.visible,
          area: t.area,
          createdAt: t.createdAt,
        },
        summary.tracks,
      );
    }
    for (const [key, value] of Object.entries(dump.settings)) {
      // `local.` settings are device-private (sync cursor, device id, map
      // profile). Restoring another device's copy would corrupt this device's
      // sync state, so they are never imported — same rule as the pull path.
      if (key.startsWith(LOCAL_SETTING_PREFIX)) {
        summary.settings.skipped += 1;
        continue;
      }
      // Dumps carry settings as bare key/value with no timestamp, so an
      // imported setting cannot claim to be newer than a local edit: it lands
      // only where the key is absent (localUpdatedAt null).
      const local = await this.localUpdatedAt('setting', key);
      if (local !== null) {
        summary.settings.skipped += 1;
        continue;
      }
      const now = this.tick();
      statements.push(this.settingUpsertStmt(key, value, now));
      statements.push(this.enqueueStmt('setting', key, 'upsert', now));
      summary.settings.imported += 1;
    }
    if (statements.length > 0) await this.driver.batch(statements);
    return summary;
  }

  // ---- sync support (used by @atlas/sync, not by application code) ----

  /** Pending local mutations, oldest state wins nothing — LWW keeps one per record. */
  async listOutbox(): Promise<OutboxEntry[]> {
    const rows = await this.driver.query('SELECT * FROM outbox ORDER BY updated_at');
    return rows.map((r) => ({
      entity: String(r['entity']) as SyncEntity,
      id: String(r['id']),
      op: String(r['op']) as OutboxEntry['op'],
      updatedAt: Number(r['updated_at']),
      scope: (r['scope'] === 'track-metadata' ? 'track-metadata' : 'full') as SyncPayloadScope,
    }));
  }

  /**
   * How many local changes are waiting to be pushed. Counted in SQL rather
   * than by reading `listOutbox().length` — the UI polls this and an outbox
   * row's payload can be a whole GPX document.
   */
  async countOutbox(): Promise<number> {
    const rows = await this.driver.query('SELECT COUNT(*) AS n FROM outbox');
    return rows.length > 0 ? Number(rows[0]!['n']) : 0;
  }

  /**
   * Remove outbox entries after a successful push. Guarded by updated_at so an
   * entry that was overwritten by a newer local change mid-push stays queued.
   */
  async clearOutbox(entries: OutboxEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.driver.batch(
      entries.map((e) => ({
        sql: 'DELETE FROM outbox WHERE entity = ? AND id = ? AND updated_at = ?',
        params: [e.entity, e.id, e.updatedAt],
      })),
    );
  }

  /**
   * Current state of one record as a sync payload (`data` excludes id and
   * updatedAt, which travel in the change envelope). Null when the record no
   * longer exists locally.
   */
  async readSyncRecord(
    entity: SyncEntity,
    id: string,
    scope: SyncPayloadScope = 'full',
  ): Promise<{ updatedAt: number; data: Record<string, unknown> } | null> {
    if (entity === 'setting') {
      const rows = await this.driver.query('SELECT value, updated_at FROM settings WHERE key = ?', [
        id,
      ]);
      if (rows.length === 0) return null;
      return {
        updatedAt: Number(rows[0]!['updated_at']),
        data: { value: String(rows[0]!['value']) },
      };
    }
    const table = { collection: 'collections', place: 'places', track: 'tracks' }[entity];
    const rows = await this.driver.query(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (rows.length === 0) return null;
    const r = rows[0]!;
    const updatedAt = Number(r['updated_at']);
    if (entity === 'collection') {
      const c = rowToCollection(r);
      return {
        updatedAt,
        data: {
          name: c.name,
          parentId: c.parentId,
          icon: c.icon,
          visible: c.visible,
          sortIndex: c.sortIndex,
          createdAt: c.createdAt,
        },
      };
    }
    if (entity === 'place') {
      const p = rowToPlace(r);
      return {
        updatedAt,
        data: {
          name: p.name,
          lat: p.lat,
          lng: p.lng,
          address: p.address,
          category: p.category,
          collectionId: p.collectionId,
          notes: p.notes,
          tags: p.tags,
          icon: p.icon,
          color: p.color,
          visible: p.visible,
          sortIndex: p.sortIndex,
          stand: p.stand,
          createdAt: p.createdAt,
        },
      };
    }
    const t = rowToTrack(r);
    return {
      updatedAt,
      data: {
        name: t.name,
        ...(scope === 'track-metadata' ? {} : { gpx: String(r['gpx']) }),
        stats: t.stats,
        collectionId: t.collectionId,
        notes: t.notes,
        tags: t.tags,
        visible: t.visible,
        area: t.area,
        createdAt: t.createdAt,
      },
    };
  }

  /**
   * Apply one change arriving from the server, last-write-wins against the
   * local row. Never writes the outbox (remote state must not echo back), and
   * clears any pending outbox entry the change supersedes.
   *
   * An *equal* stamp applies: pulls exclude this device's own writes, so an
   * equal-stamp change is a genuine two-device tie the server has already
   * broken deterministically — taking the server's winner is what makes both
   * devices converge instead of each keeping its own copy forever.
   */
  async applyRemoteChange(change: SyncChange): Promise<'applied' | 'skipped'> {
    // `local.` settings are device-private and never pushed; a server echoing one
    // back (buggy or hostile) must not clobber our sync cursor or device id.
    if (change.entity === 'setting' && change.id.startsWith(LOCAL_SETTING_PREFIX)) return 'skipped';
    const local = await this.localUpdatedAt(change.entity, change.id);
    if (local !== null && local > change.updatedAt) return 'skipped';
    // Servers materialize partial track changes before storing them. Merge
    // defensively as well so a compatible proxy or future store cannot make a
    // metadata edit erase the local GPX body.
    if (change.partial) {
      if (change.deleted || change.entity !== 'track' || change.data === null) return 'skipped';
      const base = await this.readSyncRecord('track', change.id);
      if (!base) return 'skipped';
      change = { ...change, partial: undefined, data: { ...base.data, ...change.data } };
    }
    change = await this.keepUnmentioned(change);
    const statements: SqlStatement[] = [];
    if (change.deleted) {
      if (change.entity === 'setting') {
        statements.push({ sql: 'DELETE FROM settings WHERE key = ?', params: [change.id] });
      } else {
        const table = { collection: 'collections', place: 'places', track: 'tracks' }[
          change.entity
        ];
        statements.push({ sql: `DELETE FROM ${table} WHERE id = ?`, params: [change.id] });
      }
    } else {
      if (change.data === null) return 'skipped';
      statements.push(this.upsertStmt(change));
    }
    statements.push({
      sql: 'DELETE FROM outbox WHERE entity = ? AND id = ? AND updated_at <= ?',
      params: [change.entity, change.id, change.updatedAt],
    });
    await this.driver.batch(statements);
    // Observe the remote stamp: a later local edit — even on a lagging wall
    // clock — must out-rank the state it was made on top of.
    if (change.updatedAt > this.lastVersion) this.lastVersion = change.updatedAt;
    return 'applied';
  }

  /**
   * Queue every existing record for push — the bootstrap when sync is enabled
   * on data created before login (the outbox may predate the account).
   */
  async enqueueFullState(): Promise<void> {
    await this.driver.batch([
      {
        sql: `INSERT OR REPLACE INTO outbox (entity, id, op, updated_at)
              SELECT 'collection', id, 'upsert', updated_at FROM collections`,
      },
      {
        sql: `INSERT OR REPLACE INTO outbox (entity, id, op, updated_at)
              SELECT 'place', id, 'upsert', updated_at FROM places`,
      },
      {
        sql: `INSERT OR REPLACE INTO outbox (entity, id, op, updated_at)
              SELECT 'track', id, 'upsert', updated_at FROM tracks`,
      },
      {
        sql: `INSERT OR REPLACE INTO outbox (entity, id, op, updated_at)
              SELECT 'setting', key, 'upsert', updated_at FROM settings WHERE key NOT LIKE ?`,
        params: [`${LOCAL_SETTING_PREFIX}%`],
      },
    ]);
  }

  private async localUpdatedAt(entity: SyncEntity, id: string): Promise<number | null> {
    const rows =
      entity === 'setting'
        ? await this.driver.query('SELECT updated_at FROM settings WHERE key = ?', [id])
        : await this.driver.query(
            `SELECT updated_at FROM ${
              { collection: 'collections', place: 'places', track: 'tracks' }[entity]
            } WHERE id = ?`,
            [id],
          );
    return rows.length > 0 ? Number(rows[0]!['updated_at']) : null;
  }

  /** The INSERT OR REPLACE statement writing one sync-payload record. */
  private upsertStmt(change: SyncChange): SqlStatement {
    const d = change.data!;
    const str = (k: string, fallback = ''): string =>
      typeof d[k] === 'string' ? (d[k] as string) : fallback;
    const num = (k: string, fallback = 0): number =>
      typeof d[k] === 'number' ? (d[k] as number) : fallback;
    const strOrNull = (k: string): string | null =>
      typeof d[k] === 'string' ? (d[k] as string) : null;
    const json = (k: string, fallback: string): string => {
      try {
        return d[k] === undefined ? fallback : JSON.stringify(d[k]);
      } catch {
        return fallback;
      }
    };
    const createdAt = num('createdAt', change.updatedAt);
    switch (change.entity) {
      case 'collection':
        return {
          sql: `INSERT OR REPLACE INTO collections
                  (id, name, parent_id, created_at, updated_at, visible, sort_index, icon)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            change.id,
            str('name', tr('(unnamed)')),
            strOrNull('parentId'),
            createdAt,
            change.updatedAt,
            d['visible'] === false ? 0 : 1,
            num('sortIndex', createdAt),
            strOrNull('icon'),
          ],
        };
      case 'place':
        return {
          sql: `INSERT OR REPLACE INTO places
                  (id, name, lat, lng, address, collection_id, notes, tags,
                   created_at, updated_at, icon, color, visible, sort_index, stand, category)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            change.id,
            str('name', tr('(unnamed)')),
            num('lat'),
            num('lng'),
            str('address'),
            strOrNull('collectionId'),
            str('notes'),
            json('tags', '[]'),
            createdAt,
            change.updatedAt,
            str('icon', LEGACY_PLACE_ICON),
            str('color', DEFAULT_PLACE_COLOR),
            d['visible'] === false ? 0 : 1,
            num('sortIndex', createdAt),
            // Validated here rather than stored raw: an unparseable payload from
            // a peer would otherwise be read back as null on every load, and a
            // rewritten-then-pushed null is how one bad device erases a real
            // stand everywhere. Storing only what parses keeps the column and
            // the record agreeing about what this row holds.
            standJson(d['stand']),
            str('category'),
          ],
        };
      case 'track':
        return {
          // A rename made on another device arrives as a whole record. When its GPX is the one
          // already here, what was cached from it still holds.
          sql: `WITH incoming (id, name, gpx, stats, collection_id, notes, tags,
                               visible, area, created_at, updated_at) AS
                  (VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?))
                INSERT OR REPLACE INTO tracks
                  (id, name, gpx, stats, collection_id, notes, tags,
                   visible, area, created_at, updated_at, content_version, digest)
                SELECT i.*,
                  CASE WHEN old.id IS NULL THEN i.updated_at
                       WHEN old.gpx = i.gpx THEN old.content_version
                       ELSE MAX(i.updated_at, old.content_version + 1) END,
                  CASE WHEN old.gpx = i.gpx THEN old.digest END
                FROM incoming i LEFT JOIN tracks old ON old.id = i.id`,
          params: [
            change.id,
            str('name', tr('(unnamed)')),
            str('gpx'),
            json('stats', '{}'),
            strOrNull('collectionId'),
            str('notes'),
            json('tags', '[]'),
            d['visible'] === false ? 0 : 1,
            d['area'] == null ? null : json('area', 'null'),
            createdAt,
            change.updatedAt,
          ],
        };
      case 'setting':
        return this.settingUpsertStmt(change.id, str('value'), change.updatedAt);
    }
  }

  /**
   * Keep a local stand, category or folder icon that the incoming payload simply does not mention.
   *
   * Places sync as whole snapshots, so a peer that has never heard of stands —
   * an Android still on the bundle before this shipped, or an older backup being
   * restored — pushes a complete place with no `stand` key at all, and a plain
   * INSERT OR REPLACE would erase a plan the user spent an evening on. Renaming
   * a pin on the old phone must not cost the rose on the new one.
   *
   * The distinction is *absent* versus *explicitly null*: a client that knows
   * about stands always sends the key (null for an ordinary pin), so clearing a
   * stand still works and only silence is treated as "no opinion". A place's `category` came
   * later under the same rule: an older bundle renaming a café must not make it a bare pin.
   * So did a folder's `icon`.
   */
  private async keepUnmentioned(change: SyncChange): Promise<SyncChange> {
    if (change.deleted || change.data === null) return change;
    if (change.entity === 'collection') {
      if (change.data['icon'] !== undefined) return change;
      const folder = await this.driver.query('SELECT icon FROM collections WHERE id = ?', [
        change.id,
      ]);
      const icon = folder[0]?.['icon'];
      return icon == null ? change : { ...change, data: { ...change.data, icon: String(icon) } };
    }
    if (change.entity !== 'place') return change;
    const keepStand = change.data['stand'] === undefined;
    const keepCategory = change.data['category'] === undefined;
    if (!keepStand && !keepCategory) return change;
    const rows = await this.driver.query('SELECT stand, category FROM places WHERE id = ?', [
      change.id,
    ]);
    const row = rows[0];
    if (!row) return change;
    const data = { ...change.data };
    if (keepStand) {
      const local = parsePlaceStandColumn(row['stand']);
      if (local) data['stand'] = local;
    }
    if (keepCategory && row['category'] != null && String(row['category']) !== '')
      data['category'] = String(row['category']);
    return { ...change, data };
  }

  private settingUpsertStmt(key: string, value: string, updatedAt: number): SqlStatement {
    return {
      sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      params: [key, value, updatedAt],
    };
  }

  private enqueueStmt(
    entity: SyncEntity,
    id: string,
    op: OutboxEntry['op'],
    updatedAt: number,
    scope: SyncPayloadScope = 'full',
  ): SqlStatement {
    return {
      sql: `INSERT INTO outbox (entity, id, op, updated_at, scope) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(entity, id) DO UPDATE SET
              op = excluded.op,
              updated_at = excluded.updated_at,
              scope = CASE
                WHEN outbox.op = 'upsert' AND outbox.scope = 'full'
                  AND excluded.op = 'upsert' THEN 'full'
                ELSE excluded.scope
              END`,
      params: [entity, id, op, updatedAt, scope],
    };
  }

  /** The UPDATE + outbox statements patching the defined entries of `columns` on one row. */
  private patchStmts(
    table: 'places' | 'tracks' | 'collections',
    entity: SyncEntity,
    id: string,
    columns: Record<string, SqlValue | undefined>,
    now: number,
    scope: SyncPayloadScope = 'full',
  ): SqlStatement[] {
    const entries = Object.entries(columns).filter(([, v]) => v !== undefined) as [
      string,
      SqlValue,
    ][];
    if (entries.length === 0) return [];
    const sets = entries.map(([column]) => `${column} = ?`).join(', ');
    return [
      {
        sql: `UPDATE ${table} SET ${sets}, updated_at = ? WHERE id = ?`,
        params: [...entries.map(([, v]) => v), now, id],
      },
      this.enqueueStmt(entity, id, 'upsert', now, scope),
    ];
  }

  /** UPDATE the defined entries of `columns` on one row, stamping updated_at. */
  private async applyPatch(
    table: 'places' | 'tracks' | 'collections',
    entity: SyncEntity,
    id: string,
    columns: Record<string, SqlValue | undefined>,
  ): Promise<void> {
    const statements = this.patchStmts(table, entity, id, columns, this.tick());
    if (statements.length > 0) await this.driver.batch(statements);
  }
}

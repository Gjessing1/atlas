import type { SqlDriver } from './driver.js';

/**
 * Ordered migration scripts; `PRAGMA user_version` records how many have run.
 * Append-only — never edit an entry that has shipped.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE places (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    collection_id TEXT,
    notes TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX places_collection ON places(collection_id);

  CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    gpx TEXT NOT NULL,
    stats TEXT NOT NULL DEFAULT '{}',
    collection_id TEXT,
    notes TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    visible INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX tracks_collection ON tracks(collection_id);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE outbox (
    entity TEXT NOT NULL,
    id TEXT NOT NULL,
    op TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (entity, id)
  );
  `,
  // Per-place icon + colour (defaults match @atlas/core LEGACY_PLACE_ICON and DEFAULT_PLACE_COLOR).
  `
  ALTER TABLE places ADD COLUMN icon TEXT NOT NULL DEFAULT '📍';
  ALTER TABLE places ADD COLUMN color TEXT NOT NULL DEFAULT '#e11d48';
  `,
  // Visibility toggles: hide/show individual places and whole folders on the
  // map. A place is drawn only when its own flag and every ancestor folder are
  // visible (see @atlas/core placeIsVisible). Existing rows default to shown.
  `
  ALTER TABLE places ADD COLUMN visible INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE collections ADD COLUMN visible INTEGER NOT NULL DEFAULT 1;
  `,
  // Manual ordering (drag-and-drop arranging). Lists sort by sort_index, then
  // name. Existing rows are backfilled with their alphabetical rank so nothing
  // visibly moves on upgrade; new rows use created_at, appending at the end.
  `
  ALTER TABLE places ADD COLUMN sort_index REAL NOT NULL DEFAULT 0;
  ALTER TABLE collections ADD COLUMN sort_index REAL NOT NULL DEFAULT 0;
  UPDATE places SET sort_index = (
    SELECT COUNT(*) FROM places p2
    WHERE p2.name < places.name OR (p2.name = places.name AND p2.id < places.id)
  ) + 1;
  UPDATE collections SET sort_index = (
    SELECT COUNT(*) FROM collections c2
    WHERE c2.name < collections.name OR (c2.name = collections.name AND c2.id < collections.id)
  ) + 1;
  `,
  // A distinct address survives search-result saves, sync and interoperable
  // exports without being mixed into free-form notes.
  `
  ALTER TABLE places ADD COLUMN address TEXT NOT NULL DEFAULT '';
  `,
  // A track may also be an area-shaped interoperable record (currently an
  // iNatur permit). GPX remains canonical for export; this JSON retains polygon
  // topology so the map can fill exterior rings without filling their holes.
  `
  ALTER TABLE tracks ADD COLUMN area TEXT;
  `,
  // Track metadata edits can sync without re-uploading the GPX document. Any
  // outbox row written by an older build is conservatively a full snapshot.
  `
  ALTER TABLE outbox ADD COLUMN scope TEXT NOT NULL DEFAULT 'full';
  `,
  // A place may be a planned hunting stand: which way it faces, its visibility
  // rose and the walk-in verdict, as JSON. Prose in `notes` stays the
  // exportable form; this is what the card and the map read (see @atlas/core
  // PlaceStand). Existing pins are NULL — an ordinary place has no stand.
  `
  ALTER TABLE places ADD COLUMN stand TEXT;
  `,
  // A track's derived digest (start point and a thumbnail-sized line, JSON), so library rows
  // can draw and rank tracks without parsing every GPX. Local only: never in a sync payload
  // or an export, and NULL whenever the row is (re)written by a create, restore or remote
  // change that brings different GPX, so a stale digest cannot outlive it.
  `
  ALTER TABLE tracks ADD COLUMN digest TEXT;
  `,
  // Digests became finer (up to 200 vertices, so a thumbnail shows the whole outline rather
  // than a few straight strokes). They are a disposable cache: clearing them makes the next
  // open of a track tab recompute every one from its GPX.
  `
  UPDATE tracks SET digest = NULL;
  `,
  // What kind of place a saved place is ("Restaurant · Fast food", "Viewpoint"), kept as the
  // card showed it at save time so the library row can say it. Existing pins have none.
  `
  ALTER TABLE places ADD COLUMN category TEXT NOT NULL DEFAULT '';
  `,
  // Digests follow the line closely enough to be drawn on the map, not only as a thumbnail.
  // Cleared again so they are recomputed at that detail.
  `
  UPDATE tracks SET digest = NULL;
  `,
  // Which version of the GPX a row holds, for caches of what was parsed from it. `updated_at`
  // also moves on a rename or a show/hide, which is why hiding a folder used to re-parse every
  // track in it. Local only, like the digest.
  `
  ALTER TABLE tracks ADD COLUMN content_version INTEGER NOT NULL DEFAULT 0;
  UPDATE tracks SET content_version = updated_at;
  `,
  // A folder may carry an icon of its own (a Lucide id, see @atlas/core LUCIDE_ICONS). NULL is
  // the plain folder every existing one keeps.
  `
  ALTER TABLE collections ADD COLUMN icon TEXT;
  `,
];

/**
 * Bring the database up to the latest schema version. Each migration script
 * and its `user_version` bump commit as one transaction (`user_version` lives
 * in the database header and is journaled like any write), so a crash mid-way
 * can never leave a half-applied script or rerun a non-idempotent one.
 */
export async function migrate(
  driver: SqlDriver,
  migrations: readonly string[] = MIGRATIONS,
): Promise<void> {
  const rows = await driver.query('PRAGMA user_version');
  const version = Number(rows[0]?.['user_version'] ?? 0);
  for (let v = version; v < migrations.length; v++) {
    try {
      await driver.execScript(
        `BEGIN;\n${migrations[v]!}\nPRAGMA user_version = ${v + 1};\nCOMMIT;`,
      );
    } catch (err) {
      await driver.execScript('ROLLBACK').catch(() => {
        // Some failures abort the transaction on their own; nothing to roll back.
      });
      throw err;
    }
  }
}

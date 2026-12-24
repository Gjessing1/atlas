import { runSteps, stageSteps, type StepControl, type Steps, tr } from '@atlas/core';
import {
  ARCHIVE_LIMITS,
  buildGpxSteps,
  buildKmlSteps,
  buildKmlTreeSteps,
  decodeUtf8Steps,
  parseGpxSteps,
  parseTrackFileSteps,
  trackDigestSteps,
  trackStatsSteps,
  unzipEntrySteps,
  zipSteps,
  type ArchiveEntry,
  type KmlFolder,
  type TrackData,
  type TrackDigest,
} from '@atlas/gpx';
import type { CollectionRecord, ExportedData, NewPlace, NewTrack } from '@atlas/storage';
import { parseExportedData } from '@atlas/storage';

/**
 * Every heavy step of getting a library in and out — parsing, statistics, recognising a backup,
 * zipping — as one set of jobs that touch neither React nor storage. A platform decides where
 * they run: the web app in a Web Worker, Android in slices on its JS thread.
 */
export type TransferJob =
  | {
      kind: 'read-file';
      name: string;
      /** Text when the platform could read it as such (see parseTrackFileSteps). */
      content: Uint8Array | string;
      /** Most an archive entry may expand to. */
      expandedBytes: number;
    }
  | { kind: 'track-data'; gpx: string }
  | { kind: 'track-summary'; gpx: string }
  | { kind: 'track-kml'; gpx: string }
  | { kind: 'backup-zip'; dump: ExportedData }
  | { kind: 'backup-json'; dump: ExportedData };

/** What a picked file held: a whole backup, or records to add. */
export type FileContents =
  | { kind: 'backup'; dump: ExportedData }
  | { kind: 'records'; track: NewTrack | null; places: NewPlace[] };

/** What the library keeps about a track beside its GPX. */
export interface TrackSummary {
  name?: string;
  stats: Record<string, number>;
  digest: TrackDigest | null;
  /** Whether any segment has two points, so there is a line to follow. */
  hasLine: boolean;
}

interface TransferResults {
  'read-file': FileContents;
  'track-data': TrackData;
  'track-summary': TrackSummary;
  'track-kml': string;
  'backup-zip': Uint8Array;
  'backup-json': string;
}
export type TransferResult<J extends TransferJob> = TransferResults[J['kind']];

export interface LibraryTransfer {
  /** Rejects with an `AbortError` when `control.signal` fires. */
  run<J extends TransferJob>(job: J, control?: StepControl): Promise<TransferResult<J>>;
}

/** Runs the jobs on the calling thread, a slice at a time. */
export const slicedTransfer: LibraryTransfer = {
  run: <J extends TransferJob>(job: J, control?: StepControl) =>
    runSteps(transferSteps(job), control),
};

export function transferSteps<J extends TransferJob>(job: J): Steps<TransferResult<J>>;
export function* transferSteps(job: TransferJob): Steps<TransferResults[TransferJob['kind']]> {
  switch (job.kind) {
    case 'read-file':
      return yield* readFileSteps(job.name, job.content, job.expandedBytes);
    case 'track-data':
      return yield* parseGpxSteps(job.gpx);
    case 'track-summary': {
      const data = yield* parseGpxSteps(job.gpx);
      return yield* summarySteps(data);
    }
    case 'track-kml': {
      const data = yield* parseGpxSteps(job.gpx);
      return yield* buildKmlSteps(data);
    }
    case 'backup-zip':
      return yield* backupZipSteps(job.dump);
    case 'backup-json':
      return yield* backupJsonSteps(job.dump);
  }
}

function* summarySteps(data: TrackData): Steps<TrackSummary> {
  const stats = yield* trackStatsSteps(data);
  const digest = yield* trackDigestSteps(data);
  return {
    name: data.name,
    stats: { ...stats },
    digest,
    hasLine: data.segments.some((segment) => segment.length >= 2),
  };
}

// ---- in ----

/** The file name a full export's zip holds the dump under. */
export const EXPORT_JSON_NAME = 'atlas-export.json';

function* readFileSteps(
  name: string,
  content: Uint8Array | string,
  expandedBytes: number,
): Steps<FileContents> {
  const limits = { ...ARCHIVE_LIMITS, entryBytes: expandedBytes };
  // A .json/.zip pick is a full backup, never a track file.
  if (/\.(json|zip)$/i.test(name)) {
    const dump = yield* readBackupSteps(content, limits);
    if (!dump) throw new Error(tr('not an Atlas backup file'));
    return { kind: 'backup', dump };
  }

  const data = yield* stageSteps(parseTrackFileSteps(name, content, limits), 0, 0.8);
  let track: NewTrack | null = null;
  if (data.segments.length > 0) {
    // Preserve original GPX byte-for-byte (extensions and all — rule 5: never trap user
    // data); KML/KMZ are converted to canonical GPX.
    const gpx = !/\.gpx$/i.test(name)
      ? yield* stageSteps(buildGpxSteps(data), 0.8, 0.9)
      : typeof content === 'string'
        ? content
        : yield* stageSteps(decodeUtf8Steps(content), 0.8, 0.9);
    const { stats, digest } = yield* stageSteps(summarySteps(data), 0.9, 1);
    track = { name: data.name ?? name, gpx, stats, digest };
  }
  // A Garmin Explore export can hold tracks and saved locations in one GPX. Keep each waypoint
  // as a browsable place even then.
  const places = data.waypoints.map((w) => ({
    name: w.name ?? `${w.lat.toFixed(5)}, ${w.lng.toFixed(5)}`,
    lat: w.lat,
    lng: w.lng,
    address: w.address,
    category: w.type,
    notes: w.notes,
  }));
  if (!track && places.length === 0) throw new Error(tr('no tracks or waypoints found'));
  return { kind: 'records', track, places };
}

/**
 * The export dump in a picked file, or null when it is not a backup. Accepts both shapes an
 * export has: the bare JSON, and the zip (whose GPX/KMZ copies are for other apps to read; the
 * JSON is the authoritative one, so they stay packed).
 */
function* readBackupSteps(
  content: Uint8Array | string,
  limits: { entryBytes: number; entries: number },
): Steps<ExportedData | null> {
  let json: string;
  // A byte-order mark is not JSON; decoding bytes drops it, native text does not.
  if (typeof content === 'string') json = content.replace(/^\uFEFF/, '');
  else {
    let bytes: Uint8Array | null = content;
    // "PK": told by content, so a renamed file still opens.
    if (content[0] === 0x50 && content[1] === 0x4b) {
      const pick = (names: string[]) => names.find((entry) => entry === EXPORT_JSON_NAME);
      bytes = yield* stageSteps(unzipEntrySteps(content, pick, limits), 0, 0.5);
      if (!bytes) return null;
    }
    json = yield* stageSteps(decodeUtf8Steps(bytes), 0.5, 0.9);
  }
  yield 0.9;
  try {
    // The one step with no pause in it: the engine's own parser, on the engine's terms.
    return parseExportedData(JSON.parse(json));
  } catch {
    return null;
  }
}

// ---- out ----

/** File-system-safe name for an exported record. */
export const sanitizeFileName = (name: string): string =>
  name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'unnamed';

/** The dump as JSON, one record per line, so no single step serialises the whole library. */
function* backupJsonSteps(dump: ExportedData): Steps<string> {
  const lists = ['collections', 'places', 'tracks'] as const;
  const total = lists.reduce((sum, key) => sum + dump[key].length, 0) || 1;
  const parts: string[] = [`{\n"exportedAt": ${JSON.stringify(dump.exportedAt)}`];
  let done = 0;
  for (const key of lists) {
    const lines: string[] = [];
    for (const record of dump[key]) {
      lines.push(JSON.stringify(record));
      yield ++done / total;
    }
    parts.push(`"${key}": [\n${lines.join(',\n')}\n]`);
  }
  parts.push(`"settings": ${JSON.stringify(dump.settings)}\n}\n`);
  return parts.join(',\n');
}

function* backupZipSteps(dump: ExportedData): Steps<Uint8Array> {
  const encoder = new TextEncoder();
  const json = yield* stageSteps(backupJsonSteps(dump), 0, 0.1);
  const entries: ArchiveEntry[] = [{ name: EXPORT_JSON_NAME, data: encoder.encode(json) }];
  // Interop copy: the same library as KMZ, for other mapping platforms.
  const kmz = yield* stageSteps(libraryKmzSteps(dump), 0.1, 0.6);
  entries.push({ name: 'atlas-export.kmz', data: kmz, stored: true });
  if (dump.places.length > 0) {
    const gpx = yield* stageSteps(
      buildGpxSteps({
        name: tr('Atlas places'),
        segments: [],
        waypoints: dump.places.map(waypoint),
      }),
      0.6,
      0.62,
    );
    entries.push({ name: 'places.gpx', data: encoder.encode(gpx) });
  }
  const used = new Set<string>();
  for (const track of dump.tracks) {
    let base = sanitizeFileName(track.name);
    if (used.has(base)) base = `${base}-${track.id.slice(0, 8)}`;
    used.add(base);
    entries.push({ name: `tracks/${base}.gpx`, data: encoder.encode(track.gpx) });
    yield 0.62;
  }
  return yield* stageSteps(zipSteps(entries), 0.65, 1);
}

const waypoint = (place: ExportedData['places'][number]) => ({
  lat: place.lat,
  lng: place.lng,
  name: place.name,
  address: place.address || undefined,
  // A saved hunting stand's plan lives in its notes; a file that carried
  // only the pin's name would strip the reason it exists.
  notes: place.notes || undefined,
  type: place.category || undefined,
});

/**
 * The whole library as one KMZ (a zip holding `doc.kml`), so the export is not
 * only restorable into Atlas but also portable to other mapping platforms with
 * the folder structure intact. Tracks whose stored GPX no longer parses are
 * skipped — a backup must never fail over one bad row.
 */
function* libraryKmzSteps(dump: ExportedData): Steps<Uint8Array> {
  const parsed = new Map<string, TrackData>();
  for (const [index, track] of dump.tracks.entries()) {
    const from = (0.8 * index) / dump.tracks.length;
    try {
      const data = yield* stageSteps(
        parseGpxSteps(track.gpx),
        from,
        from + 0.8 / dump.tracks.length,
      );
      parsed.set(track.id, { ...data, name: track.name });
    } catch (err) {
      console.error('Skipping unparseable track in KMZ export', track.id, err);
    }
  }

  const ids = new Set(dump.collections.map((c) => c.id));
  const itemsIn = (collectionId: string | null): TrackData[] => {
    const inFolder = (record: { collectionId: string | null }): boolean =>
      collectionId === null
        ? record.collectionId === null || !ids.has(record.collectionId)
        : record.collectionId === collectionId;
    const items: TrackData[] = [];
    const waypoints = dump.places.filter(inFolder).map(waypoint);
    if (waypoints.length > 0) items.push({ segments: [], waypoints });
    for (const track of dump.tracks) {
      const data = inFolder(track) ? parsed.get(track.id) : undefined;
      if (data) items.push(data);
    }
    return items;
  };
  const asFolder = (collection: CollectionRecord): KmlFolder => ({
    name: collection.name,
    items: itemsIn(collection.id),
    children: dump.collections.filter((c) => c.parentId === collection.id).map(asFolder),
  });

  const kml = yield* stageSteps(
    buildKmlTreeSteps({
      name: 'Atlas',
      items: itemsIn(null),
      // Folders with a missing parent are roots, matching how the lists render.
      children: dump.collections
        .filter((c) => c.parentId === null || !ids.has(c.parentId))
        .map(asFolder),
    }),
    0.8,
    0.9,
  );
  const doc = { name: 'doc.kml', data: new TextEncoder().encode(kml) };
  return yield* stageSteps(zipSteps([doc]), 0.9, 1);
}

/**
 * The data a scenario starts with, written through the app's own storage and GPX packages into a
 * database file the emulator is then given (`installDatabase` in `device.mjs`). A schema change
 * therefore reaches the seeds by itself, and a seed the app could not have written fails here,
 * in the gate (`seed.test.mjs`), not twenty minutes into a device run.
 */
import { rmSync } from 'node:fs';

import { QUICK_ACCESS_TAG } from '@atlas/app-hooks';
import { buildGpx, computeTrackStats } from '@atlas/gpx';
import { AtlasStorage } from '@atlas/storage';
import { createNodeSqlDriver } from '@atlas/storage/node';

/** The names the fixture backend and the typed searches use. */
const PLACE = { name: 'E2E Saved Place', address: 'Fixture, Norway', lat: 59.876, lng: 10.55 };
const FOLDER_NAME = 'regression folder';
const TRACK_NAME = 'regression track';
/** Asker to Oslo, roughly the drive the fixture backend plans. */
const TRACK_POINTS = Array.from({ length: 20 }, (_, i) => ({
  lat: 59.8337 + i * 0.00426,
  lng: 10.4348 + i * 0.01571,
  ele: 100 + (i % 5) * 10,
}));

/**
 * Create `file` holding exactly what is asked for, and return the ids.
 *
 * `server` null leaves the app on its built-in backend. `camera` is the view it opens on. `quickAccess` pins the place; the folder
 * holds the track when both are asked for, and never the place.
 */
export async function seedLibrary(
  file,
  {
    server = null,
    camera = null,
    place = false,
    quickAccess = false,
    folder = false,
    track = false,
  } = {},
) {
  rmSync(file, { force: true });
  const storage = new AtlasStorage(createNodeSqlDriver(file));
  try {
    await storage.init();
    if (server) await storage.setSetting('local.server.origin', server);
    if (camera) await storage.setSetting('local.map.camera', JSON.stringify(camera));
    const ids = {};
    if (folder) ids.folderId = (await storage.createCollection(FOLDER_NAME)).id;
    if (place) {
      const tags = quickAccess ? [QUICK_ACCESS_TAG] : [];
      ids.placeId = (await storage.createPlace({ ...PLACE, tags })).id;
    }
    if (track) {
      const data = { name: TRACK_NAME, segments: [TRACK_POINTS], waypoints: [] };
      const record = await storage.createTrack({
        name: TRACK_NAME,
        gpx: buildGpx(data),
        stats: { ...computeTrackStats(data), durationMs: 780_000 },
        // What `plannedRouteMetadata` writes for a saved drive.
        tags: ['atlas-profile:car'],
        collectionId: ids.folderId ?? null,
      });
      ids.trackId = record.id;
    }
    return ids;
  } finally {
    await storage.close();
  }
}

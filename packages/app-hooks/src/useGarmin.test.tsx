// @vitest-environment jsdom
import { AtlasStorage, type TrackRecord } from '@atlas/storage';
import { createNodeSqlDriver } from '@atlas/storage/node';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { slicedTransfer } from './libraryTransfer.js';
import { garminResendDevice, useGarmin } from './useGarmin.js';
import type { SyncState } from './useSync.js';
import type { UserData } from './useUserData.js';

const summarizeGpx = (gpx: string) => slicedTransfer.run({ kind: 'track-summary', gpx });

const GPX = `<?xml version="1.0"?><gpx><trk><name>Morning run</name><trkseg>
<trkpt lat="59.9" lon="10.7"/><trkpt lat="59.91" lon="10.71"/>
</trkseg></trk></gpx>`;

it('imports GPS activities into sport folders and deduplicates by Garmin id', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const refreshAll = vi.fn(async () => {});
  const accountRequest = vi.fn(async (path: string) => {
    if (path.endsWith('/status')) return { connected: true };
    if (path.includes('/activities?start='))
      return {
        activities: [
          { id: '123', name: 'Morning run', date: '2026-10-01', type: 'running' },
          { id: '124', name: 'Indoor ride', date: '2026-10-02', type: 'cycling', hasRoute: false },
        ],
      };
    if (path.includes('/123/gpx')) return { gpx: GPX };
    if (path.includes('/124/gpx')) throw new Error('Indoor ride has no route');
    throw new Error(`Unexpected ${path}`);
  });
  const sync = { email: 'atlas@example.com', accountRequest } as unknown as SyncState;
  const settings = new Map<string, string>();
  const data = {
    storage,
    summarizeGpx,
    refreshAll,
    getSetting: vi.fn(async (key: string) => settings.get(key)),
    setSetting: vi.fn(async (key: string, value: string) => {
      settings.set(key, value);
    }),
  } as unknown as UserData<unknown>;
  const { result } = renderHook(() => useGarmin(sync, data));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.importActivities();
  });
  expect(result.current.lastImport).toEqual({ imported: 1, skipped: 1, errors: 0, sorted: 0 });
  const [track] = await storage.listTracks();
  expect(track?.tags).toEqual(['garmin:123', 'running']);
  expect(await storage.getTrackGpx(track!.id)).toBe(GPX);
  const folders = await storage.listCollections();
  const root = folders.find((folder) => folder.name === 'Garmin activities')!;
  const running = folders.find((folder) => folder.name === 'Running')!;
  expect(folders).toHaveLength(2);
  expect([root.parentId, running.parentId]).toEqual([null, root.id]);
  expect(track!.collectionId).toBe(running.id);
  await act(async () => {
    await result.current.importActivities();
  });
  expect(result.current.lastImport).toEqual({ imported: 0, skipped: 2, errors: 0, sorted: 0 });
  expect(await storage.listTracks()).toHaveLength(1);
  expect(refreshAll).toHaveBeenCalledTimes(2);
  await storage.close();
});

it('continues activity history in batches and can restart at the newest activity', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const starts: number[] = [];
  const settings = new Map<string, string>();
  const accountRequest = vi.fn(async (path: string) => {
    if (path.endsWith('/status')) return { connected: true };
    if (path.includes('/activities?start=')) {
      const start = Number(new URL(path, 'https://atlas.test').searchParams.get('start'));
      starts.push(start);
      return {
        activities:
          start === 0
            ? Array.from({ length: 30 }, (_, index) => ({
                id: String(index + 1),
                name: 'No GPS',
                hasRoute: false,
              }))
            : [{ id: '31', name: 'Older ride', hasRoute: false }],
      };
    }
    throw new Error(`Unexpected ${path}`);
  });
  const sync = { email: 'history@example.com', accountRequest } as unknown as SyncState;
  const data = {
    storage,
    summarizeGpx,
    refreshAll: vi.fn(async () => {}),
    getSetting: vi.fn(async (key: string) => settings.get(key)),
    setSetting: vi.fn(async (key: string, value: string) => {
      settings.set(key, value);
    }),
  } as unknown as UserData<unknown>;
  const { result } = renderHook(() => useGarmin(sync, data));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.importActivities();
  });
  expect(result.current.nextActivityOffset).toBe(30);
  await act(async () => {
    await result.current.importActivities();
  });
  expect(starts).toEqual([0, 30]);
  expect(result.current.historyComplete).toBe(true);
  await act(async () => {
    await result.current.restartActivityImport();
  });
  expect(result.current.nextActivityOffset).toBe(0);
  await storage.close();
});

function fakeData(storage: AtlasStorage, tracks: { current: TrackRecord[] }) {
  const settings = new Map<string, string>();
  return {
    storage,
    get tracks() {
      return tracks.current;
    },
    summarizeGpx,
    refreshAll: vi.fn(async () => {
      tracks.current = await storage.listTracks();
    }),
    getSetting: vi.fn(async (key: string) => settings.get(key)),
    setSetting: vi.fn(async (key: string, value: string) => {
      settings.set(key, value);
    }),
  } as unknown as UserData<unknown>;
}

it('files activities from before sport folders, leaving ones the user moved alone', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const root = await storage.createCollection('Garmin activities');
  const mine = await storage.createCollection('Favourite runs');
  const old = (id: string, type: string, collectionId: string) =>
    storage.createTrack({ name: id, gpx: GPX, collectionId, tags: [`garmin:${id}`, type] });
  const skate = await old('1', 'skating_ws', root.id);
  const trail = await old('2', 'trail_running', root.id);
  const road = await old('3', 'running', root.id);
  const kept = await old('4', 'running', mine.id);
  const accountRequest = vi.fn(async (path: string) => {
    if (path.endsWith('/status')) return { connected: true };
    if (path.includes('/activities?start=')) return { activities: [] };
    throw new Error(`Unexpected ${path}`);
  });
  const sync = { email: 'sort@example.com', accountRequest } as unknown as SyncState;
  const { result } = renderHook(() => useGarmin(sync, fakeData(storage, { current: [] })));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.importActivities();
  });
  expect(result.current.lastImport).toEqual({ imported: 0, skipped: 0, errors: 0, sorted: 3 });
  const folders = await storage.listCollections();
  const folderOf = async (id: string) => {
    const track = (await storage.listTracks()).find((item) => item.id === id)!;
    const folder = folders.find((item) => item.id === track.collectionId)!;
    return [folder.name, folder.parentId === root.id];
  };
  expect(await folderOf(skate.id)).toEqual(['Skating', true]);
  expect(await folderOf(trail.id)).toEqual(['Running', true]);
  expect(await folderOf(road.id)).toEqual(['Running', true]);
  expect(await folderOf(kept.id)).toEqual(['Favourite runs', false]);
  expect(folders.filter((folder) => folder.name === 'Running')).toHaveLength(1);
  await storage.close();
});

it('manages Garmin courses and saves a copy into the course sport folder', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const calls: [string, unknown, unknown][] = [];
  const accountRequest = vi.fn(async (path: string, body?: unknown, method?: string) => {
    calls.push([path, body, method]);
    if (path.endsWith('/status')) return { connected: true };
    if (path === '/api/garmin/devices') return { devices: [{ id: '456', name: 'Fenix' }] };
    if (path === '/api/garmin/courses')
      return {
        courses: [
          { id: '1', name: 'Old loop', type: 'hiking', distanceM: 5000, ascentM: 100, updated: 1 },
          {
            id: '2',
            name: '18k',
            type: 'trail_running',
            distanceM: 18028,
            ascentM: 536,
            updated: 9,
          },
        ],
      };
    if (path === '/api/garmin/courses/2/gpx') return { gpx: GPX };
    if (['/api/garmin/courses/1', '/api/garmin/courses/2'].includes(path) && method === 'DELETE')
      return { deleted: true };
    if (path === '/api/garmin/courses/2' && method === 'PATCH') return { updated: true };
    if (path === '/api/garmin/courses/2/send') return { queued: true };
    throw new Error(`Unexpected ${path}`);
  });
  const sync = { email: 'courses@example.com', accountRequest } as unknown as SyncState;
  const tracks = { current: [] as TrackRecord[] };
  const data = fakeData(storage, tracks);
  const { result, rerender } = renderHook(() => useGarmin(sync, data));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.loadCourses();
    await result.current.loadDevices();
  });
  expect(result.current.courses?.map((course) => course.id)).toEqual(['2', '1']);

  let trackId: string | null = null;
  await act(async () => {
    trackId = await result.current.saveCourse('2');
  });
  rerender();
  const [saved] = await storage.listTracks();
  expect(saved).toMatchObject({
    id: trackId,
    name: '18k',
    tags: ['garmin-course:2', 'trail_running'],
  });
  const folders = await storage.listCollections();
  const folder = folders.find((item) => item.id === saved!.collectionId)!;
  expect([folder.name, folders.find((item) => item.id === folder.parentId)?.name]).toEqual([
    'Running',
    'Garmin courses',
  ]);
  expect(result.current.savedCourses.get('2')).toBe(trackId);
  await act(async () => {
    expect(await result.current.saveCourse('2')).toBe(trackId);
  });
  expect(await storage.listTracks()).toHaveLength(1);

  await act(async () => {
    expect(await result.current.renameCourse('2', ' Ridge 18k ')).toBe(true);
    expect(await result.current.setCourseSport('2', 'hiking')).toBe(true);
    expect(await result.current.sendCourse('2', '456')).toBe(true);
  });
  expect(result.current.courses?.find((course) => course.id === '2')).toMatchObject({
    name: 'Ridge 18k',
    type: 'hiking',
  });
  expect(result.current.courseNotice).toBe(
    'Queued for Fenix. It arrives on the next sync with Garmin Connect.',
  );
  expect(result.current.deliveries.get('2')).toMatchObject({ deviceName: 'Fenix' });
  expect(await data.getSetting('garmin.delivery.2')).toContain('Fenix');
  await act(async () => {
    await result.current.loadCourses();
  });
  expect(result.current.deliveries.get('2')).toMatchObject({ deviceName: 'Fenix' });
  expect(calls).toContainEqual(['/api/garmin/courses/2', { name: 'Ridge 18k' }, 'PATCH']);
  expect(calls).toContainEqual(['/api/garmin/courses/2/send', { deviceId: '456' }, undefined]);

  await act(async () => {
    expect(await result.current.deleteCourse('1')).toBe(true);
  });
  expect(result.current.courses?.map((course) => course.id)).toEqual(['2']);
  expect(result.current.courseNotice).toBe(
    'Deleted “Old loop” from Garmin Connect. Remove any watch copy there too.',
  );
  // Deleting on Garmin never touches the Atlas copy.
  expect(await storage.listTracks()).toHaveLength(1);

  accountRequest.mockRejectedValueOnce(
    new Error('Garmin is still processing this course; try again in a minute'),
  );
  await act(async () => {
    expect(await result.current.deleteCourse('2')).toBe(false);
  });
  expect(result.current.courseError).toBe(
    'Garmin is still processing this course; try again in a minute',
  );
  expect(result.current.courses?.map((course) => course.id)).toEqual(['2']);
  expect(result.current.pendingCourseId).toBeNull();
  await act(async () => {
    expect(await result.current.deleteCourse('2')).toBe(true);
  });
  expect(await data.getSetting('garmin.delivery.2')).toBe('');
  await storage.close();
});

it('replaces an edited course: new course first, old one only after a confirm', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const calls: [string, unknown, unknown][] = [];
  const accountRequest = vi.fn(async (path: string, body?: unknown, method?: string) => {
    calls.push([path, body, method]);
    if (path.endsWith('/status')) return { connected: true };
    if (path === '/api/garmin/devices')
      return {
        devices: [
          { id: '455', name: 'Edge' },
          { id: '456', name: 'Fenix' },
        ],
      };
    if (path === '/api/garmin/courses')
      return {
        courses: [
          { id: '2', name: 'Lake', type: 'skating_ws', distanceM: 1, ascentM: 0, updated: 9 },
        ],
      };
    if (path === '/api/garmin/courses/2/gpx') return { gpx: GPX };
    if (path === '/api/garmin/courses/2/send') return { queued: true };
    if (path === '/api/garmin/course') return { id: 77, url: 'u', queued: true };
    if (path === '/api/garmin/courses/2' && method === 'DELETE') return { deleted: true };
    throw new Error(`Unexpected ${path}`);
  });
  const sync = { email: 'edit@example.com', accountRequest } as unknown as SyncState;
  const tracks = { current: [] as TrackRecord[] };
  const data = fakeData(storage, tracks);
  const { result, rerender } = renderHook(() => useGarmin(sync, data));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.loadCourses();
    await result.current.loadDevices();
    await result.current.sendCourse('2', '456');
  });
  expect(garminResendDevice(result.current.deliveries.get('2'), result.current.devices)).toBe(
    '456',
  );
  // Deliveries recorded before device ids were kept still find the watch by name.
  expect(
    garminResendDevice(
      { deviceName: 'Fenix', queuedAt: 1, courseUpdated: null },
      result.current.devices,
    ),
  ).toBe('456');

  await act(async () => {
    expect(await result.current.startCourseEdit('2')).toMatchObject({ id: '2', name: 'Lake' });
  });
  rerender();
  const oldTrackId = result.current.courseEdit!.trackId;
  const path = {
    points: [
      { lat: 59.9, lng: 10.7 },
      { lat: 59.92, lng: 10.72 },
    ],
    distanceM: 2500,
    timeMs: 1,
    ascentM: 0,
    descentM: 0,
  };
  await act(async () => {
    expect(await result.current.replaceCourse(path, 'hike', '456')).toBe(true);
  });
  const upload = calls.find(([url]) => url === '/api/garmin/course')![1] as Record<string, string>;
  expect(upload).toMatchObject({ name: 'Lake', profile: 'hike', sportOf: '2', deviceId: '456' });
  expect(result.current.replacement).toEqual({
    oldId: '2',
    newId: '77',
    name: 'Lake',
    queuedTo: 'Fenix',
  });
  expect(result.current.courseEdit).toBeNull();
  // Nothing was deleted on Garmin yet.
  expect(calls.some(([, , method]) => method === 'DELETE')).toBe(false);
  const all = await storage.listTracks();
  const fresh = all.find((track) => track.tags.includes('garmin-course:77'))!;
  const old = all.find((track) => track.id === oldTrackId)!;
  expect(fresh.collectionId).toBe(old.collectionId);
  expect(old).toMatchObject({ name: 'Lake (before edit)', tags: ['skating_ws'], visible: false });
  rerender();
  expect(result.current.savedCourses.get('77')).toBe(fresh.id);
  expect(result.current.deliveries.get('77')).toMatchObject({ deviceId: '456' });

  await act(async () => {
    expect(await result.current.deleteReplacedCourse()).toBe(true);
  });
  expect(calls).toContainEqual(['/api/garmin/courses/2', undefined, 'DELETE']);
  expect(result.current.replacement).toBeNull();
  expect(result.current.deliveries.has('2')).toBe(false);
  await storage.close();
});

it('checks for new activities from the newest until it reaches known ones, on a schedule', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const storage = new AtlasStorage(createNodeSqlDriver());
    await storage.init();
    // Garmin's newest-first list: 31 new runs, then one Atlas already has, then older history.
    // The page holding the known one is still imported whole (30 + 29), and the same check
    // goes on back into the history no import has reached yet (the last 10).
    const all = Array.from({ length: 70 }, (_, index) => ({
      id: String(1000 - index),
      name: `Run ${index}`,
      date: '2026-10-01',
      type: 'running',
    }));
    await storage.createTrack({
      name: 'Known',
      gpx: GPX,
      stats: {},
      collectionId: null,
      notes: '',
      tags: [`garmin:${all[31]!.id}`],
    });
    const pages: number[] = [];
    const accountRequest = vi.fn(async (path: string) => {
      if (path.endsWith('/status')) return { connected: true };
      const start = /start=(\d+)/.exec(path);
      if (start) {
        pages.push(Number(start[1]));
        return { activities: all.slice(Number(start[1]), Number(start[1]) + 30) };
      }
      if (path.endsWith('/gpx')) return { gpx: GPX };
      throw new Error(`Unexpected ${path}`);
    });
    const settings = new Map<string, string>([['local.garmin.autoImport', 'daily']]);
    const sync = {
      email: 'atlas@example.com',
      accountRequest,
      lastSyncAt: Date.now(),
    } as unknown as SyncState;
    const data = {
      storage,
      summarizeGpx,
      refreshAll: vi.fn(async () => {}),
      getSetting: vi.fn(async (key: string) => settings.get(key)),
      setSetting: vi.fn(async (key: string, value: string) => {
        settings.set(key, value);
      }),
    } as unknown as UserData<unknown>;
    const { result } = renderHook(() => useGarmin(sync, data));
    // Never checked on this device, so the schedule is already due.
    await waitFor(() => expect(result.current.lastImport).not.toBeNull());
    expect(pages).toEqual([0, 30, 60]);
    expect(result.current.lastImport).toMatchObject({ imported: 69, skipped: 1 });
    expect(result.current.autoImport).toBe('daily');
    expect(result.current.historyComplete).toBe(true);
    expect(settings.get('local.garmin.historyComplete.atlas@example.com')).toBe('1');
    const checked = result.current.lastActivityCheck!;
    expect(checked).toBeGreaterThan(0);
    // Nothing more until a day has passed.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(23 * 3_600_000);
    });
    expect(pages).toEqual([0, 30, 60]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    });
    // The next day: the newest page holds known activities and history is complete — one call.
    await waitFor(() => expect(pages).toEqual([0, 30, 60, 0]));
  } finally {
    vi.useRealTimers();
  }
});

it('fills in older history a few pages per check until it reaches the oldest', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  const all = Array.from({ length: 400 }, (_, index) => ({
    id: String(5000 - index),
    name: `Run ${index}`,
    date: '2026-10-01',
    type: 'running',
    hasRoute: false,
  }));
  // The newest 30 are already in Atlas (one known is enough to stop the new-activity pass).
  await storage.createTrack({
    name: 'Known',
    gpx: GPX,
    stats: {},
    collectionId: null,
    notes: '',
    tags: [`garmin:${all[0]!.id}`],
  });
  const pages: number[] = [];
  const accountRequest = vi.fn(async (path: string) => {
    if (path.endsWith('/status')) return { connected: true };
    const start = /start=(\d+)/.exec(path);
    if (start) {
      pages.push(Number(start[1]));
      return { activities: all.slice(Number(start[1]), Number(start[1]) + 30) };
    }
    throw new Error(`Unexpected ${path}`);
  });
  const settings = new Map<string, string>();
  const sync = {
    email: 'atlas@example.com',
    accountRequest,
    lastSyncAt: null,
  } as unknown as SyncState;
  const data = {
    storage,
    summarizeGpx,
    refreshAll: vi.fn(async () => {}),
    getSetting: vi.fn(async (key: string) => settings.get(key)),
    setSetting: vi.fn(async (key: string, value: string) => {
      settings.set(key, value);
    }),
  } as unknown as UserData<unknown>;
  const { result } = renderHook(() => useGarmin(sync, data));
  await waitFor(() => expect(result.current.connected).toBe(true));
  await act(async () => {
    await result.current.checkNewActivities();
  });
  expect(pages).toEqual([0, 30, 60, 90, 120, 150]);
  expect(result.current.historyComplete).toBe(false);
  expect(result.current.nextActivityOffset).toBe(180);
  pages.length = 0;
  await act(async () => {
    await result.current.checkNewActivities();
  });
  // 400 activities: the last page (390) is short, so history is complete.
  expect(pages).toEqual([0, 180, 210, 240, 270, 300]);
  await act(async () => {
    await result.current.checkNewActivities();
  });
  expect(pages.slice(6)).toEqual([0, 330, 360, 390]);
  expect(result.current.historyComplete).toBe(true);
  expect(result.current.nextActivityOffset).toBe(0);
});

it('reads its schedule once local storage has opened, not before', async () => {
  const storage = new AtlasStorage(createNodeSqlDriver());
  await storage.init();
  await storage.setSetting('local.garmin.autoImport', 'sixHours');
  const accountRequest = vi.fn(async () => ({ connected: true }));
  const sync = {
    email: 'atlas@example.com',
    accountRequest,
    lastSyncAt: null,
  } as unknown as SyncState;
  // useUserData's getSetting keeps one identity and answers null until storage has opened.
  let open = false;
  const getSetting = async (key: string) => (open ? storage.getSetting(key) : null);
  const data = (ready: boolean) =>
    ({
      storage: ready ? storage : null,
      summarizeGpx,
      refreshAll: vi.fn(async () => {}),
      getSetting,
      setSetting: vi.fn(async () => true),
    }) as unknown as UserData<unknown>;
  const { result, rerender } = renderHook(({ ready }) => useGarmin(sync, data(ready)), {
    initialProps: { ready: false },
  });
  await waitFor(() => expect(result.current.connected).toBe(true));
  expect(result.current.autoImport).toBe('off');
  open = true;
  rerender({ ready: true });
  await waitFor(() => expect(result.current.autoImport).toBe('sixHours'));
});

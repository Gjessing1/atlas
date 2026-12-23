import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isQuickAccess, libraryTrackSport } from '@atlas/app-hooks';
import { AtlasStorage } from '@atlas/storage';
import { createNodeSqlDriver } from '@atlas/storage/node';
import { afterAll, describe, expect, it } from 'vitest';

import { selectScenarios } from './select.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { seedLibrary } from './seed.mjs';

const folder = mkdtempSync(join(tmpdir(), 'atlas-seed-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function reopen(file) {
  const storage = new AtlasStorage(createNodeSqlDriver(file));
  await storage.init();
  return storage;
}

describe('seedLibrary', () => {
  it('writes records the app reads back as its own', async () => {
    const file = join(folder, 'full.db');
    const ids = await seedLibrary(file, {
      server: 'http://10.0.2.2:3199',
      place: true,
      quickAccess: true,
      folder: true,
      track: true,
    });
    const storage = await reopen(file);
    const [place] = await storage.listPlaces();
    const [track] = await storage.listTracks();
    expect(place).toMatchObject({ id: ids.placeId, collectionId: null });
    expect(isQuickAccess(place)).toBe(true);
    expect(track).toMatchObject({ id: ids.trackId, collectionId: ids.folderId });
    // The typed search filters on this sport.
    expect(libraryTrackSport(track)).toBe('Driving');
    expect(track.stats.distanceM).toBeGreaterThan(10_000);
    expect(await storage.getSetting('local.server.origin')).toBe('http://10.0.2.2:3199');
    await storage.close();
  });

  it('replaces what an earlier scenario left, and holds only what was asked for', async () => {
    const file = join(folder, 'reused.db');
    await seedLibrary(file, { place: true, folder: true });
    expect(await seedLibrary(file)).toEqual({});
    const storage = await reopen(file);
    expect(await storage.listPlaces()).toEqual([]);
    expect(await storage.listCollections()).toEqual([]);
    expect(await storage.getSetting('local.server.origin')).toBeNull();
    await storage.close();
  });
});

describe('selectScenarios', () => {
  it('runs everything unless told otherwise, and keeps the listed order', () => {
    expect(selectScenarios(SCENARIOS, [])).toEqual({ selected: SCENARIOS, list: false });
    const some = selectScenarios(SCENARIOS, ['--only', 'transit,links']);
    expect(some.selected.map(({ name }) => name)).toEqual(['links', 'transit']);
  });

  it('refuses a name it does not know rather than passing with nothing run', () => {
    expect(() => selectScenarios(SCENARIOS, ['--only', 'tranist'])).toThrow(/tranist/);
    expect(() => selectScenarios(SCENARIOS, ['--only', ''])).toThrow();
    expect(() => selectScenarios(SCENARIOS, ['--ony', 'road'])).toThrow(/--ony/);
  });

  it('has one name and one folder per scenario', () => {
    const names = SCENARIOS.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z-]+$/);
  });
});

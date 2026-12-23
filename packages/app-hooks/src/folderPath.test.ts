import type { CollectionRecord } from '@atlas/storage';
import { describe, expect, it } from 'vitest';

import { folderPath, type FlatFolder } from './useCollectionTree.js';

const flat = (id: string, name: string, depth: number): FlatFolder => ({
  folder: { id, name } as CollectionRecord,
  depth,
});

const folders = [
  flat('out', 'Outdoor activities', 0),
  flat('walk', 'Walking', 1),
  flat('forest', 'Forest', 2),
  flat('ski', 'Skiing', 1),
  flat('town', 'Town', 0),
];

describe('folderPath', () => {
  it('names every ancestor, and no sibling passed on the way up', () => {
    expect(folderPath(folders, 'forest')).toBe('Outdoor activities / Walking / Forest');
    expect(folderPath(folders, 'ski')).toBe('Outdoor activities / Skiing');
    expect(folderPath(folders, 'town')).toBe('Town');
  });

  it('is null for no folder, and for one that no longer exists', () => {
    expect(folderPath(folders, null)).toBeNull();
    expect(folderPath(folders, 'deleted')).toBeNull();
  });
});

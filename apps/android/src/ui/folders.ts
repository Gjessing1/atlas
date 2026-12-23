import { buildCollectionTree, flattenCollectionTree } from '@atlas/app-hooks';
import type { CollectionRecord } from '@atlas/storage';

/** One folder in depth-first order, with how deep it is nested. */
export interface FlatFolder {
  folder: CollectionRecord;
  depth: number;
}

/**
 * Folders flattened depth-first, with their nesting depth (for indented
 * pickers). A thin wrapper over the shared tree model, so a folder picker and
 * the collections list can never disagree about the hierarchy.
 */
export function flattenFolders(collections: CollectionRecord[]): FlatFolder[] {
  return flattenCollectionTree(buildCollectionTree({ collections }));
}

/**
 * "Outdoor activities / Walking" for a folder in a flattened list, or null when
 * the list does not hold it. Depth-first order puts every parent before its
 * children, so the ancestors are the nearest shallower rows above it.
 */
export function folderPath(folders: readonly FlatFolder[], id: string | null): string | null {
  const at = folders.findIndex(({ folder }) => folder.id === id);
  if (at < 0) return null;
  const names = [folders[at]!.folder.name];
  let { depth } = folders[at]!;
  for (let i = at - 1; i >= 0 && depth > 0; i -= 1) {
    if (folders[i]!.depth >= depth) continue;
    names.unshift(folders[i]!.folder.name);
    ({ depth } = folders[i]!);
  }
  return names.join(' / ');
}

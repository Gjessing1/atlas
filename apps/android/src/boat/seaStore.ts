import type { SeaStore } from '@atlas/app-hooks';
import * as FileSystem from 'expo-file-system/legacy';

const uriOf = (key: string) => `${FileSystem.documentDirectory}${key}-v1.json`;

/**
 * Speed limits and warnings kept as files, not in the cache folder: the phone
 * empties that when space runs low, and the skerries have no coverage.
 */
export const seaStore: SeaStore = {
  read: (key) => FileSystem.readAsStringAsync(uriOf(key)).catch(() => null),
  // By way of a scratch file: an app killed mid-write keeps the previous copy.
  write: async (key, value) => {
    const uri = uriOf(key);
    await FileSystem.writeAsStringAsync(`${uri}.tmp`, value);
    await FileSystem.moveAsync({ from: `${uri}.tmp`, to: uri });
  },
};

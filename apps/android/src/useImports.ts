import { useSavePermit } from '@atlas/app-hooks';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback } from 'react';

import type { ImportOptions, ImportResult, UserData } from './useUserData';

/** Bringing files and Inatur permit areas into the library. */
export function useImports(serverOrigin: string, data: UserData) {
  // Pick GPX/KML/KMZ files from the device and import them (parser validates by
  // name/content, so we allow any type through the picker). `options` carries
  // the folder the sheet asked for; backups keep their own structure regardless.
  const { importFiles } = data;
  const importTracks = useCallback(
    async (options?: ImportOptions) => {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return null;
      return importFiles(
        res.assets.map((a) => ({ name: a.name, uri: a.uri })),
        options,
      );
    },
    [importFiles],
  );

  // The older Tracks entry uses the same area-overlay save and keeps its
  // existing import-summary contract for the status line.
  const savePermit = useSavePermit(serverOrigin, data);
  const importInatur = useCallback(
    async (input: string, options?: ImportOptions): Promise<ImportResult | null> => {
      const track = await savePermit(input, options);
      return track
        ? { tracks: [track], places: [], errors: [], restored: null, cancelled: false }
        : null;
    },
    [savePermit],
  );

  return { importTracks, importInatur };
}

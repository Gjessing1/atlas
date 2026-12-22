import {
  assertFileSize,
  useUserData as useSharedUserData,
  type UserData as SharedUserData,
  type UserDataPlatform,
} from '@atlas/app-hooks';
import { File } from 'expo-file-system';

import { openStorage } from './db';
import { shareText } from './share';

/** A file handed to the importer (from expo-document-picker); name drives the parser. */
export interface PickedFile {
  name: string;
  uri: string;
}

export type { ImportOptions, ImportResult } from '@atlas/app-hooks';
export type UserData = SharedUserData<PickedFile>;

const MB = 1024 * 1024;

/**
 * Android configuration of the shared useUserData (@atlas/app-hooks): the
 * device's native SQLite (see ./db.ts), expo-document-picker files read
 * natively, exports through the OS share sheet (full export as the
 * JSON dump — no binary zip over the share-text bridge).
 *
 * There is no worker: Hermes has none, so parsing takes the default path, in
 * slices on the JS thread with taps and redraws let in between.
 */
const platform: UserDataPlatform<PickedFile> = {
  openStorage,
  readFile: async ({ name, uri }, maxBytes) => {
    const file = new File(uri);
    assertFileSize(file.size, maxBytes);
    // Text is decoded natively; in JS that alone costs more than parsing it.
    return /\.(gpx|kml|json)$/i.test(name) ? file.text() : file.bytes();
  },
  // Measured on Hermes in the emulator (2026-12): a 21 MB recording takes ~5 s and holds the
  // thread for at most 43 ms at a time. The exception is a JSON backup, whose JSON.parse cannot
  // pause: ~290 ms for the same 21 MB. That is what keeps these below the web app's limits.
  transferLimits: { fileBytes: 64 * MB, expandedBytes: 128 * MB },
  saveTextFile: (name, body) => shareText(name, body),
};

export function useUserData(): UserData {
  return useSharedUserData(platform);
}

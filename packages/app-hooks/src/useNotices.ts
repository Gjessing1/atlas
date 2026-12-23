import { useEffect } from 'react';

import type { UserData } from './useUserData.js';

const WRITE_ERROR_MS = 8_000;
/**
 * Long enough to notice a mistake, short enough that the notice is not permanent chrome.
 * Deletes ask no questions, so this is the only way back from one.
 */
const UNDO_MS = 10_000;

/** Take the failed-write and undo notices down by themselves; a newer one restarts its clock. */
export function useNoticeExpiry<TFile>(
  data: Pick<UserData<TFile>, 'writeError' | 'clearWriteError' | 'undoable' | 'clearUndoable'>,
): void {
  const { writeError, clearWriteError, undoable, clearUndoable } = data;
  useEffect(() => {
    if (!writeError) return;
    const timer = setTimeout(clearWriteError, WRITE_ERROR_MS);
    return () => clearTimeout(timer);
  }, [writeError, clearWriteError]);
  useEffect(() => {
    if (!undoable) return;
    const timer = setTimeout(clearUndoable, UNDO_MS);
    return () => clearTimeout(timer);
  }, [undoable, clearUndoable]);
}

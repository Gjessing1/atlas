import { tr } from '@atlas/core';
import { useNoticeExpiry } from '@atlas/app-hooks';

import { StorageBanner } from './StorageBanner.js';
import type { UserData } from './useUserData.js';

/** What storage has to say: it could not open, a write failed, or a delete can be undone. */
export function Notices({ data }: { data: UserData }) {
  useNoticeExpiry(data);
  const { writeError, clearWriteError, undoable, clearUndoable } = data;
  return (
    <>
      <StorageBanner storage={data} />
      {writeError && (
        <div className="write-error-toast" role="alert">
          <span>{tr('{writeError} — the change was not saved.', { writeError })}</span>
          <button type="button" onClick={clearWriteError} aria-label={tr('Dismiss')}>
            ✕
          </button>
        </div>
      )}
      {undoable && (
        <div className="undo-toast" role="status">
          <span>{undoable.message}</span>
          <button type="button" className="undo-action" onClick={() => void undoable.undo()}>
            {tr('Undo')}
          </button>
          <button type="button" onClick={clearUndoable} aria-label={tr('Dismiss')}>
            ✕
          </button>
        </div>
      )}
    </>
  );
}

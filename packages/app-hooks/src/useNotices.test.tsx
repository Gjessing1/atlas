import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useNoticeExpiry } from './useNotices.js';

afterEach(() => vi.useRealTimers());

describe('useNoticeExpiry', () => {
  it('takes each notice down by itself, and restarts for a newer one', () => {
    vi.useFakeTimers();
    const clearWriteError = vi.fn();
    const clearUndoable = vi.fn();
    const undo = (message: string) => ({ message, undo: () => Promise.resolve() });
    const { rerender } = renderHook(useNoticeExpiry, {
      initialProps: {
        writeError: 'Disk full',
        clearWriteError,
        undoable: undo('Deleted A'),
        clearUndoable,
      },
    });
    vi.advanceTimersByTime(7_999);
    expect(clearWriteError).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(clearWriteError).toHaveBeenCalledTimes(1);

    rerender({
      writeError: 'Disk full',
      clearWriteError,
      undoable: undo('Deleted B'),
      clearUndoable,
    });
    vi.advanceTimersByTime(9_999);
    expect(clearUndoable).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(clearUndoable).toHaveBeenCalledTimes(1);
  });
});

import { useEffect, useRef } from 'react';

/**
 * Escape closes the open drawer, as its close button does. It waits its turn
 * behind everything stacked on top: a quick switcher or row menu marks the
 * key handled, a field keeps Escape for clearing itself, and a modal dialog
 * or confirmation owns it outright.
 */
export function useDrawerEscape(open: boolean, close: () => void): void {
  // Latest callback without re-subscribing on every render of the caller.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const from = event.target instanceof Element ? event.target : null;
      if (from?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[aria-modal="true"], [role="alertdialog"]')) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
}

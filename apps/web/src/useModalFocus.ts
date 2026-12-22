import { useEffect, useRef } from 'react';

/**
 * What `aria-modal` promises and the browser does not do: focus moves into the
 * dialog, Tab stays inside it, and closing hands focus back to the control that
 * opened it instead of dropping it at the top of the page.
 *
 * Put the ref on the dialog and give it `tabIndex={-1}`. A dialog that wants a
 * particular field focused does that in its own effect after calling this hook.
 */
export function useModalFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    if (!dialog.contains(opener)) dialog.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const stops = [
        ...dialog.querySelectorAll<HTMLElement>(
          'a[href], button, input, select, textarea, summary, [tabindex]',
        ),
      ].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.offsetParent !== null);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      const at = document.activeElement;
      if (event.shiftKey ? at === first || at === dialog : at === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return ref;
}

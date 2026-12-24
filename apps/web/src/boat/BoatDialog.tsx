import { useEffect, useRef, type ReactNode } from 'react';

import { useModalFocus } from '../useModalFocus.js';

export interface BoatDialogAction {
  label: string;
  onPick: () => void;
  danger?: boolean;
}

/**
 * A question on the boat screen, answered with thumb-sized buttons. Keeping
 * things as they are is always last, and has the focus.
 */
export function BoatDialog({
  title,
  body,
  children,
  actions = [],
  keepLabel,
  onClose,
}: {
  title: string;
  body?: string | undefined;
  /** Controls of its own, between the text and the buttons. */
  children?: ReactNode;
  actions?: readonly BoatDialogAction[];
  keepLabel: string;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const keepRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const question = !children;
  // Once: the panel behind redraws every second, which must not pull the focus
  // out of a field.
  useEffect(() => {
    if (question) keepRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [question]);
  return (
    <div className="confirm-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="confirm-dialog boat-dialog"
        role={children ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="confirm-title">{title}</p>
        {body && <p className="confirm-body">{body}</p>}
        {children}
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={action.danger ? 'boat-button danger' : 'boat-button'}
            onClick={() => {
              onClose();
              action.onPick();
            }}
          >
            {action.label}
          </button>
        ))}
        <button type="button" className="boat-button" ref={keepRef} onClick={onClose}>
          {keepLabel}
        </button>
      </div>
    </div>
  );
}

import { useEffect, useRef } from 'react';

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
  actions,
  keepLabel,
  onClose,
}: {
  title: string;
  body?: string | undefined;
  actions: readonly BoatDialogAction[];
  keepLabel: string;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="confirm-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="confirm-dialog boat-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="confirm-title">{title}</p>
        {body && <p className="confirm-body">{body}</p>}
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

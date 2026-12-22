import { searchLucideIcons, type LucideIconId } from '@atlas/core';
import { useState } from 'react';
import { LucideIcon } from './LucideIcon.js';

/**
 * Choose an icon: a search field over a grid. It knows nothing about what the
 * icon is for, so any editor can show it inside its own dialog.
 */
export function LucideIconPicker({
  value,
  onPick,
}: {
  value: LucideIconId | null;
  onPick: (icon: LucideIconId) => void;
}) {
  const [query, setQuery] = useState('');
  const icons = searchLucideIcons(query);
  return (
    <>
      <label className="row-dialog-field">
        Search icons
        <input type="search" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      </label>
      <div className="lucide-icon-grid" role="group" aria-label="Icons">
        {icons.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={id === value ? 'current' : undefined}
            aria-label={label}
            aria-pressed={id === value}
            title={label}
            onClick={() => onPick(id)}
          >
            <LucideIcon id={id} />
          </button>
        ))}
      </div>
      {icons.length === 0 && (
        <p className="confirm-body" role="status">
          No icon matches.
        </p>
      )}
    </>
  );
}

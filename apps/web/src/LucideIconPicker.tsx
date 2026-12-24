import { lucideIconSections, type LucideIconId, tr } from '@atlas/core';
import { Fragment, useState } from 'react';
import { LucideIcon } from './LucideIcon.js';

/**
 * Choose an icon: a search field over the icons by category, led by the ones
 * already in use. It knows nothing about what the icon is for, so any editor can
 * show it inside its own dialog.
 */
export function LucideIconPicker({
  value,
  recent,
  onPick,
}: {
  value: LucideIconId | null;
  /** From `recentLucideIcons`. */
  recent: readonly LucideIconId[];
  onPick: (icon: LucideIconId) => void;
}) {
  const [query, setQuery] = useState('');
  const sections = lucideIconSections(query, recent);
  return (
    <>
      <label className="row-dialog-field">
        {tr('Search icons')}
        <input type="search" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      </label>
      <div className="lucide-icon-grid" role="group" aria-label={tr('Icons')}>
        {sections.map(({ title, icons }) => (
          <Fragment key={title}>
            {title && <h4>{title}</h4>}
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
          </Fragment>
        ))}
      </div>
      {sections.length === 0 && (
        <p className="confirm-body" role="status">
          {tr('No icon matches.')}
        </p>
      )}
    </>
  );
}

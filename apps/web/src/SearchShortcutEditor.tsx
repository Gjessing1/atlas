import { searchShortcutChoices, type SearchShortcuts } from '@atlas/app-hooks';
import { lucideIcon, recentLucideIcons, tr } from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, MapPinIcon, TrashIcon } from './icons.js';
import { LucideIcon } from './LucideIcon.js';
import { LucideIconPicker } from './LucideIconPicker.js';
import { RowDialog } from './sidebar/RowDialogs.js';

type Page = 'summary' | 'icon' | 'destination';

/**
 * One shortcut: a short summary, and a page each for its icon and destination.
 * Choices are saved as they are made, so there is only Done. An empty slot
 * starts by asking where it goes.
 */
export function SearchShortcutEditor({
  shortcuts,
  index,
  places,
  onClose,
}: {
  shortcuts: SearchShortcuts;
  index: number;
  places: readonly PlaceRecord[];
  onClose: () => void;
}) {
  const slot = shortcuts.slots[index] ?? null;
  const [page, setPage] = useState<Page>(slot ? 'summary' : 'destination');
  const content = useRef<HTMLDivElement>(null);

  // Changing page removes the button that had focus. Typing narrows a picker
  // fastest, but on a touch screen that would raise the keyboard over it.
  useEffect(() => {
    const field = window.matchMedia('(pointer: fine)').matches
      ? content.current?.querySelector('input')
      : null;
    (field ?? content.current?.querySelector('button'))?.focus();
  }, [page]);

  const onSummary = page === 'summary' && slot !== null;
  const hasSlot = slot !== null;
  // Escape and the backdrop leave a page before they leave the editor.
  const back = useCallback(() => {
    if (!onSummary && hasSlot) setPage('summary');
    else onClose();
  }, [onSummary, hasSlot, onClose]);

  const title = onSummary
    ? tr('Edit shortcut')
    : page === 'icon'
      ? tr('Choose an icon')
      : tr('Choose a destination');

  // Out of the top bar, whose own stacking order would put map panels over it.
  return createPortal(
    <RowDialog title={title} onClose={back} testId="search-shortcut-editor">
      <div ref={content}>
        {onSummary ? (
          <>
            <button type="button" className="shortcut-choice" onClick={() => setPage('icon')}>
              <LucideIcon id={slot.icon} />
              <span className="shortcut-choice-text">
                <span>{tr('Icon')}</span>
                <span>{lucideIcon(slot.icon).label}</span>
              </span>
            </button>
            <button
              type="button"
              className="shortcut-choice"
              onClick={() => setPage('destination')}
            >
              <MapPinIcon size={24} />
              <span className="shortcut-choice-text">
                <span>{tr('Destination')}</span>
                <span>{slot.name}</span>
              </span>
            </button>
            <button
              type="button"
              className="shortcut-choice danger"
              onClick={() => {
                shortcuts.remove(index);
                onClose();
              }}
            >
              <TrashIcon size={24} />
              {tr('Remove shortcut')}
            </button>
          </>
        ) : page === 'icon' ? (
          <LucideIconPicker
            value={slot?.icon ?? null}
            recent={recentLucideIcons(places)}
            onPick={(icon) => {
              shortcuts.setIcon(index, icon);
              setPage('summary');
            }}
          />
        ) : (
          <DestinationPicker
            places={places}
            value={slot?.place.id ?? null}
            onPick={(place) => {
              shortcuts.setPlace(index, place);
              setPage('summary');
            }}
          />
        )}
      </div>
      <div className="confirm-actions">
        <button type="button" className={onSummary ? 'primary' : undefined} onClick={back}>
          {onSummary ? tr('Done') : slot ? tr('Back') : tr('Cancel')}
        </button>
      </div>
    </RowDialog>,
    document.querySelector('main') ?? document.body,
  );
}

function DestinationPicker({
  places,
  value,
  onPick,
}: {
  places: readonly PlaceRecord[];
  value: string | null;
  onPick: (place: PlaceRecord) => void;
}) {
  const [filter, setFilter] = useState('');
  if (places.length === 0) {
    return (
      <p className="confirm-body">
        {tr(
          'Shortcuts open saved places, and you have none yet. Search for a place and save it first.',
        )}
      </p>
    );
  }
  const choices = searchShortcutChoices(places, filter);
  return (
    <>
      <label className="row-dialog-field">
        {tr('Search saved places')}
        <input type="search" value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
      </label>
      <div className="shortcut-choice-list" role="group" aria-label={tr('Saved places')}>
        {choices.map(({ place, name }) => {
          const on = place.id === value;
          const detail = place.address || place.category;
          return (
            <button
              key={place.id}
              type="button"
              className={`shortcut-choice${on ? ' current' : ''}`}
              aria-pressed={on}
              onClick={() => onPick(place)}
            >
              <span className="shortcut-choice-text">
                <span>{name}</span>
                {detail && detail !== name && <span>{detail}</span>}
              </span>
              {on && <CheckIcon />}
            </button>
          );
        })}
        {choices.length === 0 && (
          <p className="confirm-body" role="status">
            {tr('No saved place matches.')}
          </p>
        )}
      </div>
    </>
  );
}

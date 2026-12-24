import { tr } from '@atlas/core';
import type { SearchShortcuts } from '@atlas/app-hooks';
import type { PlaceRecord } from '@atlas/storage';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { CheckIcon, PencilIcon } from './icons.js';
import { LucideIcon } from './LucideIcon.js';

/** Sideways travel that means a drag rather than an unsteady click, px. */
const DRAG_START = 6;

/**
 * Four saved places, one click from the empty search box. A slot opens its
 * place; in edit mode it is dragged (or moved with the arrow keys) to reorder
 * and clicked to edit. The phone app enters that mode with a long press, which
 * nobody would try with a mouse, so here it has a button.
 */
export function SearchShortcutRow({
  shortcuts,
  onOpen,
  onEditSlot,
  onEscape,
}: {
  shortcuts: SearchShortcuts;
  onOpen: (place: PlaceRecord) => void;
  onEditSlot: (index: number) => void;
  onEscape: () => void;
}) {
  const { slots, loaded } = shortcuts;
  const [editMode, setEditMode] = useState(false);
  const editing = editMode && slots.some(Boolean);
  const [drag, setDrag] = useState<{ from: number; to: number; dx: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const press = useRef<{ x: number; step: number } | null>(null);
  /** The click that ends a drag is not a click on the slot. */
  const dragged = useRef(false);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    dragged.current = false;
    if (!editing || event.button !== 0) return;
    const [first, second] = buttons.current;
    if (!first || !second) return;
    const step = second.offsetLeft - first.offsetLeft;
    press.current = { x: event.clientX, step };
    buttons.current[index]?.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent, from: number) => {
    if (!press.current) return;
    const { x, step } = press.current;
    const dx = event.clientX - x;
    if (!dragged.current && Math.abs(dx) <= DRAG_START) return;
    dragged.current = true;
    const to = Math.max(0, Math.min(slots.length - 1, from + Math.round(dx / step)));
    setDrag({ from, to, dx });
  };
  const endDrag = (drop: boolean) => {
    press.current = null;
    setDrag(null);
    if (drop && drag) shortcuts.move(drag.from, drag.to);
  };

  /** The dragged slot follows the pointer; those it passes step aside. */
  const offset = (index: number): string | undefined => {
    if (!drag) return undefined;
    if (index === drag.from) return `translateX(${drag.dx}px)`;
    if (drag.from < index && index <= drag.to) return 'translateX(calc(-100% - 4px))';
    if (drag.to <= index && index < drag.from) return 'translateX(calc(100% + 4px))';
    return undefined;
  };

  const onSlotKeyDown = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : null;
    const slot = slots[index];
    if (!editing || !slot || step === null) return;
    event.preventDefault();
    const to = index + step;
    if (!(to in slots)) return;
    shortcuts.move(index, to);
    buttons.current[to]?.focus();
    setAnnouncement(
      tr('{name} moved to position {to} of {count}', {
        name: slot.name,
        to: to + 1,
        count: slots.length,
      }),
    );
  };

  const labelFor = (index: number) => {
    const slot = slots[index];
    if (!slot) return tr('Add a shortcut');
    return editing
      ? tr(
          'Edit the {name} shortcut, position {index} of {count}. Use the left and right arrow keys to move it.',
          { name: slot.name, index: index + 1, count: slots.length },
        )
      : tr('Show {name} on the map', { name: slot.name });
  };

  return (
    <div
      className="search-shortcuts"
      role="group"
      aria-label={tr('Shortcuts')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Handled here, so the drawer behind stays open.
        event.preventDefault();
        if (editing) setEditMode(false);
        else onEscape();
      }}
    >
      <div className={`search-shortcuts-row${editing ? ' editing' : ''}`}>
        {/* The row keeps its height while the choices load, but draws none: four
            plus signs flashing before the real icons look like data loss. */}
        {loaded &&
          slots.map((slot, index) => (
            <button
              key={index}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              className={`search-shortcut${slot ? '' : ' empty'}${drag?.from === index ? ' dragged' : ''}`}
              style={{ transform: offset(index) }}
              aria-label={labelFor(index)}
              title={slot?.name ?? tr('Add a shortcut')}
              onPointerDown={(event) => onPointerDown(event, index)}
              onPointerMove={(event) => onPointerMove(event, index)}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              onKeyDown={(event) => onSlotKeyDown(event, index)}
              onClick={(event) => {
                // A keyboard click has no pointer press before it to clear the flag.
                if (dragged.current && event.detail !== 0) return;
                if (slot && !editing) onOpen(slot.place);
                else onEditSlot(index);
              }}
            >
              {slot ? <LucideIcon id={slot.icon} /> : <PlusIcon />}
            </button>
          ))}
        {loaded && slots.some(Boolean) && (
          <button
            type="button"
            className="search-shortcuts-edit"
            aria-label={editing ? tr('Finish editing shortcuts') : tr('Edit shortcuts')}
            title={editing ? tr('Done') : tr('Edit shortcuts')}
            onClick={() => setEditMode(!editing)}
          >
            {editing ? <CheckIcon /> : <PencilIcon />}
          </button>
        )}
      </div>
      {editing && <p className="search-shortcuts-hint">{tr('Drag to reorder, select to edit')}</p>}
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </div>
  );
}

function PlusIcon() {
  return (
    <svg aria-hidden="true" width={24} height={24} viewBox="0 0 24 24">
      <path d="M5 12h14M12 5v14" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
}

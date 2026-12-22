import { useEffect, useRef, useState } from 'react';

/**
 * The grip of a draggable row, which also moves the row with the arrow keys.
 *
 * HTML drag and drop needs a mouse: it has no keyboard form, and touch screens
 * do not start it at all. The grip keeps focus on the row it moved — React
 * re-inserts the element, which drops it — so a stop can be walked several
 * places with repeated presses.
 */
export function ReorderHandle({
  name,
  index,
  count,
  className,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  className: string;
  /** Move the row past its neighbour: -1 towards the start, 1 towards the end. */
  onMove: (step: -1 | 1) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const moved = useRef(false);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    ref.current?.focus();
    setAnnouncement(`${name} moved to position ${index + 1} of ${count}`);
  }, [index, count, name]);
  return (
    <>
      {/* Not a <button>: Firefox never starts a drag from one. */}
      <span
        ref={ref}
        className={className}
        role="button"
        tabIndex={0}
        aria-label={`Reorder ${name}, position ${index + 1} of ${count}. Use the up and down arrow keys.`}
        title="Drag, or use the up and down arrow keys"
        onKeyDown={(event) => {
          const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : null;
          if (step === null) return;
          event.preventDefault();
          event.stopPropagation();
          if (index + step < 0 || index + step >= count) return;
          moved.current = true;
          onMove(step);
        }}
      >
        ⠿
      </span>
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </>
  );
}

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

/** Room a menu keeps to the window's edge, and to the button it hangs on. */
const MARGIN = 12;
const GAP = 8;
const TALLEST = 500;

/**
 * Where a `.map-popover` opens from its button: upwards where it fits, else towards the side with
 * more room, and never taller than that room. The button sits higher the more rows the control
 * column has, so a menu that always opened upwards ran off the top of a laptop screen, where its
 * first rows could not be scrolled to.
 */
export function useMenuPlacement(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const above = rect.top - GAP - MARGIN;
      const below = window.innerHeight - rect.bottom - GAP - MARGIN;
      const up = above >= TALLEST || above >= below;
      setStyle({
        ...(up ? {} : { bottom: 'auto', top: `calc(100% + ${GAP}px)` }),
        maxHeight: Math.min(TALLEST, up ? above : below),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, anchor]);
  return style;
}

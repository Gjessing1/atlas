/** Android's minimum comfortable touch target, dp. */
export const TOUCH_TARGET = 48;

/**
 * The most a control may reach outside itself. Where two areas overlap, React
 * Native gives the touch to the later control, so a generous reach in a dense
 * row would steal taps from the neighbour.
 */
const MAX_REACH = 4;

interface Box {
  height?: unknown;
  minHeight?: unknown;
  flexDirection?: unknown;
}

/**
 * What a control needs added to be tall enough to press.
 *
 * One sized by its text and padding grows to the full target, contents kept in
 * the middle. One that states its own height (a round button, a tick in a strip)
 * keeps its shape and reaches slightly outside it instead; stating a height,
 * even `minHeight: 0`, is therefore how a control opts out of growing.
 */
export function touchTarget(box: Box): {
  style?: { minHeight: number; justifyContent?: 'center'; alignItems?: 'center' };
  hitSlop?: { top: number; bottom: number };
} {
  const own = box.height ?? box.minHeight;
  if (own === undefined)
    return {
      style: {
        minHeight: TOUCH_TARGET,
        ...(box.flexDirection === 'row' ? { alignItems: 'center' } : { justifyContent: 'center' }),
      },
    };
  if (typeof own !== 'number' || own >= TOUCH_TARGET) return {};
  const reach = Math.min(MAX_REACH, (TOUCH_TARGET - own) / 2);
  return { hitSlop: { top: reach, bottom: reach } };
}

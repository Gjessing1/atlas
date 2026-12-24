/** An older first position than this says where the phone was, not where the boat is. */
const OLD_MS = 120_000;
/** This many old positions in a row mean the phone's clock is wrong, not the positions. */
const WRONG_CLOCK_AFTER = 3;

/**
 * Whether to use a position, given when it was measured.
 *
 * The location service hands a new watch the last position it stored, which can be
 * yesterday's: a man-overboard mark must not land on the home quay. But a phone long
 * offline can also have a clock some minutes out, and then every live position looks
 * old, so a stream of them is let through.
 */
export function oldFixGuard(): (measuredAtMs: number, nowMs: number) => boolean {
  let old = 0;
  return (measuredAtMs, nowMs) => {
    if (nowMs - measuredAtMs <= OLD_MS) {
      old = 0;
      return true;
    }
    old++;
    return old >= WRONG_CLOCK_AFTER;
  };
}

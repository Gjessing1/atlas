/**
 * How hard the tide is moving, read from predicted high and low water.
 *
 * Water level is what Kartverket predicts; the current it drives is not measured anywhere near a
 * casting position. Between two turns the level follows half a cosine, so its rate of change is a
 * half sine: nothing at the turn, most half-way. In a sound the current can lag that by an hour or
 * more, which is why the wording says "moving" about the level and nothing about the current.
 */

export interface TideEvent {
  readonly kind: 'high' | 'low';
  /** Epoch ms. */
  readonly at: number;
  /** Above chart datum. */
  readonly heightCm: number;
}

export interface TideMovement {
  /** 0 at the turn, 1 half-way between two turns. */
  readonly flow: number;
  readonly rising: boolean;
  /** Difference between the two turns, in centimetres. */
  readonly rangeCm: number;
}

/** Longest gap between a high and the next low that is still one tide. */
const MAX_TURN_MS = 10 * 3600_000;

/** The tide at a moment, or null when the predictions do not cover it. */
export function tideMovement(events: readonly TideEvent[], atMs: number): TideMovement | null {
  const nextIndex = events.findIndex((event) => event.at > atMs);
  const next = events[nextIndex];
  const previous = events[nextIndex - 1];
  if (!next || !previous || next.kind === previous.kind) return null;
  const span = next.at - previous.at;
  if (!(span > 0) || span > MAX_TURN_MS) return null;
  return {
    flow: Math.sin((Math.PI * (atMs - previous.at)) / span),
    rising: next.kind === 'high',
    rangeCm: Math.abs(next.heightCm - previous.heightCm),
  };
}

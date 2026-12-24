/** What is on the boat screen when system Back is pressed. */
export interface BoatBackState {
  mob: boolean;
  /** A question is open in the panel. */
  asking: boolean;
  /** The anchor panel is open. */
  anchor: boolean;
  /** A tapped spot's card is open. */
  card: boolean;
  /** The boat screen itself is on; false for the anchor panel over the idle map. */
  on: boolean;
}

export type BoatBackAction =
  'cancel-ask' | 'close-anchor' | 'close-card' | 'ask-end' | 'stay' | null;

/**
 * Back undoes the newest thing opened. With nothing open it asks before ending the
 * trip, and with somebody overboard it does nothing at all: a stray press at the
 * edge of a wet screen must not cost the way back. Null leaves it to the app.
 */
export function boatBack(state: BoatBackState): BoatBackAction {
  if (!state.on && !state.anchor) return null;
  if (state.asking) return 'cancel-ask';
  if (state.card) return 'close-card';
  if (state.mob) return 'stay';
  if (state.anchor) return 'close-anchor';
  return 'ask-end';
}

/**
 * Something the helm should know now: a danger ahead, a speed limit entered, a
 * power line too low. The newest-to-act-on first; both clients draw the list as
 * it comes and never word one themselves.
 */
export interface BoatNotice {
  /** Stable while the condition lasts, so it is announced once and can be dismissed. */
  id: string;
  level: 'info' | 'warning' | 'danger';
  title: string;
  detail?: string;
  /** When it was raised. */
  atMs: number;
}

/** The speed limit where the boat is, from the register rather than from a sign. */
export interface BoatSpeedLimit {
  knots: number;
  /** "5 kn", with the season when it has one. */
  text: string;
  /** The boat is measurably faster than this. */
  exceeded: boolean;
}

/**
 * Something the helm should know now: a danger ahead, a speed limit entered, a
 * power line too low. The newest-to-act-on first; both clients draw the list as
 * it comes and never word one themselves.
 */

import { tr } from '@atlas/core';
export interface BoatNotice {
  /** Stable while the condition lasts, so it is announced once and can be dismissed. */
  id: string;
  level: 'info' | 'warning' | 'danger';
  title: string;
  detail?: string;
  /** When it was raised. */
  atMs: number;
}

const URGENCY: Readonly<Record<BoatNotice['level'], number>> = { danger: 0, warning: 1, info: 2 };

/**
 * One list out of what several lookups raised, the most urgent first. Each lookup
 * keeps its own order within a level, and an id raised twice is kept once.
 */
export function noticesInOrder(...lists: readonly (readonly BoatNotice[])[]): BoatNotice[] {
  const byId = new Map<string, BoatNotice>();
  for (const notice of lists.flat()) if (!byId.has(notice.id)) byId.set(notice.id, notice);
  return [...byId.values()].sort((a, b) => URGENCY[a.level] - URGENCY[b.level]);
}

/** The speed limit where the boat is, from the register rather than from a sign. */
export interface BoatSpeedLimit {
  /** Null when there is no number: `text` then says why, and must be shown. */
  knots: number | null;
  /** "5 kn", "None registered", "Not loaded". The last two are never one answer. */
  text: string;
  /** Small print: the season, or that signs decide. */
  note?: string;
  /** The boat is measurably faster than this. */
  exceeded: boolean;
}

/**
 * The limit as one quiet line: why there is no number, or the season of the one
 * shown. Null when a number says it all.
 */
export function speedLimitLine({ knots, text, note }: BoatSpeedLimit): string | null {
  if (knots !== null) return note ? tr('Speed limit: {note}', { note }) : null;
  return [tr('Speed limit: {text}', { text: text.toLowerCase() }), note].filter(Boolean).join('. ');
}

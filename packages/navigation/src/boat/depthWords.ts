/** The words for what the depth data says about a course or a plan. Both clients draw them as they are. */

import { chartDepthText, fmtNm, type LatLng } from '@atlas/core';

import { BOAT_MOVING_MPS } from './fix.js';
import type { BoatNotice } from './notice.js';
import {
  DEPTH_CHECK_TEXT,
  surveyCaveat,
  type DepthCheckResult,
  type DepthHazard,
} from './shallow.js';

/** Closer in time than this is for the helm now, not soon. */
const NOW_S = 60;
/** And whatever the speed, closer than this. */
const NOW_M = 60;
/** Further to the side than this is worth saying which side. */
const ASIDE_M = 10;

/** `unavailable`: the data could not be read, which is not the same as holding nothing. */
export type DepthAnswer = DepthCheckResult | 'unavailable';

function ahead(hazard: DepthHazard, speedMps: number | null): string {
  if (hazard.distanceM < 1) return 'Here';
  const minutes =
    speedMps !== null && speedMps >= BOAT_MOVING_MPS
      ? Math.round(hazard.distanceM / speedMps / 60)
      : null;
  const time = minutes === null ? '' : minutes < 1 ? ', under a minute' : `, about ${minutes} min`;
  const side = hazard.offsetM ?? 0;
  const aside =
    Math.abs(side) < ASIDE_M
      ? ''
      : `, ${Math.round(Math.abs(side))} m to the ${side > 0 ? 'right' : 'left'}`;
  return `${fmtNm(hazard.distanceM)} ahead${time}${aside}`;
}

const isNow = (hazard: DepthHazard, speedMps: number | null) =>
  hazard.distanceM <= Math.max(NOW_M, (speedMps ?? 0) * NOW_S);

/**
 * What to tell the helm: the nearest thing in the way, and the nearest of
 * another kind. More than two is a list to read, and nobody reads one at sea.
 * Land behind a shore already reported as shallow adds nothing. A boat already
 * over shallow ground is told where that gets worse.
 */
function chosen(hazards: readonly DepthHazard[]): DepthHazard[] {
  const [first] = hazards;
  if (!first) return [];
  const second = hazards.find(
    (hazard) =>
      hazard !== first &&
      (first.distanceM < 1 || hazard.kind !== first.kind) &&
      !(hazard.kind === 'land' && first.kind === 'shallow'),
  );
  return second ? [first, second] : [first];
}

export interface DepthWatchView {
  /** Nearest first. */
  notices: Omit<BoatNotice, 'atMs'>[];
  /** One quiet line that says what is being looked at, so silence is never mistaken for safety. */
  line: string;
  /** About the survey behind the answer, when it is old or sparse. */
  caveat: string | null;
  /** The danger to say aloud, if there is one now. */
  urgent: DepthHazard | null;
}

const NO_WARNINGS = 'No warnings of shallow water here';

/** The boat screen's answer. `lookM` is 0 for a boat at rest, where only its own place is checked. */
export function depthWatchView(
  answer: DepthAnswer,
  options: { safeM: number; lookM: number; speedMps: number | null },
): DepthWatchView {
  const { safeM, lookM, speedMps } = options;
  const unknown = (id: string, title: string): DepthWatchView['notices'] => [
    { id, level: 'warning', title, detail: NO_WARNINGS },
  ];
  if (answer === 'unavailable') {
    return {
      notices: unknown('depth-unavailable', DEPTH_CHECK_TEXT.unavailable),
      line: 'Not watching the depths',
      caveat: null,
      urgent: null,
    };
  }
  const where = lookM > 0 ? `${fmtNm(lookM)} ahead` : 'where you are';
  const caveat = surveyCaveat(answer.survey);
  const sought = `less than ${chartDepthText(safeM)}, rocks and wrecks`;
  if (answer.status === 'nothing-found') {
    const line = answer.startsOnLand
      ? 'Your position is on land in this data'
      : `Looked ${where} for ${sought}: nothing found in this data`;
    return { notices: [], line, caveat, urgent: null };
  }
  const line = `Looking ${where} for ${sought}`;
  if (answer.status === 'no-data') {
    const notices = unknown('depth-unsurveyed', DEPTH_CHECK_TEXT['no-data']);
    return { notices, line, caveat, urgent: null };
  }
  const shown = chosen(answer.hazards);
  // A boat lying at a quay is over shallow ground on purpose.
  const dangerNow = (hazard: DepthHazard) =>
    lookM > 0 && hazard.kind !== 'unsurveyed' && isNow(hazard, speedMps);
  return {
    notices: shown.map((hazard, i) => ({
      id: `depth-${hazard.kind}${i > 0 && shown[0]!.kind === hazard.kind ? '-next' : ''}`,
      level: dangerNow(hazard) ? 'danger' : 'warning',
      title: hazard.text,
      detail: ahead(hazard, speedMps),
    })),
    line,
    caveat,
    urgent: shown.find(dangerNow) ?? null,
  };
}

const SPOKEN: Record<DepthHazard['kind'], string> = {
  shallow: 'Shallow water',
  rock: 'Rock',
  wreck: 'Wreck',
  land: 'Land',
  unsurveyed: 'Unknown depth',
};

/** "Shallow water ahead." */
export function spokenHazard({ kind, distanceM }: DepthHazard): string {
  return `${SPOKEN[kind]}${distanceM < 1 ? ' here' : ' ahead'}.`;
}

export interface RouteDepthLine {
  key: string;
  at: LatLng;
  text: string;
  /** "Leg 2, 1.4 nm in" */
  where: string;
  level: 'danger' | 'unknown';
}

export interface RouteDepthReport {
  /** Only `found` has lines. The other titles say that there are none, never that it is clear. */
  state: DepthCheckResult['status'] | 'unavailable';
  title: string;
  lines: RouteDepthLine[];
  /** What was asked of the data, and how much of the route it covers. */
  notes: string[];
}

/** The planner's answer. `legsM` are the lengths of the legs, to say which one a place is on. */
export function routeDepthReport(
  answer: DepthAnswer,
  options: { safeM: number; legsM: readonly number[]; halfWidthM: number },
): RouteDepthReport {
  const { safeM, legsM, halfWidthM } = options;
  if (answer === 'unavailable') {
    return {
      state: 'unavailable',
      title: DEPTH_CHECK_TEXT.unavailable,
      lines: [],
      notes: ['This route has not been checked for shallow water.'],
    };
  }
  if (answer.status === 'no-data') {
    return {
      state: 'no-data',
      title: DEPTH_CHECK_TEXT['no-data'],
      lines: [],
      notes: ['This route could not be checked for shallow water.'],
    };
  }
  const notes = [
    `Looked for less than ${chartDepthText(safeM)}, rocks and wrecks within ${halfWidthM} m of the ` +
      'line. The tide is not included.',
  ];
  if (answer.checkedM - answer.coveredM > 0.01 * answer.checkedM) {
    notes.push(
      `The data covers ${fmtNm(answer.coveredM)} of ${fmtNm(answer.checkedM)}; the rest is unknown.`,
    );
  }
  const caveat = surveyCaveat(answer.survey);
  if (caveat) notes.push(`${caveat}.`);
  if (answer.status === 'nothing-found') {
    return { state: 'nothing-found', title: DEPTH_CHECK_TEXT['nothing-found'], lines: [], notes };
  }
  const legOf = (alongM: number) => {
    let end = 0;
    const leg = legsM.findIndex((lengthM) => alongM <= (end += lengthM) + 1);
    return leg < 0 ? legsM.length : leg + 1;
  };
  const lines = answer.hazards.map((hazard, i): RouteDepthLine => {
    const along = hazard.distanceM < 1 ? 'at the start' : `${fmtNm(hazard.distanceM)} in`;
    return {
      key: `${i}-${hazard.kind}`,
      at: hazard.at,
      text: hazard.text,
      where: legsM.length > 1 ? `Leg ${legOf(hazard.distanceM)}, ${along}` : along,
      level: hazard.kind === 'unsurveyed' ? 'unknown' : 'danger',
    };
  });
  const title = lines.length === 1 ? '1 place to look at' : `${lines.length} places to look at`;
  return { state: 'found', title, lines, notes };
}

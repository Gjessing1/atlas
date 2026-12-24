/** The words for what the depth data says about a course or a plan. Both clients draw them as they are. */

import { chartDepthText, fmtNm, type LatLng, tr } from '@atlas/core';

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
  if (hazard.distanceM < 1) return tr('Here');
  const minutes =
    speedMps !== null && speedMps >= BOAT_MOVING_MPS
      ? Math.round(hazard.distanceM / speedMps / 60)
      : null;
  const time =
    minutes === null
      ? ''
      : minutes < 1
        ? tr(', under a minute')
        : tr(', about {minutes} min', { minutes });
  const side = hazard.offsetM ?? 0;
  const aside =
    Math.abs(side) < ASIDE_M
      ? ''
      : side > 0
        ? tr(', {metres} m to the right', { metres: Math.round(side) })
        : tr(', {metres} m to the left', { metres: Math.round(-side) });
  return tr('{distance} ahead', { distance: fmtNm(hazard.distanceM) }) + time + aside;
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

const NO_WARNINGS = tr('No warnings of shallow water here');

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
      line: tr('Not watching the depths'),
      caveat: null,
      urgent: null,
    };
  }
  const where =
    lookM > 0 ? tr('{distance} ahead', { distance: fmtNm(lookM) }) : tr('where you are');
  const caveat = surveyCaveat(answer.survey);
  const sought = tr('less than {chartDepthText}, rocks and wrecks', {
    chartDepthText: chartDepthText(safeM),
  });
  if (answer.status === 'nothing-found') {
    const line = answer.startsOnLand
      ? tr('Your position is on land in this data')
      : tr('Looked {where} for {sought}: nothing found in this data', { where, sought });
    return { notices: [], line, caveat, urgent: null };
  }
  const line = tr('Looking {where} for {sought}', { where, sought });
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
  shallow: tr('Shallow water'),
  rock: tr('Rock'),
  wreck: tr('Wreck'),
  land: tr('Land'),
  unsurveyed: tr('Unknown depth'),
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
      notes: [tr('This route has not been checked for shallow water.')],
    };
  }
  if (answer.status === 'no-data') {
    return {
      state: 'no-data',
      title: DEPTH_CHECK_TEXT['no-data'],
      lines: [],
      notes: [tr('This route could not be checked for shallow water.')],
    };
  }
  const notes = [
    tr('Looked for less than {chartDepthText}, rocks and wrecks within {halfWidthM} m of the ', {
      chartDepthText: chartDepthText(safeM),
      halfWidthM,
    }) + tr('line. The tide is not included.'),
  ];
  if (answer.checkedM - answer.coveredM > 0.01 * answer.checkedM) {
    notes.push(
      tr('The data covers {nm} of {nm2}; the rest is unknown.', {
        nm: fmtNm(answer.coveredM),
        nm2: fmtNm(answer.checkedM),
      }),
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
    const along =
      hazard.distanceM < 1
        ? tr('at the start')
        : tr('{distance} in', { distance: fmtNm(hazard.distanceM) });
    return {
      key: `${i}-${hazard.kind}`,
      at: hazard.at,
      text: hazard.text,
      where:
        legsM.length > 1
          ? tr('Leg {legOf}, {along}', { legOf: legOf(hazard.distanceM), along })
          : along,
      level: hazard.kind === 'unsurveyed' ? 'unknown' : 'danger',
    };
  });
  const title =
    lines.length === 1
      ? tr('1 place to look at')
      : tr('{count} places to look at', { count: lines.length });
  return { state: 'found', title, lines, notes };
}

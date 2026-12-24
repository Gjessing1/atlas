import {
  mpsToKnots,
  inRings,
  speedLimitCellOf,
  speedLimitRing,
  type LatLng,
  type LngLat,
  type SeaSpeedLimitArea,
  type SeaSpeedLimitCell,
  tr,
} from '@atlas/core';

import type { BoatSpeedLimit } from './notice.js';

/**
 * "May I go this fast here?", answered on the device from the cells it holds.
 *
 * Three answers, never mixed: a limit in force, none registered, and not known
 * because the area is not loaded. "None registered" is not "no limit": signs and
 * the regulation decide, and a limit can apply that nobody has registered.
 */

export type SeaSpeedLimitAnswer =
  | {
      kind: 'limit';
      knots: number;
      /** "All year", "1 May to 20 Aug". */
      period: string;
      regulation: string;
      url?: string;
      otherRules: boolean;
      /** Day the register was read. */
      asOf: string;
    }
  /** An area is registered here, but the register does not state its limit. */
  | { kind: 'unstated'; period: string; regulation: string; url?: string; asOf: string }
  | {
      kind: 'none';
      /** A limit that applies here at another time of year. */
      seasonal?: { knots: number; period: string };
      asOf: string;
    }
  /** The register is not loaded for this place. */
  | { kind: 'unknown' };

const MONTHS = [
  tr('Jan'),
  tr('Feb'),
  tr('Mar'),
  tr('Apr'),
  tr('May'),
  tr('Jun'),
  tr('Jul'),
  tr('Aug'),
  tr('Sep'),
  tr('Oct'),
  tr('Nov'),
  tr('Dec'),
];

const dayMonth = (ddmm: string): { d: number; m: number } | null => {
  const m = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(ddmm.trim());
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  return d >= 1 && d <= 31 && mo >= 1 && mo <= 12 ? { d, m: mo } : null;
};

/** The day of the year in Norway, whatever zone the device is on, as month × 100 + day. */
function norwegianDayKey(at: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo',
    day: 'numeric',
    month: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return part('month') * 100 + part('day');
}

/** Whether an area's season includes this moment. Unreadable dates count as all year. */
export function seaSpeedLimitApplies(
  area: Pick<SeaSpeedLimitArea, 'from' | 'to'>,
  at: number,
): boolean {
  const from = dayMonth(area.from);
  const to = dayMonth(area.to);
  if (!from || !to) return true;
  const day = norwegianDayKey(at);
  const a = from.m * 100 + from.d;
  const b = to.m * 100 + to.d;
  return a <= b ? day >= a && day <= b : day >= a || day <= b;
}

export function seaSpeedLimitPeriod(area: Pick<SeaSpeedLimitArea, 'from' | 'to'>): string {
  const from = dayMonth(area.from);
  const to = dayMonth(area.to);
  if (!from || !to || (from.d === 1 && from.m === 1 && to.d === 31 && to.m === 12)) {
    return tr('All year');
  }
  return tr('{from} to {to}', {
    from: `${from.d} ${MONTHS[from.m - 1]!}`,
    to: `${to.d} ${MONTHS[to.m - 1]!}`,
  });
}

/** Outlines read once per area: this is asked at every position. */
const outlines = new WeakMap<SeaSpeedLimitArea, LngLat[][][]>();
function outlineOf(area: SeaSpeedLimitArea): LngLat[][][] {
  let rings = outlines.get(area);
  if (!rings) {
    rings = area.polygons.map((polygon) => polygon.map(speedLimitRing));
    outlines.set(area, rings);
  }
  return rings;
}

export function seaSpeedLimitAt(
  position: LatLng,
  at: number,
  cells: Iterable<SeaSpeedLimitCell>,
): SeaSpeedLimitAnswer {
  const { x, y } = speedLimitCellOf(position);
  let cell: SeaSpeedLimitCell | undefined;
  for (const c of cells) if (c.x === x && c.y === y) cell = c;
  if (!cell) return { kind: 'unknown' };
  const here = cell.areas.filter((area) =>
    outlineOf(area).some((rings) => inRings(position, rings)),
  );
  const now = here.filter((area) => seaSpeedLimitApplies(area, at));
  // Areas overlap (a shore belt inside a harbour's own limit): the lowest binds.
  const lowest = (areas: readonly SeaSpeedLimitArea[]) =>
    areas.reduce<(SeaSpeedLimitArea & { knots: number }) | null>(
      (best, a) =>
        a.knots !== null && (best === null || a.knots < best.knots)
          ? { ...a, knots: a.knots }
          : best,
      null,
    );
  const binding = lowest(now);
  const asOf = cell.asOf;
  const link = (a: SeaSpeedLimitArea) => (a.url ? { url: a.url } : {});
  if (binding) {
    return {
      kind: 'limit',
      knots: binding.knots,
      period: seaSpeedLimitPeriod(binding),
      regulation: binding.regulation,
      ...link(binding),
      otherRules: now.some((a) => a.otherRules),
      asOf,
    };
  }
  const unstated = now[0];
  if (unstated) {
    return {
      kind: 'unstated',
      period: seaSpeedLimitPeriod(unstated),
      regulation: unstated.regulation,
      ...link(unstated),
      asOf,
    };
  }
  const seasonal = lowest(here);
  return {
    kind: 'none',
    ...(seasonal
      ? { seasonal: { knots: seasonal.knots, period: seaSpeedLimitPeriod(seasonal) } }
      : {}),
    asOf,
  };
}

/** A GPS speed wanders this much at a steady throttle; under it, "over" would flicker. */
const OVER_MARGIN_KN = 0.3;

export function overSeaSpeedLimit(answer: SeaSpeedLimitAnswer, speedKn: number | null): boolean {
  return answer.kind === 'limit' && speedKn !== null && speedKn > answer.knots + OVER_MARGIN_KN;
}

/** The boat screen's line: a value to read at a glance and one line of small print. */
export function seaSpeedLimitWords(answer: SeaSpeedLimitAnswer): { value: string; note: string } {
  switch (answer.kind) {
    case 'limit':
      return {
        value: `${answer.knots} kn`,
        note: [
          answer.period === tr('All year') ? null : answer.period,
          answer.otherRules ? tr('More rules apply here') : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'unstated':
      return { value: tr('Check'), note: tr('A limit is registered here, but not how high it is') };
    case 'none':
      return {
        value: tr('None registered'),
        note: answer.seasonal
          ? tr('{knots} kn, {period}', {
              knots: answer.seasonal.knots,
              period: answer.seasonal.period,
            })
          : tr('Signs on the water decide'),
      };
    case 'unknown':
      return { value: tr('Not loaded'), note: tr('A limit can apply here') };
  }
}

/** The boat screen's slot. `speedMps` is null when the speed is not live: no limit is broken then. */
export function boatSpeedLimit(
  answer: SeaSpeedLimitAnswer,
  speedMps: number | null,
): BoatSpeedLimit {
  const { value, note } = seaSpeedLimitWords(answer);
  return {
    knots: answer.kind === 'limit' ? answer.knots : null,
    text: value,
    ...(note ? { note } : {}),
    exceeded: overSeaSpeedLimit(answer, speedMps === null ? null : mpsToKnots(speedMps)),
  };
}

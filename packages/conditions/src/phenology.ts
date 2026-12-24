/**
 * Biological roe-deer phases for the calling workflow.
 *
 * The phase describes the animals' annual cycle. The separate calendar
 * guidance gives context for Norway's adult buck season.
 */

import { tr } from '@atlas/core';

export type RoePhenologyPhase =
  | 'spring-recovery'
  | 'pre-rut'
  | 'rut-peak'
  | 'late-rut'
  | 'post-rut'
  | 'autumn-feeding'
  | 'winter-concentration';

export interface RoePhenology {
  readonly phase: RoePhenologyPhase;
  readonly label: string;
  /** How likely calling is to draw a response, 0..1. */
  readonly calling: number;
  /** High-sun activity score for the rut conditions model, 0..1. */
  readonly middayActivity: number;
  readonly detail: string;
  readonly guidance: string;
}

interface PhaseRow {
  readonly from: readonly [month: number, day: number];
  readonly phase: RoePhenologyPhase;
  readonly label: string;
  readonly calling: number;
  readonly middayActivity: number;
  readonly detail: string;
}

/**
 * Approximate Norwegian phases. Norwegian accounts place mating around late
 * July and early August, with some activity into mid-August. These boundaries
 * are estimates, and the evidence does not calibrate local day offsets.
 */
const ROE_PHASES: readonly PhaseRow[] = [
  {
    from: [0, 1],
    phase: 'winter-concentration',
    label: tr('Winter concentration'),
    calling: 0,
    middayActivity: 0.5,
    detail: tr('Calling is out of phase; feeding areas and thermal cover matter more.'),
  },
  {
    from: [2, 16],
    phase: 'spring-recovery',
    label: tr('Spring recovery'),
    calling: 0,
    middayActivity: 0.45,
    detail: tr('Calling is out of phase; fresh browse and quiet cover matter more.'),
  },
  {
    from: [6, 10],
    phase: 'pre-rut',
    label: tr('Pre-rut'),
    calling: 0.45,
    middayActivity: 0.6,
    detail: tr('Bucks are ranging more, but calling response is still building.'),
  },
  {
    from: [6, 28],
    phase: 'rut-peak',
    label: tr('Rut peak'),
    calling: 1,
    middayActivity: 0.9,
    detail: tr('Calling response and daytime searching are at their strongest.'),
  },
  {
    from: [7, 8],
    phase: 'late-rut',
    label: tr('Late rut'),
    calling: 0.85,
    middayActivity: 0.8,
    detail: tr('Some bucks are still searching, but the timing varies by place and year.'),
  },
  {
    from: [7, 16],
    phase: 'post-rut',
    label: tr('Post-rut'),
    calling: 0.2,
    middayActivity: 0.45,
    detail: tr('Calling response falls away; return to feeding-edge movement.'),
  },
  {
    from: [8, 16],
    phase: 'autumn-feeding',
    label: tr('Autumn feeding'),
    calling: 0,
    middayActivity: 0.4,
    detail: tr('Calling is out of phase; feeding fields, crossings and cover lead.'),
  },
  {
    from: [10, 16],
    phase: 'winter-concentration',
    label: tr('Winter concentration'),
    calling: 0,
    middayActivity: 0.5,
    detail: tr('Calling is out of phase; feeding areas and thermal cover matter more.'),
  },
];

const NORWAY_DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Oslo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

export function roePhenologyAt(date: Date): RoePhenology {
  const parts = NORWAY_DATE.formatToParts(date);
  const month = Number(parts.find((part) => part.type === 'month')?.value) - 1;
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  let row = ROE_PHASES[0]!;
  for (const candidate of ROE_PHASES) {
    const [fromMonth, fromDay] = candidate.from;
    if (month < fromMonth || (month === fromMonth && day < fromDay)) break;
    row = candidate;
  }
  const timing = tr('Typical Norwegian rut: late July to mid-August.');
  // This regulation applies through 31 March 2028, so 2027 is its last autumn.
  const guidance =
    year >= 2022 && year <= 2027
      ? tr('{timing} Adult buck season: 10 August to 23 December where locally open.', { timing })
      : timing;
  return {
    phase: row.phase,
    label: row.label,
    calling: row.calling,
    middayActivity: row.middayActivity,
    detail: row.detail,
    guidance,
  };
}

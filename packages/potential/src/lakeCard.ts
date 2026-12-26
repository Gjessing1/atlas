import type { ConditionFactor } from '@atlas/conditions';
import { rhumbBearingDeg, haversineM, tr, trData, type LatLng } from '@atlas/core';
import type { PotentialExplainResponse, PotentialLakeVerdict } from './api.js';
import { contributingFactors, distinctFactors } from './explain.js';
import { describeLakeSignal, holdingDepth } from './models/lake.js';
import { depthCaution } from './depthProof.js';
import {
  depthBandFor,
  fishSpecies,
  LAKE_SIGNALS,
  seasonAt,
  seasonName,
  speciesName,
  type FishSpecies,
  type LakeSignalKey,
  type Season,
} from './species.js';

/** How much a recommendation rests on. It follows the data behind it, never the score. */
export type LakeConfidence = 'measured' | 'estimated' | 'weak';

/** What the card for a tapped lake says, in the order it says it. */
export interface LakeCard {
  /** Why this spot, or what speaks against it. */
  readonly why: string;
  /** The estimate has been checked for this species and season, and was no better than chance. */
  readonly caution: string | null;
  /** Where to put the bait, from here. */
  readonly where: string | null;
  /** How deep it is, and whether that was measured. */
  readonly depth: string;
  /** Whether the species is known to live here. Never part of the assessment. */
  readonly fish: string;
  readonly confidence: { readonly level: LakeConfidence; readonly text: string };
  /** How the spot compares with the rest of the lake, and a stronger place in it. */
  readonly compared: string;
  readonly better: { readonly text: string; readonly position: LatLng } | null;
  /** About the lake as a whole. */
  readonly lake: readonly string[];
  readonly factors: readonly ConditionFactor[];
}

/** Whole ten metres: the estimate behind it carries no more. */
function tensM(metres: number): number {
  return Math.max(10, Math.round(metres / 10) * 10);
}

const CAST_M = 60;

/** Further out than this the distance is no target to aim at: in a channel it is the other bank. */
const FAR_OUT_M = 35;

/** Compass direction in words, to the nearest of eight. */
function directionName(bearing: number): string {
  const names = [
    tr('north'),
    tr('north-east'),
    tr('east'),
    tr('south-east'),
    tr('south'),
    tr('south-west'),
    tr('west'),
    tr('north-west'),
  ];
  return names[Math.round((((bearing % 360) + 360) % 360) / 45) % names.length]!;
}

/** Where to put the bait, and how deep the water is there. */
export interface DepthAdvice {
  readonly where: string | null;
  /** Says whether it was measured or estimated, since the two are not worth the same. */
  readonly depth: string;
}

/** A measured depth as it is worth saying: a contour map does not know the last metre far down. */
function measuredM(metres: number): number {
  return metres < 10 ? Math.round(metres) : Math.round(metres / 5) * 5;
}

/**
 * Where to fish from this spot: against the measured depth where there is one, and otherwise how far
 * out the bottom probably reaches the depth the species keeps to.
 */
export function depthAdvice(
  species: FishSpecies,
  season: Season,
  read: { readonly depthM?: number; readonly bankGrade?: number },
): DepthAdvice {
  const band = depthBandFor(species, season);
  const range = holdingDepth(species, season);
  const from = Math.max(0, band?.peakMin ?? 0);
  if (read.depthM !== undefined) {
    const depth =
      read.depthM < 1
        ? tr('Measured: under 1 m.')
        : tr('Measured: about {depthM} m.', { depthM: measuredM(read.depthM) });
    if (!band || !range) return { where: null, depth };
    return {
      depth,
      where:
        read.depthM < from - 0.5
          ? tr('Look further out, for {depth}.', { depth: range })
          : read.depthM > band.peakMax + 1
            ? tr('Fish at {depth}, not at the bottom.', { depth: range })
            : tr('Fish near the bottom.'),
    };
  }
  const grade = read.bankGrade;
  if (!band || !range || grade === undefined || !(grade > 0)) {
    return { where: null, depth: tr('Not known here.') };
  }
  const near = from / grade;
  const far = band.peakMax / grade;
  if (near > CAST_M) {
    return {
      where: tr('It may take a boat. A cast from the bank probably lands in shallow water.'),
      depth: tr('Estimated: shallow a long way out.'),
    };
  }
  if (near > FAR_OUT_M) {
    return {
      where: tr('Cast as far out as you can.'),
      depth: tr('Estimated: shelves slowly, so {depth} may be a long cast away.', { depth: range }),
    };
  }
  if (far < 15) {
    return {
      where: tr('Fish close to the bank.'),
      depth: tr('Estimated: falls away fast, to {depth} near the bank.', { depth: range }),
    };
  }
  const depth = tr('Estimated: probably {depth} at that distance.', { depth: range });
  const out = Math.min(CAST_M, tensM(far));
  return {
    depth,
    where:
      near < 7.5
        ? tr('Try from the bank and out to about {far} m.', { far: out })
        : tr('Try about {near} to {far} m out.', {
            near: tensM(near),
            far: Math.max(tensM(near) + 10, out),
          }),
  };
}

/** Records older than this say what lived there once. */
const OLD_RECORD = 1990;

/**
 * What is known about the species in a lake. Kept apart from the assessment above it, which only says
 * that the water would suit it.
 */
export function fishKnown(lake: PotentialLakeVerdict, species: FishSpecies): string {
  const { fish } = lake;
  const name = speciesName(species);
  // An offline copy from before the surveys has only the flag.
  if (!fish) {
    return lake.flags?.includes('recorded')
      ? tr('Recorded in this lake.')
      : tr('Not known. We have no record of {name} here.', { name });
  }
  const { year } = fish;
  const said =
    fish.status === 'lost'
      ? tr('Reported gone from this lake in {year}.', { year: year ?? '?' })
      : fish.status === 'not-mentioned'
        ? tr('Uncertain. The {year} survey does not mention {name}.', { year: year ?? '?', name })
        : year === null
          ? tr('Recorded in this lake.')
          : fish.notMentioned
            ? tr('Recorded in {year}, but not mentioned in the {later} survey.', {
                year,
                later: fish.notMentioned,
              })
            : year < OLD_RECORD
              ? tr('Recorded in {year}. We know of nothing newer.', { year })
              : tr('Recorded in this lake in {year}.', { year });
  return [
    said,
    ...(fish.stocked ? [tr('Reported as stocked.')] : []),
    ...(fish.shared ? [tr('The record may be from a lake close by.')] : []),
  ].join(' ');
}

/** The card's words for a tapped lake, or null when the point is not in a scored lake. */
export function lakeCard(data: PotentialExplainResponse, at?: LatLng): LakeCard | null {
  const { lake } = data;
  const species = fishSpecies(data.target);
  if (!lake || !species || data.unscored) return null;
  const season = data.season ?? seasonAt(new Date());
  const name = speciesName(species);
  const said = (factor: ConditionFactor): ConditionFactor => ({
    ...factor,
    label: trData(factor.label),
    // An offline copy from an older version can hold a signal this one no longer has.
    detail: LAKE_SIGNALS.some(({ key }) => key === factor.key)
      ? describeLakeSignal(factor.key as LakeSignalKey, factor.score, { species, season })
      : factor.detail,
  });
  const factors = contributingFactors(data.factors).map(said);
  const apart = data.typical ? distinctFactors(data.factors, data.typical).map(said) : factors;

  // On water that ranks low the question is what is wrong with it, and depth decides that most.
  const against = data.factors.find(
    (factor) => (factor.key === 'bank-depth' || factor.key === 'depth-band') && factor.score < 0.3,
  );
  const low = data.band === 'quiet' || data.band === 'worth-a-look';
  const because = low && against ? [said(against)] : apart.slice(0, 2);
  const why = because.length
    ? sentence(because.map((factor) => factor.detail).join('; '))
    : tr('Nothing on the map marks this stretch out from the rest.');

  const level: LakeConfidence =
    data.depthM !== undefined
      ? 'measured'
      : // `nearshore-slope` is what an offline copy from before 0.320 calls it.
        data.factors.some(({ key }) => key === 'bank-depth' || key === 'nearshore-slope')
        ? 'estimated'
        : 'weak';
  const text =
    level === 'measured'
      ? tr('The depth comes from a survey of the lake. Where the fish are is still an estimate.')
      : level === 'estimated'
        ? tr(
            'No depth survey here. The depth is judged from how steep the bank is. That beats guessing, but can be wrong for any one spot.',
          )
        : tr('No depth survey and no elevation here, so only the shape of the shore is known.');

  const better =
    data.better && at
      ? {
          position: data.better,
          text: tr('Stronger spot in the same lake: {distanceM} m {direction}', {
            distanceM: Math.max(10, Math.round(haversineM(at, data.better) / 10) * 10),
            direction: directionName(rhumbBearingDeg(at, data.better)),
          }),
        }
      : null;
  const compared = !lake.standout
    ? tr('The differences within this lake are small, so go where it is easy to fish.')
    : data.better
      ? low
        ? tr('Weaker than most of this lake.')
        : tr('Good, but not the best in this lake.')
      : tr('Among the best in this lake.');

  const tier = trData(lake.tier).toLowerCase();
  const about = [
    tr('{lake} as a whole: {tier} for {name}.', { lake: lake.name ?? tr('This lake'), tier, name }),
  ];
  for (const flag of lake.flags ?? []) {
    // Whether the species is recorded has its own line on the card.
    if (flag === 'recorded') continue;
    about.push(
      flag === 'drinking-water'
        ? tr('A drinking-water reservoir. Fishing and boating are often banned, so check locally.')
        : tr('The species is unlikely to live this high up.'),
    );
  }
  about.push(
    tr(
      'Worked out for {season}. It shows where conditions suit {name}, not where fish were caught.',
      {
        season: seasonName(season),
        name,
      },
    ),
  );

  return {
    why,
    caution: level === 'measured' ? null : depthCaution(species.id),
    ...depthAdvice(species, season, data),
    fish: fishKnown(lake, species),
    confidence: { level, text },
    compared,
    better,
    lake: about,
    factors,
  };
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/\.\s*$/, '')}.`;
}

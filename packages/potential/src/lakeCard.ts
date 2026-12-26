import type { ConditionFactor } from '@atlas/conditions';
import { rhumbBearingDeg, haversineM, tr, trData, type LatLng } from '@atlas/core';
import type { PotentialExplainResponse } from './api.js';
import { contributingFactors, distinctFactors } from './explain.js';
import { describeLakeSignal, holdingDepth } from './models/lake.js';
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
  /** Where to put the bait, from here. */
  readonly advice: string | null;
  readonly confidence: {
    readonly level: LakeConfidence;
    readonly label: string;
    readonly text: string;
  };
  /** How the spot compares with the rest of the lake, and a stronger place in it. */
  readonly compared: string;
  readonly better: { readonly text: string; readonly position: LatLng } | null;
  /** About the lake as a whole. */
  readonly lake: readonly string[];
  readonly factors: readonly ConditionFactor[];
}

const LEVEL_LABEL: Record<LakeConfidence, () => string> = {
  measured: () => tr('Measured depth'),
  estimated: () => tr('Estimated depth'),
  weak: () => tr('Little to go on'),
};

/** Whole five metres: the estimate behind it carries no more. */
function roundedM(metres: number): number {
  return Math.max(5, Math.round(metres / 5) * 5);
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

/**
 * Where to fish from this spot: against the measured depth where there is one, and otherwise how far
 * out the bottom probably reaches the depth the species keeps to.
 */
export function depthAdvice(
  species: FishSpecies,
  season: Season,
  read: { readonly depthM?: number; readonly bankGrade?: number },
): string | null {
  const band = depthBandFor(species, season);
  const depth = holdingDepth(species, season);
  if (!band || !depth) return null;
  const name = speciesName(species);
  const from = Math.max(0, band.peakMin);
  if (read.depthM !== undefined) {
    const here =
      read.depthM < 1 ? tr('under 1 m') : tr('about {depthM} m', { depthM: read.depthM });
    if (read.depthM < from - 0.5) {
      return tr('It is {here} deep here. Look further out, for {depth}.', { here, depth });
    }
    return read.depthM > band.peakMax + 1
      ? tr('It is {here} deep here. Fish at {depth}, not at the bottom.', { here, depth })
      : tr('It is {here} deep here, right for {name}. Fish near the bottom.', { here, name });
  }
  const grade = read.bankGrade;
  if (grade === undefined || !(grade > 0)) return null;
  const near = from / grade;
  const far = band.peakMax / grade;
  if (near > FAR_OUT_M && near <= CAST_M) {
    return tr('It probably shelves slowly. {depth} may not come before {near} m from the bank.', {
      depth,
      near: roundedM(near),
    });
  }
  if (near > CAST_M) {
    return tr(
      'It probably stays shallow a long way out. {depth} may be beyond a cast from the bank.',
      {
        depth,
      },
    );
  }
  if (far < 15) {
    return tr('It probably falls away fast. Fish close to the bank, at {depth}.', { depth });
  }
  return near < 7.5
    ? tr('Try from the bank and out to about {far} m. The depth is probably {depth} there.', {
        far: Math.min(CAST_M, roundedM(far)),
        depth,
      })
    : tr('Try {near} to {far} m out. The depth is probably {depth} there.', {
        near: roundedM(near),
        far: Math.max(roundedM(near) + 5, Math.min(CAST_M, roundedM(far))),
        depth,
      });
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
    about.push(
      flag === 'drinking-water'
        ? tr('A drinking-water reservoir. Fishing and boating are often banned, so check locally.')
        : flag === 'recorded'
          ? tr('The species has been recorded in this lake.')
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
    advice: depthAdvice(species, season, data),
    confidence: { level, label: LEVEL_LABEL[level](), text },
    compared,
    better,
    lake: about,
    factors,
  };
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/\.\s*$/, '')}.`;
}

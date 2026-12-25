import { tr, trData } from '@atlas/core';
/**
 * Per-point explanation — D4 of docs/FISH-HUNT-ENGINE.md: **nothing scores
 * without saying why.**
 *
 * The score is a heatmap of an opinion, so the opinion has to be inspectable.
 * Tapping the surface answers in the same `ConditionFactor[]` shape the weather
 * card already renders — factor, rating, weight and a plain-language reason
 * naming its source — so the identify card needs no new rendering path and the
 * two halves of a spot ("prime structure · best window 05:10–08:00") read as
 * one thought.
 *
 * The headline number is the **rank within this surface**, never a fake
 * absolute: 0–100 here means "top n % of this area", which is the only claim
 * the model can honestly make.
 */
import type { ConditionFactor, FactorRating } from '@atlas/conditions';
import type { PotentialLakeVerdict } from './api.js';
import type { CombineTerm, Grid } from './raster.js';
import { seasonName, type Season } from './species.js';
import type { SurfaceBandKey, SurfaceVocabulary } from './surface.js';
import { BAND_LABELS, bandForRank } from './surface.js';

export interface PotentialExplanation {
  /** 0..100 — the percentile rank of this point within its own surface. */
  readonly score: number;
  /**
   * The ramp band, or **null where nothing is derived**.
   *
   * Null rather than the coolest band, because they mean opposite things: a
   * `quiet` pixel is a judgement ("this water is not special"), an underived one
   * is an absence ("we do not model dry land, or this lake was never reached").
   * Collapsing the two would let a client label the middle of a field "Quiet"
   * — a verdict on ground the engine never looked at.
   */
  readonly band: SurfaceBandKey | null;
  readonly bandLabel: string | null;
  readonly factors: ConditionFactor[];
  /** Labels of signals that have nothing to say here — unknown, not bad. */
  readonly missing: string[];
  readonly summary: string;
}

export interface ExplainContext {
  /** The rank grid from `summariseSurface()`. */
  readonly rank: Grid;
  readonly vocabulary?: SurfaceVocabulary;
  /**
   * Factors from outside the raster — the target's depth band, an Artskart presence
   * check, the `@atlas/conditions` window. Weighted alongside the raster terms.
   */
  readonly extra?: readonly ConditionFactor[];
}

function ratingFor(score: number): FactorRating {
  return score >= 0.7 ? 'good' : score >= 0.45 ? 'fair' : 'poor';
}

function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The same all over a lake: part of how good the lake is, never a reason for one spot in it. */
const LAKE_WIDE: ReadonlySet<string> = new Set(['productivity', 'regulated']);

/** Explain one cell of a combined surface. */
export function explainPoint(
  terms: readonly CombineTerm[],
  x: number,
  y: number,
  ctx: ExplainContext,
): PotentialExplanation {
  const vocabulary = ctx.vocabulary ?? 'fishing';
  const rank = ctx.rank.data[y * ctx.rank.width + x] ?? Number.NaN;
  const derived = Number.isFinite(rank);
  const band = derived ? bandForRank(rank).key : null;
  const bandLabel = band === null ? null : BAND_LABELS[vocabulary][band];

  const present: ConditionFactor[] = [];
  const missing: string[] = [];
  for (const term of terms) {
    const value = term.grid.data[y * term.grid.width + x];
    if (value === undefined || !Number.isFinite(value)) {
      // An `exclusive` term is absent because this pixel is in the other state,
      // not because an upstream failed. Reporting "no pool data here" about a
      // riffle the model read perfectly would be a lie about the data.
      if (!term.exclusive) missing.push(term.label);
      continue;
    }
    present.push({
      key: term.key,
      label: term.label,
      score: value,
      weight: term.weight,
      rating: ratingFor(value),
      detail: term.describe?.(value) ?? `${term.label}: ${Math.round(value * 100)} %`,
    });
  }
  for (const extra of ctx.extra ?? []) present.push(extra);

  // Renormalise over the factors that actually applied here — the same rule
  // `combine()` uses per pixel, so the card's weights match the arithmetic.
  const total = present.reduce((sum, f) => sum + f.weight, 0);
  const factors = present
    .map((f) => ({ ...f, weight: total > 0 ? f.weight / total : 0 }))
    .sort((a, b) => b.weight * b.score - a.weight * a.score);

  const top = factors.find((f) => !LAKE_WIDE.has(f.key)) ?? factors[0];
  const missingNote = missing.length
    ? ` No ${missing.map((m) => m.toLowerCase()).join(', ')} data here.`
    : '';
  const summary = !derived
    ? tr('Nothing is derived for this point.')
    : top
      ? // The card's heading is the band already, so this is the reason alone.
        `${cap(top.detail.replace(/\.\s*$/, ''))}.${missingNote}`
      : `${bandLabel}.${missingNote}`;

  return {
    score: derived ? Math.round(rank * 100) : Number.NaN,
    band,
    bandLabel,
    factors,
    missing,
    summary,
  };
}

/** Shown on a card, at most: past this the factors stop explaining and start listing. */
const MAX_SHOWN_FACTORS = 4;

/**
 * The factors that made this point what it is: present here with some strength, strongest first.
 * A signal that reads close to nothing took part in the sum and explains none of it. What is left
 * speaks for the point, so a moderate one is marked "fair": red would call a reason a drawback.
 */
export function contributingFactors(factors: readonly ConditionFactor[]): ConditionFactor[] {
  return factors
    .filter((factor) => factor.score >= 0.25 && !LAKE_WIDE.has(factor.key))
    .sort((a, b) => b.weight * b.score - a.weight * a.score)
    .slice(0, MAX_SHOWN_FACTORS)
    .map((factor) => (factor.rating === 'poor' ? { ...factor, rating: 'fair' } : factor));
}

/**
 * What to say about the tapped lake, a sentence each: how the point compares with the lake, how good
 * the lake is, the depth and season behind it, and how much the reading rests on. How sure the
 * reading is follows the data behind it, never the score.
 */
export function lakeFacts(data: {
  readonly lake?: PotentialLakeVerdict;
  readonly depthM?: number;
  readonly season?: Season;
}): string[] {
  const { lake, depthM, season } = data;
  if (!lake) return [];
  const name = lake.name ?? tr('This lake');
  const tier = trData(lake.tier).toLowerCase();
  const said = [
    lake.standout
      ? tr('The colour compares this spot with the rest of the lake.')
      : tr('No part of this lake stands out, so the difference between spots is small.'),
    tr('{name} overall, compared with other lakes: {tier}.', { name, tier }),
  ];
  if (depthM !== undefined) {
    said.push(
      depthM < 1
        ? tr('Under 1 m deep here, from depth contours.')
        : tr('About {depthM} m deep here, from depth contours.', { depthM }),
    );
  }
  if (season) said.push(tr('Worked out for {season}.', { season: seasonName(season) }));
  said.push(
    lake.basis === 'depth'
      ? tr('Better founded: read from depth contours and the shoreline.')
      : tr(
          'Less certain: this lake has no depth contours, so it is read from the shoreline alone. That does not make it a poor lake.',
        ),
  );
  for (const flag of lake.flags ?? []) {
    said.push(
      flag === 'drinking-water'
        ? tr('A drinking-water reservoir. Fishing and boating are often banned, so check locally.')
        : flag === 'recorded'
          ? tr('The species has been recorded in this lake.')
          : tr('The species is unlikely to live this high up.'),
    );
  }
  return said;
}

/**
 * Transparent "conditions" model — turns a forecast step (+ the sun / time of
 * day) into a single 0..100 quality score AND the per-factor breakdown that
 * produced it. The breakdown is the point: the UI never shows a bare number,
 * it shows WHY (light, cloud, temperature, wind, rain, pressure), each with a
 * plain-language reason, so the user can agree or override with their own
 * judgement. The same shapes drive the fishing planner and the hunting card.
 *
 * Pure data + arithmetic (no network, no DOM): the caller supplies the weather
 * point and the sun altitude (from sun.ts), so this is isomorphic and
 * trivially testable. The heuristics are deliberately simple, defensible
 * angling/hunting rules of thumb — not a black box — which is exactly what
 * "transparent" means here. Species profiles are pure data (tempBand); the
 * engine never branches on a specific species.
 */
import { tr } from '@atlas/core';
import { compass16 } from './sun.js';
import { roePhenologyAt } from './phenology.js';
import type { TideMovement } from './tide.js';
import type { WeatherPoint } from './weather.js';

/** How a single factor reads right now. */
export type FactorRating = 'good' | 'fair' | 'poor';

/** One named driver of the overall score, with the reasoning shown to the user. */
export interface ConditionFactor {
  /** Stable key (`light`, `cloud`, `temp`, `wind`, `precip`, `pressure`, `thermal`, `sky`). */
  key: string;
  /** Short UI label. */
  label: string;
  /** This factor's own quality, 0..1. */
  score: number;
  /** Relative weight in the blend (renormalised over the factors actually present). */
  weight: number;
  /** Bucketed rating for colour-coding. */
  rating: FactorRating;
  /** Plain-language explanation of how this condition plays in (the transparency payload). */
  detail: string;
}

/** Overall headline rating band. */
export type ActivityRating = 'prime' | 'good' | 'fair' | 'slow';

/** The full assessment: a headline score/band plus the factor breakdown and a one-line summary. */
export interface ConditionAssessment {
  /** Weighted 0..100. */
  score: number;
  rating: ActivityRating;
  factors: ConditionFactor[];
  /** One-line takeaway naming the main driver and the main limiter. */
  summary: string;
}

function ratingFor(score: number): FactorRating {
  return score >= 0.7 ? 'good' : score >= 0.45 ? 'fair' : 'poor';
}

/** Trapezoid membership (0..1): full across [peakMin,peakMax], tapering to 0 at min/max. */
function trapezoid(x: number, min: number, peakMin: number, peakMax: number, max: number): number {
  if (x <= min || x >= max) return 0;
  if (x < peakMin) return (x - min) / (peakMin - min);
  if (x > peakMax) return (max - x) / (max - peakMax);
  return 1;
}

/** Blend present factors into 0..100 (renormalising weights), assign a band, and write a summary. */
function combine(factors: ConditionFactor[], summary: string): ConditionAssessment {
  const wsum = factors.reduce((a, f) => a + f.weight, 0) || 1;
  const score = Math.round((factors.reduce((a, f) => a + f.weight * f.score, 0) / wsum) * 100);
  const rating: ActivityRating =
    score >= 72 ? 'prime' : score >= 55 ? 'good' : score >= 40 ? 'fair' : 'slow';
  return { score, rating, factors, summary };
}

/** Auto-summary: lead with the best factor, then call out the worst if it actually drags. */
function summarise(factors: ConditionFactor[]): string {
  if (!factors.length) return '';
  const sorted = [...factors].sort((a, b) => b.score - a.score);
  const best = sorted[0]!;
  const worst = sorted[sorted.length - 1]!;
  const lead = tr('{label} is working for you', { label: best.label.toLowerCase() });
  return worst.score < 0.45 && worst.key !== best.key
    ? tr('{cap}; {label} is the main limiter.', {
        cap: cap(lead),
        label: worst.label.toLowerCase(),
      })
    : `${cap(lead)}.`;
}
function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Species surface-temperature comfort band (°C) for the feeding-activity factor. Trout is the default. */
function tempBand(species?: string | null): [number, number, number, number] {
  switch (species) {
    case 'perch':
      return [4, 14, 22, 30];
    case 'pike':
      return [2, 10, 20, 28];
    case 'char':
      return [0, 7, 14, 20];
    case 'trout':
    default:
      return [1, 9, 16, 22];
  }
}

/** Inputs for a fishing-bite assessment at one forecast step. */
export interface FishingConditionsInput {
  point: WeatherPoint;
  /** Sun altitude (degrees) at this step, from sun.ts — drives the light/time-of-day factor. */
  sunAltitudeDeg: number;
  /** Pressure change over the preceding few hours (hPa); negative = falling. Omit if unknown. */
  pressureTrendHpa?: number | null;
  /** Species tag (perch/pike/trout/char) for the temperature comfort band. */
  species?: string | null;
  /** Hunting-only tactic profile; ignored by the fishing model. */
  huntProfile?: HuntConditionsProfile;
  /** Hunting-only ground steepness at the stand; enables the thermal factor. */
  slopeDeg?: number | null;
  /** Hunting-only downhill azimuth at the stand — the way cold air drains. */
  aspectDeg?: number | null;
  /**
   * Sea fishing from the shore. Present, it replaces the freshwater factors: air temperature says
   * little about the sea, and the tide says a lot. `null` is a tide nobody could predict.
   */
  tide?: TideMovement | null;
}

/**
 * Assess fishing-bite quality for one forecast step, returning the score AND the factor breakdown.
 *
 * Factors (each a defensible rule of thumb):
 *  - Light (time of day) and cloud, read together as ONE condition: low sun / twilight is prime;
 *    heavy overcast tempers a high sun, a clear sky leaves even a low sun harsh.
 *  - Temperature: AIR temp read as a damped proxy for water temp (the bite driver) — cold air means
 *    cold, slow water; warm air only warms the surface, so fish drop deeper and keep feeding.
 *  - Wind: a light ripple oxygenates and drifts food to the DOWNWIND shore (where to fish); flat
 *    calm makes fish wary, strong wind makes it tough (shelter on the upwind bank). Names the bearings.
 *  - Rain: a little drizzle is a feeding trigger; a downpour colours the water and kills it.
 *  - Pressure: a falling trend is what anglers hope for. No measurements back it, so it weighs little.
 */
export function assessFishingBite(input: FishingConditionsInput): ConditionAssessment {
  const { point: p, sunAltitudeDeg: alt, pressureTrendHpa, species } = input;
  const factors: ConditionFactor[] = [];
  const add = (key: string, label: string, score: number, weight: number, detail: string): void => {
    factors.push({ key, label, score, weight, rating: ratingFor(score), detail });
  };

  // Light on the water — time of day AND cloud cover read together. They are ONE condition, not two:
  // coupling them gives a single coherent recommendation instead of a "high sun → hold deep" line
  // contradicting an "overcast → bold in the shallows" line. Cloud is the decider at high sun.
  {
    const c = p.cloud; // % cover
    const overcast = c >= 70;
    const broken = c >= 40;
    let s: number;
    let detail: string;
    if (alt <= -6) {
      s = 0.55;
      detail = tr('Darkness — quiet for daytime feeders, but night specialists can still move.');
    } else if (alt <= 0) {
      // Twilight: a strong window, but not the full golden hour — very low light limits
      // sight-feeders (a midsummer 03:00 under heavy cloud reads "good", not "prime").
      s = overcast ? 0.78 : 0.82;
      detail = overcast
        ? tr(
            'Twilight under heavy cloud — low, dim light; a solid window but past the golden-hour peak.',
          )
        : tr(
            'Twilight (sun below the horizon) — a solid low-light window approaching/leaving the peak.',
          );
    } else if (alt <= 10) {
      // Sun on/just above the horizon — the genuine dawn/dusk golden hour.
      s = overcast ? 1 : 0.95;
      detail = overcast
        ? tr('Low sun under cloud — soft, even golden-hour light; the prime feeding window.')
        : tr('Low sun (dawn/dusk golden hour) — the prime feeding window.');
    } else if (alt <= 25) {
      s = overcast ? 0.85 : broken ? 0.7 : 0.58;
      detail = overcast
        ? tr('Sun up but heavy overcast keeps the light soft — fish stay active and bold.')
        : broken
          ? tr('Sun up with broken cloud — fair; fish the shaded, deeper edges between breaks.')
          : tr('Sun getting up under a clear sky — fish the shaded and deeper edges.');
    } else {
      // High sun: cloud decides — thick overcast rescues it, a clear sky shuts the shallows down.
      s = overcast ? 0.7 : broken ? 0.5 : 0.35;
      detail = overcast
        ? tr(
            'High sun but thick overcast tempers the glare — even light keeps fish active in the shallows.',
          )
        : broken
          ? tr(
              'High sun through broken cloud — patchy; fish hold to shade and cover between bright spells.',
            )
          : tr(
              'High sun, clear sky — bright and harsh; fish hold deep or under cover until the light drops.',
            );
    }
    add(
      'light',
      tr('Light & cloud'),
      s,
      0.42,
      tr('{c}% cloud. {detail}', { c: Math.round(c), detail }),
    );
  }

  // Air temperature as a PROXY for water temperature. The two ends are NOT symmetric: cold air →
  // cold water → genuinely slow metabolism (taper to near zero); warm air → only the SURFACE warms,
  // fish drop deeper and keep feeding — a "fish deep", not a dead lake, so the warm end floors at 0.5.
  {
    const [min, pkMin, pkMax, max] = tempBand(species);
    const t = p.temp;
    let s: number;
    let detail: string;
    if (t >= pkMax) {
      s = trapezoid(t, min, pkMin, pkMax, Math.max(max, pkMax + 1)) * 0.5 + 0.5;
      detail = tr(
        '{t}° air — surface warms but fish hold in the cooler depths; fish deep and shaded, early and late.',
        { t: Math.round(t) },
      );
    } else {
      s = trapezoid(t, min, pkMin, pkMax, max);
      detail =
        s >= 0.7
          ? tr('{t}° air — water likely in the active feeding range.', { t: Math.round(t) })
          : s > 0
            ? tr('{t}° air — water cool and at the edge of the range; expect a slow, deep bite.', {
                t: Math.round(t),
              })
            : tr('{t}° air — water cold; metabolism low.', { t: Math.round(t) });
    }
    add('temp', tr('Air temp (water proxy)'), s, 0.18, detail);
  }

  // Wind. Also tells you WHERE to stand: surface drift carries food to the DOWNWIND shore (the bank
  // the wind blows TOWARD) and predators follow it in. `windFromDir` is the bearing the wind blows
  // FROM, so the productive downwind shore is the opposite bearing.
  {
    const w = p.windSpeed;
    const from = compass16(p.windFromDir);
    const downwind = compass16((p.windFromDir + 180) % 360);
    let s: number;
    let detail: string;
    if (w < 1.5) {
      s = 0.55;
      detail = tr(
        'Flat calm (wind from {from}) — no drift to concentrate food; fish wary. A surface/finesse approach at dusk works best.',
        { from },
      );
    } else if (w <= 5) {
      s = 0.95;
      detail = tr(
        'Light breeze from the {from} — a fish-friendly ripple pushing food onto the downwind ({downwind}) shore; fish the {downwind2} bank with the wind at your back.',
        { from, downwind, downwind2: downwind },
      );
    } else if (w <= 8) {
      s = 0.6;
      detail = tr(
        'Fresh wind from the {from} — fishable but choppy; food still stacks on the downwind ({downwind}) shore, or tuck into the sheltered {from2} bank.',
        { from, downwind, from2: from },
      );
    } else {
      s = 0.3;
      detail = tr(
        'Strong wind from the {from} — tough going; shelter in the calmer {from2}-side bays.',
        { from, from2: from },
      );
    }
    add('wind', tr('Wind'), s, 0.18, `${Math.round(w)} m/s. ${detail}`);
  }

  // Rain.
  {
    const r = p.precip;
    let s: number;
    let detail: string;
    if (r == null || r === 0) {
      s = 0.7;
      detail = tr('Dry.');
    } else if (r <= 1) {
      s = 0.9;
      detail = tr('Light rain/drizzle — often a feeding trigger and welcome low light.');
    } else if (r <= 4) {
      s = 0.55;
      detail = tr('Moderate rain — workable, watch for rising/colouring water.');
    } else {
      s = 0.3;
      detail = tr('Heavy rain — runoff colours the water and pushes the bite off.');
    }
    add('precip', tr('Rain'), s, 0.1, detail);
  }

  // Pressure trend (only when we can measure it).
  if (pressureTrendHpa != null && Number.isFinite(pressureTrendHpa)) {
    const dp = pressureTrendHpa;
    let s: number;
    let detail: string;
    if (dp <= -1) {
      s = 0.95;
      detail = tr('Falling {dp} hPa — classic pre-front feeding window.', {
        dp: Math.abs(dp).toFixed(0),
      });
    } else if (dp < 1) {
      s = 0.65;
      detail = tr('Steady pressure — neutral.');
    } else {
      s = 0.5;
      detail = tr('Rising {dp} hPa — the bite often slows behind a front.', { dp: dp.toFixed(0) });
    }
    add('pressure', tr('Pressure'), s, 0.05, detail);
  }

  return combine(factors, summarise(factors));
}

/**
 * Assess sea fishing from the shore for one forecast step.
 *
 * - Tide: the engine of the coast. Its **weight follows the range**, because a half-metre tide in
 *   the Oslofjord moves little water and a three-metre one in Lofoten moves everything.
 * - Light: low sun and darkness-to-twilight, as in fresh water, but cloud matters less over depth.
 * - Wind: a breeze helps; from about 9 m/s the first concern is swell on the rocks.
 * - Pressure: a falling trend helps a little.
 */
export function assessShoreBite(input: FishingConditionsInput): ConditionAssessment {
  const { point: p, sunAltitudeDeg: alt, pressureTrendHpa, tide } = input;
  const factors: ConditionFactor[] = [];
  const add = (key: string, label: string, score: number, weight: number, detail: string): void => {
    factors.push({ key, label, score, weight, rating: ratingFor(score), detail });
  };

  if (tide) {
    const metres = (tide.rangeCm / 100).toFixed(1);
    const range = Math.max(0, Math.min(1, (tide.rangeCm - 30) / 120));
    const moving =
      tide.flow >= 0.7
        ? tr('moving well')
        : tide.flow >= 0.35
          ? tr('moving slowly')
          : tr('near the turn');
    add(
      'tide',
      tr('Tide'),
      0.15 + 0.85 * tide.flow,
      0.15 + 0.4 * range,
      tr('{value} tide, {moving}. {metres} m between high and low', {
        value: tide.rising ? tr('Rising') : tr('Falling'),
        moving,
        metres,
      }) +
        (range < 0.25 ? tr(', a small tide that decides little here.') : '.') +
        tr(' In a sound the current can lag the tide table.'),
    );
  }

  {
    const overcast = p.cloud >= 70;
    const [s, detail] =
      alt <= -6
        ? [0.55, tr('Dark. Fish come shallower, and the footing is harder to read.')]
        : alt <= 10
          ? [0.95, tr('Low light, when fish come closest to the shore.')]
          : overcast
            ? [0.7, tr('Overcast keeps the light soft.')]
            : alt <= 25
              ? [0.6, tr('The sun is up; fish the deeper side.')]
              : [0.4, tr('High sun and clear sky; fish hold deeper.')];
    add('light', tr('Light'), s, 0.25, detail);
  }

  {
    const w = p.windSpeed;
    const [s, detail] =
      w < 1.5
        ? [0.6, tr('Calm.')]
        : w <= 6
          ? [0.9, tr('A breeze breaks the surface and drifts food along the shore.')]
          : w <= 9
            ? [0.55, tr('Fresh wind; pick a sheltered side.')]
            : [0.15, tr('Strong wind. Swell can sweep exposed rocks, so stay off them.')];
    add(
      'wind',
      tr('Wind'),
      s,
      0.18,
      tr('{w} m/s from the {compass16}. {detail}', {
        w: Math.round(w),
        compass16: compass16(p.windFromDir),
        detail,
      }),
    );
  }

  if (pressureTrendHpa != null && Number.isFinite(pressureTrendHpa)) {
    const [s, detail] =
      pressureTrendHpa <= -1
        ? [0.8, tr('Falling pressure ahead of a front.')]
        : pressureTrendHpa < 1
          ? [0.65, tr('Steady pressure.')]
          : [0.55, tr('Rising pressure.')];
    add('pressure', tr('Pressure'), s, 0.07, detail);
  }
  return combine(factors, summarise(factors));
}

/** Inputs for a hunting-stand assessment at one forecast step (the active dawn/dusk window). */
export interface HuntConditionsInput {
  point: WeatherPoint;
  /** Sun altitude (degrees) at this step — drives the activity/light factor. */
  sunAltitudeDeg: number;
  /** Ground steepness (degrees) at the stand. Enables the terrain-thermal factor. */
  slopeDeg?: number | null;
  /** Downhill azimuth (0–360° clockwise from N) at the stand — the way cold air drains. */
  aspectDeg?: number | null;
  /** Tactic-specific activity model; ordinary hunting keeps the established defaults. */
  profile?: HuntConditionsProfile;
}

export type HuntConditionsProfile = 'general' | 'roe-rut';

/**
 * Assess roe-deer stand conditions for one forecast step — the same transparency as the fishing
 * model, because wind/scent and light decide a sit far more than the map.
 *
 * Factors:
 *  - Scent (wind): the headline. A steady light wind you can keep in your face is ideal; dead calm
 *    lets your scent pool and swirl; strong wind makes deer edgy and scent unreliable.
 *  - Activity (light/time of day): roe deer move most at first and last light; bedded under high sun.
 *  - Thermal (terrain): on a slope, cold air drains DOWNHILL at first/last light (katabatic) and
 *    warm air rises UPHILL under a midday sun (anabatic); in light winds this terrain flow decides
 *    your scent. Only added when a slope is known — flat ground has no organised thermal.
 *  - Sky (rain): heavy rain pins deer in cover; dry or light cloud is fine and softens the light.
 */
export function assessHuntStand(input: HuntConditionsInput): ConditionAssessment {
  const { point: p, sunAltitudeDeg: alt, slopeDeg, aspectDeg } = input;
  const forecastTime = new Date(p.time);
  const rut =
    input.profile === 'roe-rut' && Number.isFinite(forecastTime.getTime())
      ? roePhenologyAt(forecastTime)
      : null;
  const factors: ConditionFactor[] = [];
  const add = (key: string, label: string, score: number, weight: number, detail: string): void => {
    factors.push({ key, label, score, weight, rating: ratingFor(score), detail });
  };

  // Scent / wind.
  {
    const w = p.windSpeed;
    let s: number;
    let detail: string;
    if (w < 1) {
      s = 0.4;
      detail = tr('Dead calm — your scent pools and swirls; deer can wind you from any side.');
    } else if (w <= 5) {
      s = 0.95;
      detail = tr('Steady light wind — keep it in your face and sit downwind of the trail.');
    } else if (w <= 9) {
      s = 0.6;
      detail = tr('Fresh wind — scent carries far but swirls; deer are jumpy.');
    } else {
      s = 0.35;
      detail = tr('Strong wind — deer hold bedded and scent is unreliable.');
    }
    add('wind', tr('Scent (wind)'), s, 0.45, `${Math.round(w)} m/s. ${detail}`);
  }

  // Activity / light.
  {
    let s: number;
    let detail: string;
    if (alt <= -8) {
      s = 0.55;
      detail = tr('Dark — movement not yet started or winding down.');
    } else if (alt <= 6) {
      s = 0.95;
      detail = tr('First/last light — peak roe-deer feeding movement.');
    } else if (alt <= 25) {
      s = 0.6;
      detail = tr('Sun up — movement easing; watch shaded feeding edges.');
    } else if (rut) {
      s = rut.middayActivity;
      detail =
        rut.middayActivity >= 0.7
          ? tr('High sun, but {label} keeps bucks searching through midday.', {
              label: rut.label.toLowerCase(),
            })
          : tr('High sun — {label} does not remove the usual bedding lull.', {
              label: rut.label.toLowerCase(),
            });
    } else {
      s = 0.4;
      detail = tr('High sun — deer bedded in cover.');
    }
    add('light', tr('Activity (light)'), s, 0.3, detail);
  }

  if (rut) {
    const temp = p.temp;
    const temperatureScore = temp <= 12 ? 0.95 : temp <= 18 ? 0.78 : temp <= 23 ? 0.5 : 0.25;
    add(
      'temp',
      tr('Heat'),
      temperatureScore,
      0.15,
      `${Math.round(temp)}°C — ${
        temperatureScore >= 0.75
          ? tr('cool enough for sustained movement.')
          : temperatureScore >= 0.45
            ? tr('warm; shaded edges and the cooler hours improve the sit.')
            : tr('hot enough to suppress daytime movement; favour the coolest hours and cover.')
      }`,
    );
    add('rut', tr('Calling phase'), rut.calling, 0.15, `${rut.label}. ${rut.detail}`);
  }

  // Thermal (terrain-driven slope flow) — only on a defined slope. In light winds the slope's own
  // katabatic/anabatic flow rules the scent and is predictable; in strong winds the synoptic wind
  // overrides it; at the dawn/dusk changeover the flow reverses and swirls.
  if (slopeDeg != null && slopeDeg >= 3) {
    const w = p.windSpeed;
    const downhill = aspectDeg != null ? compass16(aspectDeg) : null;
    const uphill = aspectDeg != null ? compass16((aspectDeg + 180) % 360) : null;
    const draining = alt <= 6;
    const rising = alt >= 22;
    let s: number;
    let detail: string;
    if (w >= 6) {
      s = 0.6;
      detail = tr(
        '{slopeDeg}° slope, but the fresh forecast wind ({w} m/s) overrides the thermals — go by the wind.',
        { slopeDeg: Math.round(slopeDeg), w: Math.round(w) },
      );
    } else if (draining) {
      s = w <= 3 ? 0.9 : 0.7;
      detail = downhill
        ? tr(
            'Cold air drains downhill to the {downhill} at first/last light — your scent flows that way, so sit above the deer or on the uphill flank.',
            { downhill },
          )
        : tr(
            'Cold air drains downhill at first/last light — keep above the deer so your scent flows away below them.',
          );
    } else if (rising) {
      s = w <= 3 ? 0.85 : 0.7;
      detail = uphill
        ? tr(
            'Midday sun lifts air uphill to the {uphill} — your scent rises, so deer above you will wind you; work from above or across the slope.',
            { uphill },
          )
        : tr('Midday sun lifts air uphill — your scent rises, so deer above you will wind you.');
    } else {
      s = 0.45;
      detail = tr(
        '{slopeDeg}° slope at the thermal changeover (dawn/dusk switch) — the drift reverses and swirls; trust the forecast wind and watch for eddies.',
        { slopeDeg: Math.round(slopeDeg) },
      );
    }
    add('thermal', tr('Thermal (slope)'), s, 0.15, detail);
  }

  // Sky / rain.
  {
    const r = p.precip;
    let s: number;
    let detail: string;
    if (r != null && r > 4) {
      s = 0.4;
      detail = tr('Heavy rain — deer hold tight in cover.');
    } else if (r != null && r > 0) {
      s = 0.75;
      detail = tr('Light rain — deer move and stay calm in the soft light.');
    } else {
      s = 0.8;
      detail = tr('{cloud}% cloud, dry — fine; cloud softens the light.', {
        cloud: Math.round(p.cloud),
      });
    }
    add('sky', tr('Sky'), s, 0.15, detail);
  }

  return combine(factors, summarise(factors));
}

/** Which transparent condition model a planner runs: bite quality vs scent/stand quality. */
export type ConditionsKind = 'fishing' | 'hunting';

/**
 * Dispatch one forecast step to the right assessment for a planner kind. The engine never branches
 * on a specific species: the CALLER classifies an activity into one of these two condition models.
 * `pressureTrendHpa` and `species` only feed the fishing model; the hunt model ignores them.
 *
 * `slopeDeg`/`aspectDeg` are forwarded rather than dropped, which is what makes the terrain-thermal
 * factor reachable at all: every production caller reaches the hunt model through here, and until
 * this passed them on, `assessHuntStand`'s katabatic/anabatic reasoning was tested code that no
 * user ever saw — precisely at first and last light, where under ~3 m/s the slope flow *is* the
 * wind and the light factor is calling the hour prime.
 */
export function assessConditions(
  kind: ConditionsKind,
  input: FishingConditionsInput,
): ConditionAssessment {
  return kind === 'hunting'
    ? assessHuntStand({
        point: input.point,
        sunAltitudeDeg: input.sunAltitudeDeg,
        profile: input.huntProfile,
        slopeDeg: input.slopeDeg,
        aspectDeg: input.aspectDeg,
      })
    : input.tide !== undefined
      ? assessShoreBite(input)
      : assessFishingBite(input);
}

/**
 * Pressure change (hPa) at `series[idx]` versus ~`hours` earlier — the trend the bite model wants.
 * Returns null when there isn't enough history or pressure is absent.
 */
export function pressureTrend(series: WeatherPoint[], idx: number, hours = 3): number | null {
  const cur = series[idx]?.pressure;
  if (cur == null || idx <= 0) return null;
  const t = new Date(series[idx]!.time).getTime() - hours * 3600_000;
  // Walk back to the step nearest `hours` ago that carries a pressure reading.
  let prev: number | null = null;
  for (let i = idx - 1; i >= 0; i--) {
    const step = series[i]!;
    if (step.pressure == null) continue;
    prev = step.pressure;
    if (new Date(step.time).getTime() <= t) break;
  }
  return prev == null ? null : Math.round((cur - prev) * 10) / 10;
}

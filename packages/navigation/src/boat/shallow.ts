import {
  chartDepthText,
  depthRangeText,
  isPoorSurvey,
  worseSurveyZone,
  type BBox,
  type LatLng,
  type SurveyZone,
  tr,
} from '@atlas/core';
import {
  fromWorld,
  worldMetres,
  worldX,
  worldY,
  type DepthArea,
  type DepthFeatures,
  type DepthPoint,
} from './depthFeatures.js';
import type { DepthSource } from './depthSource.js';

/**
 * What the charted depths hold in the way of a boat: ahead on its present
 * course, or along a drawn route.
 *
 * Three rules shape every answer.
 *
 * - **Nothing found is not clear.** The best this data can say is that it holds
 *   nothing shallower there, so that is a result of its own with no friendlier
 *   name, and water without data is never folded into it.
 * - **Shapes, not samples.** A course is cut against the areas' real outlines, so
 *   a 20 m shoal between two points is not stepped over.
 * - **An area counts as the shallowest it can be.** "0.5–5 m" is 0.5 m.
 */

export type DepthHazardKind = 'shallow' | 'rock' | 'wreck' | 'unsurveyed' | 'land';

export interface DepthHazard {
  kind: DepthHazardKind;
  /** Metres along the line to where the corridor first meets it; 0 when already there. */
  distanceM: number;
  /** The place on the line at that distance; for a rock, wreck or shoal, the thing itself. */
  at: LatLng;
  /** How shallow it can be, from chart datum. 0 where the seabed dries. Null when unknown. */
  depthM: number | null;
  /** What it is, without the distance: "Shallow: 0.5–5 m". */
  text: string;
  /** Metres to the side of the line, starboard positive. Points only. */
  offsetM?: number;
}

interface DepthCheck {
  /** Length of line looked at. */
  checkedM: number;
  /** How much of it this data covers with a survey, however old. */
  coveredM: number;
  /** The least trustworthy survey under the line. Null where none is stated. */
  survey: SurveyZone | null;
  /**
   * The line begins on what the data calls land: a quay, a boat ashore, or a position
   * a little off.
   */
  startsOnLand: boolean;
}

export type DepthCheckResult = DepthCheck &
  (
    | { status: 'found'; hazards: [DepthHazard, ...DepthHazard[]] }
    /** This data holds nothing in the way. It never means the water is clear. */
    | { status: 'nothing-found' }
    /** Not one metre of the line has depth data. */
    | { status: 'no-data' }
  );

/** The words for a result without hazards. There is deliberately no word for "clear". */
export const DEPTH_CHECK_TEXT = {
  'nothing-found': tr('Nothing found in this data'),
  'no-data': tr('No depth data: depth unknown'),
  unavailable: tr('Depth data could not be read'),
} as const;

/** One line about the survey behind an answer, when it is old or sparse enough to matter. */
export function surveyCaveat(survey: SurveyZone | null): string | null {
  return isPoorSurvey(survey) ? tr('Part of this water has only an old or sparse survey') : null;
}

/** How far ahead to look unless the user has set another distance: half a nautical mile. */
export const DEFAULT_DEPTH_LOOKAHEAD_M = 926;
/** For a drawn route, where there is no position error to add. */
export const ROUTE_HALF_WIDTH_M = 30;

/**
 * Half the width of the strip looked at: the boat and the chart's own drawing
 * (10 m), plus how wrong the position may be. Capped, since past 150 m the
 * position itself is the thing to warn about.
 */
export function depthHalfWidthM(accuracyM: number | null | undefined): number {
  return Math.min(150, Math.max(20, 10 + (accuracyM ?? 25)));
}

/** From a position along a constant true course. Without a course, only the position itself. */
export function courseLine(
  position: LatLng,
  courseDeg: number | null,
  lookaheadM = DEFAULT_DEPTH_LOOKAHEAD_M,
): LatLng[] {
  if (courseDeg === null || !(lookaheadM > 0)) return [position];
  const reach = lookaheadM / worldMetres(position.lat);
  const course = (courseDeg * Math.PI) / 180;
  return [
    position,
    fromWorld(
      worldX(position.lng) + Math.sin(course) * reach,
      worldY(position.lat) - Math.cos(course) * reach,
    ),
  ];
}

/** Holes in the data narrower than this are the tiles' rounding, not missing water. */
const SEAM_M = 12;
/** Shallow stretches closer together than this are one. */
const JOIN_M = 25;
/** Longest straight piece measured at one scale. */
const PIECE_M = 2_000;

type Span = readonly [from: number, to: number];

interface Piece {
  /** Start in world units, and the unit vector along the piece. */
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** Metres per world unit here. */
  scale: number;
  lengthM: number;
  /** Metres of line before it. */
  startM: number;
}

function piecesOf(line: readonly LatLng[]): Piece[] {
  const pieces: Piece[] = [];
  let startM = 0;
  const world = line.map(({ lat, lng }) => ({ x: worldX(lng), y: worldY(lat), lat }));
  for (let i = 1; i < world.length; i++) {
    const a = world[i - 1]!;
    const b = world[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const reach = Math.hypot(dx, dy);
    if (reach === 0) continue;
    const count = Math.max(1, Math.ceil((reach * worldMetres((a.lat + b.lat) / 2)) / PIECE_M));
    for (let part = 0; part < count; part++) {
      const x = a.x + (dx * part) / count;
      const y = a.y + (dy * part) / count;
      const mid = fromWorld(x + dx / count / 2, y + dy / count / 2);
      const scale = worldMetres(mid.lat);
      const lengthM = (reach / count) * scale;
      pieces.push({ x, y, ux: dx / reach, uy: dy / reach, scale, lengthM, startM });
      startM += lengthM;
    }
  }
  if (pieces.length === 0 && world[0]) {
    const { x, y, lat } = world[0];
    pieces.push({ x, y, ux: 0, uy: -1, scale: worldMetres(lat), lengthM: 0, startM: 0 });
  }
  return pieces;
}

const placeOn = (piece: Piece, alongM: number): LatLng =>
  fromWorld(
    piece.x + (piece.ux * alongM) / piece.scale,
    piece.y + (piece.uy * alongM) / piece.scale,
  );

/** The box that holds everything within `halfWidthM` of a piece. */
function pieceBox(piece: Piece, halfWidthM: number): BBox {
  const pad = halfWidthM / piece.scale;
  const x2 = piece.x + (piece.ux * piece.lengthM) / piece.scale;
  const y2 = piece.y + (piece.uy * piece.lengthM) / piece.scale;
  const nw = fromWorld(Math.min(piece.x, x2) - pad, Math.min(piece.y, y2) - pad);
  const se = fromWorld(Math.max(piece.x, x2) + pad, Math.max(piece.y, y2) + pad);
  return { sw: { lat: se.lat, lng: nw.lng }, ne: { lat: nw.lat, lng: se.lng } };
}

/** Where on the endless line through `a` the distance to a segment is at most `w`, or null. */
function nearSegment(u1: number, v1: number, u2: number, v2: number, w: number): Span | null {
  if ((v1 > w && v2 > w) || (v1 < -w && v2 < -w)) return null;
  let from = Infinity;
  let to = -Infinity;
  const take = (a: number, b: number) => {
    if (a > b) return;
    if (a < from) from = a;
    if (b > to) to = b;
  };
  // Round each end of the segment.
  if (Math.abs(v1) <= w) {
    const r = Math.sqrt(w * w - v1 * v1);
    take(u1 - r, u1 + r);
  }
  if (Math.abs(v2) <= w) {
    const r = Math.sqrt(w * w - v2 * v2);
    take(u2 - r, u2 + r);
  }
  // Abreast of it: near the segment's own line, and between its two ends.
  const length = Math.hypot(u2 - u1, v2 - v1);
  if (length > 0) {
    const ex = (u2 - u1) / length;
    const ey = (v2 - v1) / length;
    let a = -Infinity;
    let b = Infinity;
    const bound = (centre: number, slope: number, low: number, high: number) => {
      // low <= slope * (u - u1) + centre <= high
      if (Math.abs(slope) < 1e-12) {
        if (centre < low || centre > high) b = -Infinity;
        return;
      }
      const p = u1 + (low - centre) / slope;
      const q = u1 + (high - centre) / slope;
      a = Math.max(a, Math.min(p, q));
      b = Math.min(b, Math.max(p, q));
    };
    bound(v1 * ex, ey, -w, w);
    bound(-v1 * ey, ex, 0, length);
    take(a, b);
  }
  return from <= to ? [from, to] : null;
}

interface AreaCut {
  /** Where the line itself is inside. */
  inside: Span[];
  /** Where anything of the area is within the strip. */
  near: Span[];
}

/** Cuts a piece against an area's outline, in metres along the piece. */
function cutArea(piece: Piece, area: Pick<DepthArea, 'rings' | 'bounds'>, w: number): AreaCut {
  const cut: AreaCut = { inside: [], near: [] };
  const { x, y, ux, uy, scale, lengthM } = piece;
  const pad = (w + 1) / scale;
  const x2 = x + (ux * lengthM) / scale;
  const y2 = y + (uy * lengthM) / scale;
  const [west, north, east, south] = area.bounds;
  if (
    west > Math.max(x, x2) + pad ||
    east < Math.min(x, x2) - pad ||
    north > Math.max(y, y2) + pad ||
    south < Math.min(y, y2) - pad
  ) {
    return cut;
  }
  const crossings: number[] = [];
  const clip = (from: number, to: number, into: Span[]) => {
    const a = Math.max(0, from);
    const b = Math.min(lengthM, to);
    if (a <= b) into.push([a, b]);
  };
  for (const ring of area.rings) {
    const last = ring.length - 2;
    let dx = (ring[last]! - x) * scale;
    let dy = (ring[last + 1]! - y) * scale;
    let u1 = dx * ux + dy * uy;
    let v1 = dy * ux - dx * uy;
    for (let i = 0; i < ring.length; i += 2) {
      dx = (ring[i]! - x) * scale;
      dy = (ring[i + 1]! - y) * scale;
      const u2 = dx * ux + dy * uy;
      const v2 = dy * ux - dx * uy;
      if (v1 > 0 !== v2 > 0) crossings.push(u1 - (v1 * (u2 - u1)) / (v2 - v1));
      const span = nearSegment(u1, v1, u2, v2, w);
      if (span) clip(span[0], span[1], cut.near);
      u1 = u2;
      v1 = v2;
    }
  }
  crossings.sort((a, b) => a - b);
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    clip(crossings[i]!, crossings[i + 1]!, cut.inside);
  }
  cut.near.push(...cut.inside);
  return cut;
}

/** Spans joined where they meet or lie within `gap` of each other. */
function joined(spans: readonly Span[], gap = 0): [number, number][] {
  const out: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1] + gap) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** Ground the keel would meet, worse the lower: land, then drying, then by depth. */
interface Ground {
  span: Span;
  level: number;
  hazard: Pick<DepthHazard, 'kind' | 'depthM' | 'text'>;
}
const LAND_LEVEL = -2000;
const DRY_LEVEL = -1000;

function groundOf(area: DepthArea, safeM: number): Omit<Ground, 'span'> | null {
  if (area.kind === 'land') {
    return { level: LAND_LEVEL, hazard: { kind: 'land', depthM: null, text: tr('Land') } };
  }
  if (area.kind === 'dry') {
    return {
      level: DRY_LEVEL,
      hazard: { kind: 'shallow', depthM: 0, text: tr('Shallow: dries at low water') },
    };
  }
  if (area.kind !== 'depth' || area.minM === null || area.minM >= safeM) return null;
  return {
    level: area.minM,
    hazard: {
      kind: 'shallow',
      depthM: area.minM,
      text: tr('Shallow: {depthRangeText}', {
        depthRangeText: depthRangeText(area.minM, area.maxM),
      }),
    },
  };
}

function pointHazard(
  point: DepthPoint,
  safeM: number,
): Pick<DepthHazard, 'kind' | 'depthM' | 'text'> | null {
  const { kind, depthM, type } = point;
  const deepEnough = depthM !== null && depthM >= safeM;
  if (kind === 'rock') return { kind: 'rock', depthM: null, text: tr('Rock') };
  if (deepEnough) return null;
  const depth = depthM === null ? tr('depth unknown') : chartDepthText(depthM);
  switch (kind) {
    case 'sounding':
    case 'shoal':
      return depthM === null
        ? null
        : { kind: 'shallow', depthM, text: tr('Shoal: {depth}', { depth }) };
    case 'wreck':
      // The source calls it harmless to pass over and gives no depth to doubt that with.
      if (depthM === null && type === 'not-dangerous') return null;
      return { kind: 'wreck', depthM, text: tr('Wreck: {depth}', { depth }) };
    case 'obstruction':
      return { kind: 'wreck', depthM, text: tr('Underwater obstruction: {depth}', { depth }) };
    case 'foul':
      // Foul ground catches an anchor; it is only in a keel's way when it is shallow.
      return depthM === null
        ? null
        : { kind: 'wreck', depthM, text: tr('Foul ground: {depth}', { depth }) };
  }
}

export interface DepthCheckOptions {
  /** Draft plus margin (`safeDepthM`). */
  safeM: number;
  /** Half the width of the strip looked at (`depthHalfWidthM`). */
  halfWidthM: number;
  /**
   * The line starts at the boat itself. Land under it is then no hazard ahead, and is
   * told by `startsOnLand` alone. A drawn route that starts on land is a mistake to show.
   */
  fromBoat?: boolean;
}

/** Collects what each piece of a line meets, and turns it into one answer. */
class Scan {
  private readonly ground: Ground[] = [];
  private readonly unsurveyed: Span[] = [];
  private readonly danger: Span[] = [];
  /** Water, shore or land the data accounts for, on the line itself. */
  private readonly known: Span[] = [];
  /** The surveyed part of it. */
  private readonly surveyed: Span[] = [];
  /** By place, since a point near a bend is met from both sides of it. */
  private readonly points = new Map<string, DepthHazard>();
  private survey: SurveyZone | null = null;
  private startsOnLand = false;

  constructor(
    private readonly pieces: readonly Piece[],
    private readonly options: DepthCheckOptions,
  ) {}

  add(piece: Piece, features: DepthFeatures): void {
    const { safeM, halfWidthM, fromBoat } = this.options;
    const shifted = ([from, to]: Span): Span => [from + piece.startM, to + piece.startM];
    for (const area of features.areas) {
      const cut = cutArea(piece, area, halfWidthM);
      if (cut.near.length === 0) continue;
      const inside = cut.inside.map(shifted);
      const near = joined(cut.near).map(shifted);
      if (area.kind === 'danger') {
        this.danger.push(...near);
        continue;
      }
      this.known.push(...inside);
      if (area.kind === 'unsurveyed') {
        this.unsurveyed.push(...near);
        continue;
      }
      this.surveyed.push(...inside);
      const ground = groundOf(area, safeM);
      if (!ground) continue;
      // Inside it, not merely with a shore within the strip.
      const underStart = area.kind === 'land' && inside.some(([from]) => from === 0);
      if (underStart) this.startsOnLand = true;
      for (const span of near) {
        if (fromBoat && underStart && span[0] === 0) continue;
        this.ground.push({ span, ...ground });
      }
    }
    for (const area of features.surveys) {
      // Only the line itself: a strip's edge in an old survey says little about it.
      if (cutArea(piece, area, 0).inside.length > 0) {
        this.survey = worseSurveyZone(this.survey, area.zone);
      }
    }
    for (const point of features.points) {
      const dx = (point.x - piece.x) * piece.scale;
      const dy = (point.y - piece.y) * piece.scale;
      const along = Math.min(piece.lengthM, Math.max(0, dx * piece.ux + dy * piece.uy));
      const across = dy * piece.ux - dx * piece.uy;
      const away = Math.hypot(dx * piece.ux + dy * piece.uy - along, across);
      if (away > halfWidthM) continue;
      const hazard = pointHazard(point, safeM);
      if (!hazard) continue;
      const key = `${point.kind}:${point.x}:${point.y}`;
      if (this.points.has(key)) continue;
      this.points.set(key, {
        ...hazard,
        ...(point.name ? { text: `${hazard.text} (${point.name})` } : {}),
        distanceM: piece.startM + along,
        at: fromWorld(point.x, point.y),
        offsetM: across,
      });
    }
  }

  private place(alongM: number): LatLng {
    const piece =
      this.pieces.findLast((candidate) => candidate.startM <= alongM) ?? this.pieces[0]!;
    return placeOn(piece, alongM - piece.startM);
  }

  finish(): DepthCheckResult {
    const last = this.pieces[this.pieces.length - 1];
    const checkedM = last ? last.startM + last.lengthM : 0;
    const known = joined(this.known, SEAM_M);
    const surveyed = joined(this.surveyed);
    const check: DepthCheck = {
      checkedM,
      coveredM: Math.min(
        checkedM,
        surveyed.reduce((sum, [from, to]) => sum + to - from, 0),
      ),
      survey: this.survey,
      startsOnLand: this.startsOnLand,
    };

    const hazards: DepthHazard[] = [];
    const add = (distanceM: number, hazard: Pick<DepthHazard, 'kind' | 'depthM' | 'text'>) =>
      hazards.push({ ...hazard, distanceM, at: this.place(distanceM) });

    // One entry where shallow ground begins, and one each time it gets worse.
    const runs: { to: number; level: number }[] = [];
    for (const { span, level, hazard } of this.ground.sort(
      (a, b) => a.span[0] - b.span[0] || a.level - b.level,
    )) {
      const run = runs[runs.length - 1];
      if (run && span[0] <= run.to + JOIN_M) {
        run.to = Math.max(run.to, span[1]);
        if (level >= run.level) continue;
        run.level = level;
      } else runs.push({ to: span[1], level });
      add(span[0], hazard);
    }

    // A shoal inside ground already reported as that shallow adds nothing.
    const reported = (alongM: number, depthM: number) =>
      this.ground.some(
        ({ span, level }) => span[0] <= alongM && span[1] >= alongM && level <= depthM,
      );
    const seen: DepthHazard[] = [];
    for (const point of [...this.points.values()].sort((a, b) => a.distanceM - b.distanceM)) {
      if (point.kind === 'shallow') {
        if (reported(point.distanceM, point.depthM!)) continue;
        const beside = seen.some(
          (other) =>
            other.kind === 'shallow' &&
            point.distanceM - other.distanceM < 2 * JOIN_M &&
            other.depthM! <= point.depthM!,
        );
        if (beside) continue;
      }
      seen.push(point);
      hazards.push(point);
    }

    for (const [from] of joined(this.danger, JOIN_M)) {
      add(from, { kind: 'rock', depthM: null, text: tr('Marked danger area') });
    }
    for (const [from] of joined(this.unsurveyed, JOIN_M)) {
      add(from, { kind: 'unsurveyed', depthM: null, text: tr('Not surveyed: depth unknown') });
    }
    if (known.length === 0) {
      if (hazards.length === 0) return { ...check, status: 'no-data' };
      add(0, { kind: 'unsurveyed', depthM: null, text: DEPTH_CHECK_TEXT['no-data'] });
    } else {
      let end = 0;
      for (const [from, to] of [...known, [checkedM, checkedM] as const]) {
        if (from - end > SEAM_M) {
          add(end, { kind: 'unsurveyed', depthM: null, text: DEPTH_CHECK_TEXT['no-data'] });
        }
        end = Math.max(end, to);
      }
    }

    const [first, ...rest] = hazards.sort((a, b) => a.distanceM - b.distanceM);
    return first
      ? { ...check, status: 'found', hazards: [first, ...rest] }
      : { ...check, status: 'nothing-found' };
  }
}

/**
 * What the given depth data holds along a line, nearest first. `features` must
 * cover the line and `halfWidthM` around it (`depthCheckBox`). A line of one
 * point asks about that place alone, for a boat lying still.
 */
export function depthHazards(
  line: readonly LatLng[],
  features: DepthFeatures,
  options: DepthCheckOptions,
): DepthCheckResult {
  const pieces = piecesOf(line);
  const scan = new Scan(pieces, options);
  for (const piece of pieces) scan.add(piece, features);
  return scan.finish();
}

/** Reads the data a line needs, a stretch at a time, and checks it. */
export async function checkDepths(
  source: DepthSource,
  line: readonly LatLng[],
  options: DepthCheckOptions,
  /** Stop reading: the answer is no longer wanted, and the promise rejects. */
  signal?: AbortSignal,
): Promise<DepthCheckResult> {
  const pieces = piecesOf(line);
  const scan = new Scan(pieces, options);
  for (const piece of pieces) {
    // Not `throwIfAborted`, which React Native's own signal does not have.
    if (signal?.aborted) throw new Error('aborted');
    scan.add(piece, await source.near(pieceBox(piece, options.halfWidthM)));
  }
  return scan.finish();
}

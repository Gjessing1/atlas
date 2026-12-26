/**
 * The derive service's wire contract — cell addressing and the shapes
 * `/api/potential/…` speaks.
 *
 * It lives in the engine package rather than in the backend because both ends
 * need the same answers and neither may guess: the server derives cells and the
 * clients decide *which* cells they are looking at, whether the viewport is
 * inside Norway at all, and what to call the surface once it lands. Two
 * implementations of "which z11 tile is this point in" would be a registration
 * bug waiting to happen — the derived pixels are only trustworthy because
 * everyone agrees on the grid.
 *
 * Nothing here fetches. The URL builders hand back strings; the client owns the
 * request, because web and Android disagree about origins and MapLibre wants a
 * `{z}/{x}/{y}` template rather than a URL.
 */

import type { ConditionFactor } from '@atlas/conditions';
import type { LatLng, LngLatBbox, StandProtection } from '@atlas/core';
import type { PotentialExplanation } from './explain.js';
import type { Season } from './species.js';
import type { SurfaceBandKey, SurfaceVocabulary } from './surface.js';

// ---- cell addressing ------------------------------------------------------

/**
 * The derive grid: **fixed z11 cells**, not user-drawn areas (D2 of
 * docs/FISH-HUNT-ENGINE.md). One cell is one z11 web-mercator tile — about
 * 9.8 × 9.8 km of ground at 60°N.
 */
export const CELL_ZOOM = 11;

/** Highest zoom served from a cell's own pixels; above this the client overzooms. */
export const CELL_MAX_TILE_ZOOM = 13;

/** Highest zoom of a lake surface, whose shoreline is drawn again from the polygon. */
export const LAKE_MAX_TILE_ZOOM = 14;

export const LAKE_FISHING_LAYER = 'lake-fishing';
export const SHORE_FISHING_LAYER = 'shore-fishing';

/** Bound a single preparation request against the public source services. */
export const MAX_POTENTIAL_CELLS = 12;

const WEB_MERCATOR_EXTENT = 20037508.342789244;

/**
 * Norway's data envelope. Every input is a Norwegian government service, so a
 * cell outside this box has nothing to derive from — and per the Norway-only
 * rule (ARCHITECTURE.md) that must read as *absent*, never as an error.
 *
 * Svalbard and Jan Mayen are deliberately outside: NVE's lake register and
 * NIBIO's land cover do not cover them, so a cell there would derive an empty
 * surface that looks like a bug.
 */
export const NORWAY_ENVELOPE: LngLatBbox = [4.0, 57.5, 31.6, 71.4];

export interface Cell {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

/** `11/1083/596` — the cell's canonical name, and a safe path fragment. */
export function cellId(cell: Cell): string {
  return `${cell.z}/${cell.x}/${cell.y}`;
}

/** Parses `11/1083/596`; null for anything that is not a valid cell address. */
export function parseCellId(id: string): Cell | null {
  const parts = id.split('/');
  if (parts.length !== 3) return null;
  const [z, x, y] = parts.map(Number);
  if (z !== CELL_ZOOM) return null;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  const span = 2 ** CELL_ZOOM;
  if (x! < 0 || y! < 0 || x! >= span || y! >= span) return null;
  return { z: CELL_ZOOM, x: x!, y: y! };
}

/** Latitude of a web-mercator northing, in degrees. */
function mercatorToLat(northing: number): number {
  return (Math.atan(Math.sinh((northing / WEB_MERCATOR_EXTENT) * Math.PI)) * 180) / Math.PI;
}

/** The tile's own extent in WGS84 degrees, `[west, south, east, north]`. */
export function cellBounds(cell: Cell): LngLatBbox {
  const size = (2 * WEB_MERCATOR_EXTENT) / 2 ** cell.z;
  const minX = -WEB_MERCATOR_EXTENT + cell.x * size;
  const maxY = WEB_MERCATOR_EXTENT - cell.y * size;
  return [
    (minX / WEB_MERCATOR_EXTENT) * 180,
    mercatorToLat(maxY - size),
    ((minX + size) / WEB_MERCATOR_EXTENT) * 180,
    mercatorToLat(maxY),
  ];
}

/** The z11 cell containing a point. */
export function cellAt(lat: number, lng: number): Cell {
  const n = 2 ** CELL_ZOOM;
  const latRad = (lat * Math.PI) / 180;
  return {
    z: CELL_ZOOM,
    x: Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n))),
    y: Math.min(
      n - 1,
      Math.max(
        0,
        Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n),
      ),
    ),
  };
}

/** Does any part of this cell fall inside the Norwegian data envelope? */
export function inNorway(cell: Cell): boolean {
  const [west, south, east, north] = cellBounds(cell);
  const [w, s, e, n] = NORWAY_ENVELOPE;
  return west < e && east > w && south < n && north > s;
}

/**
 * Every derivable cell a viewport touches, nearest the centre first — so the
 * water the user is actually looking at is prepared before the corners.
 *
 * `limit` is a hard cap rather than an error: a zoomed-out viewport can span
 * hundreds of cells, and the honest answer there is "zoom in" (the UI shows a
 * hint below z11), not a queue of two hundred derives against public services.
 */
export function cellsForBbox(bbox: LngLatBbox, limit = MAX_POTENTIAL_CELLS): Cell[] {
  const [west, south, east, north] = bbox;
  const topLeft = cellAt(north, west);
  const bottomRight = cellAt(south, east);
  const centre = cellAt((north + south) / 2, (west + east) / 2);
  const cells: Cell[] = [];
  for (let y = topLeft.y; y <= bottomRight.y; y++) {
    for (let x = topLeft.x; x <= bottomRight.x; x++) {
      const cell: Cell = { z: CELL_ZOOM, x, y };
      if (inNorway(cell)) cells.push(cell);
    }
  }
  cells.sort(
    (a, b) =>
      Math.hypot(a.x - centre.x, a.y - centre.y) - Math.hypot(b.x - centre.x, b.y - centre.y),
  );
  return cells.slice(0, limit);
}

// ---- wire shapes ----------------------------------------------------------

/** One thing a surface can be tuned for — a species, a quarry. */
export interface PotentialTarget {
  readonly value: string;
  readonly label: string;
  /**
   * One line saying what choosing this changes about the arithmetic. The picker
   * is the only place a surface can teach what it is tuned for, so a target that
   * needs no explanation is a sign the target list is unclear.
   */
  readonly caption?: string;
  /** Picker heading this target sits under, e.g. `Forest grouse`. */
  readonly group?: string;
}

/** GET /api/potential/layers — what this build can derive. */
export interface PotentialLayerMeta {
  /** URL and cache-path segment, e.g. `lake-fishing`. */
  readonly layer: string;
  readonly label: string;
  readonly rev: number;
  /** Never empty: a surface with no declared target is meaningless (D4). */
  readonly targets: readonly PotentialTarget[];
  readonly vocabulary: SurfaceVocabulary;
}

export interface PotentialLayersResponse {
  readonly cellZoom: number;
  readonly maxTileZoom: number;
  readonly layers: readonly PotentialLayerMeta[];
}

/** One input's provenance, as recorded when the cell was derived. */
export interface PotentialInputRecord {
  readonly id: string;
  readonly label: string;
  /** The service, as a human would name it. */
  readonly source: string;
  /** Did it answer? A *missing* input must read as unknown, never as bad ground. */
  readonly ok: boolean;
  /** What arrived: counts, extents, byte sizes. */
  readonly detail: string;
  /** Whether this cell's copy came from disk rather than the network. */
  readonly cached: boolean;
  /** When the data was fetched (epoch ms). */
  readonly fetchedAt: number;
}

/**
 * - `drinking-water`: a reservoir for it, where fishing is often banned.
 * - `recorded`: the species has been recorded in the lake.
 * - `unlikely`: the lake lies higher than the species is likely to live.
 */
export type LakeFlag = 'drinking-water' | 'recorded' | 'unlikely';

/**
 * Whether the species is known to live in a lake. Records of fish, kept apart from the score: water
 * that suits trout is not a lake with trout in it.
 */
export interface LakeFish {
  /**
   * - `found`: caught, seen or reported there.
   * - `lost`: a stock that was there and is reported gone.
   * - `not-mentioned`: people who know the lake were asked and did not name it. Weak evidence.
   */
  readonly status: 'found' | 'lost' | 'not-mentioned';
  readonly year: number | null;
  /** The stock was reported as put out by people. */
  readonly stocked?: boolean;
  /** A later survey that did not name it, beside an older record. */
  readonly notMentioned?: number;
  /** The register has one number for several lakes, so the record may belong to a neighbour. */
  readonly shared?: boolean;
}

/** What one lake says about itself, apart from where in it to fish. */
export interface PotentialLakeVerdict {
  /** The register's name, when it stands for this one body of water. */
  readonly name?: string;
  /** How good the lake is at all, compared with other lakes. */
  readonly tier: string;
  /** Read from depth contours as well as the shoreline, or from the shoreline alone. */
  readonly basis: 'depth' | 'shore';
  /** Does any part of it stand clear of the rest? */
  readonly standout: boolean;
  /** Things to know about this lake; the client has the words (`lakeCard`). */
  readonly flags?: readonly LakeFlag[];
  /** Records of the species in it. Absent when nobody has recorded or asked. */
  readonly fish?: LakeFish;
}

/**
 * A derived cell's manifest: the coverage verdict and the provenance of every
 * input behind it — what makes a surface auditable months later instead of
 * re-probing and guessing.
 */
export interface PotentialCellManifest {
  /** `11/1083/596`. */
  readonly cell: string;
  readonly layer: string;
  readonly target: string;
  /** The model's revision at derive time. */
  readonly rev: number;
  readonly engineRev: number;
  readonly derivedAt: number;
  /** Ground metres per raster pixel. */
  readonly cellSizeM: number;
  readonly bounds: LngLatBbox;
  readonly inputs: readonly PotentialInputRecord[];
  readonly contrast: {
    readonly standout: boolean;
    readonly validCells: number;
    readonly spread: number;
    readonly reason: string;
  };
  /** Absolute quality tier, or null when the model supplied no prior. */
  readonly tier: string | null;
  /**
   * Lake surfaces: one verdict per lake, in the codes of the `signals.lake` plane. Present means the
   * rank plane holds each lake's own ranking, scaled by the lake's quality (`local.ts`).
   */
  readonly lakes?: readonly PotentialLakeVerdict[];
  readonly notes: readonly string[];
  /** Fraction of the cell that carries a score, 0..1. */
  readonly coverage: number;
  /** Content ETag shared by every tile of this cell. */
  readonly etag: string;
  /**
   * How many **repair** derives have already been run on this cell and still
   * left an input failed. Absent when the cell is whole, which is the normal
   * case; present it is both the backoff's clock and the honest record that
   * this surface has been retried and is still missing something.
   */
  readonly repairs?: number;
  /**
   * Derive this cell again when it is next looked at after this (epoch ms). Set by a model whose
   * inputs go out of date, such as fishing closures; absent for terrain, which does not.
   */
  readonly validUntil?: number;
  /** The season the scores were worked out for, when they depend on it. */
  readonly season?: Season;
  /** Legend vocabulary, so a client renders the right words. */
  readonly vocabulary: SurfaceVocabulary;
  /**
   * The persisted signal planes behind this cell, or null when the model
   * supplied none. Their *order* is the file layout, so this is the header of
   * the `.signals` blob beside the manifest, not decoration.
   */
  readonly signals: {
    readonly pixels: number;
    /** Plane order in the blob; `rank` is always first. */
    readonly planes: readonly string[];
    /** One entry per weighted signal, in plane order after `rank`. */
    readonly terms: readonly {
      readonly key: string;
      readonly label: string;
      readonly weight: number;
      /**
       * Absent here means "this pixel is in the other state", not "the data is
       * missing" — see `CombineTerm.exclusive`. Persisted because the explain
       * card is rendered from the planes long after the model that knew.
       */
      readonly exclusive?: boolean;
    }[];
    /**
     * Hunter-side planning planes appended after the ordinary explain terms.
     * Optional so cells from pre-E8 models and every fishing model retain the
     * same wire shape.
     */
    readonly standPlan?: {
      readonly maxRangeM: number;
      readonly score: string;
      readonly vantage: string;
      readonly directions: readonly {
        readonly key: string;
        readonly label: string;
        readonly bearing: number;
        readonly lane: string;
        readonly pair: string;
        readonly aim: string;
      }[];
    };
    /** Plane of codes: n is `lakes[n]` of the manifest. */
    readonly lake?: string;
    /** Surveyed depth, a plane of 0..1 of `maxM`; nodata where there are no contours. */
    readonly depth?: { readonly plane: string; readonly maxM: number };
    /** Estimated fall of the bottom off the bank, a plane of 0..1 of `max` metres per metre. */
    readonly grade?: { readonly plane: string; readonly max: number };
    /**
     * Where in its block of pixels a sample is strongest, a plane of codes: n is column `n % step`
     * of row `n / step`. The middle of a sample can lie on land; this pixel is always scored water.
     */
    readonly peak?: { readonly plane: string; readonly step: number };
    /** Lakes: distance to land, a plane of 0..1 of `maxM`. Decides what can be reached from the bank. */
    readonly bank?: { readonly plane: string; readonly maxM: number };
    /** Lakes: why water carries no estimate. A plane of codes: n is `reasons[n - 1]`. */
    readonly scope?: { readonly plane: string; readonly reasons: readonly PotentialScopeReason[] };
    /** Shore fishing: why unscored water is unscored, and the best cast from each position. */
    readonly shore?: {
      /** Plane of codes: n is `reasons[n - 1]`; nodata has nothing to explain. */
      readonly scope: string;
      readonly reasons: readonly PotentialScopeReason[];
      /** Plane of codes: n is the direction `bearings[n]`. */
      readonly bearing: string;
      readonly bearings: readonly string[];
      /** Depth plane, 0..1 of `maxDepthM`. */
      readonly depth: string;
      readonly maxDepthM: number;
      readonly castM: number;
    };
  } | null;
}

/** Why a stretch of water carries no score: not the same thing as scoring low. */
export interface PotentialScopeReason {
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

export type PotentialCellStatus = 'queued' | 'running' | 'done' | 'failed' | 'ready';

/** What a client needs to know about one cell of a requested area. */
export interface PotentialCellState {
  readonly cell: string;
  readonly status: PotentialCellStatus;
  readonly error?: string;
  /**
   * This cell is `ready` **and** being re-derived: it was built while one of its
   * upstreams was down, and that upstream is answering again. The surface on
   * screen stays the one it already had until the repair lands, so this is not a
   * kind of "not ready" — it is a promise that a better one is coming.
   */
  readonly repairing?: boolean;
  /** Present once derived: the coverage note and provenance for that cell. */
  readonly manifest?: PotentialCellManifest;
}

/** POST /api/potential/prepare — "I am looking here". */
export interface PotentialPrepareRequest {
  readonly layer: string;
  readonly target: string;
  readonly bbox: LngLatBbox;
}

export interface PotentialPrepareResponse {
  readonly layer: string;
  readonly target: string;
  readonly cellZoom: number;
  readonly cells: readonly PotentialCellState[];
  readonly ready: number;
  /**
   * Cells still queued or running — **only** what is going to change on its
   * own, because a client polls while this is above zero. A failed cell is
   * terminal and is counted in `failed` instead.
   */
  readonly working: number;
  /** Cells whose derive gave up. Absent on servers older than this field. */
  readonly failed?: number;
  /**
   * Ready cells being re-derived because an upstream they missed has come back.
   * A client polls while this is above zero — the tiles will change under the
   * same URLs — but says nothing about it: the surface is already usable, and
   * announcing maintenance on a working map only invites doubt. Absent on
   * servers older than this field.
   */
  readonly repairing?: number;
  /** No cell of this viewport is inside the Norwegian envelope. */
  readonly outsideCoverage: boolean;
}

/**
 * GET /api/potential/:layer/:target/explain — why *this point* scores what it
 * does (D4), plus the cell-level context that decides whether the number may be
 * believed at all.
 */
export interface PotentialExplainResponse extends PotentialExplanation {
  readonly cell: string;
  readonly layer: string;
  readonly target: string;
  readonly vocabulary: SurfaceVocabulary;
  readonly tier: string | null;
  /**
   * The contrast gate's verdict travels with every answer: on a surface with no
   * standout, "top 3 %" means nothing and the client must be able to say so.
   */
  readonly standout: boolean;
  readonly contrast: string;
  /** The tapped lake's own verdict, on a surface that ranks each lake against itself. */
  readonly lake?: PotentialLakeVerdict;
  /** Depth at the point in metres, only from a survey. */
  readonly depthM?: number;
  /** Estimated fall of the bottom off the nearest bank, metres per metre, without a survey. */
  readonly bankGrade?: number;
  /** Lakes: what each factor reads on average over the lake, to tell what sets this spot apart. */
  readonly typical?: Readonly<Record<string, number>>;
  /** The nearest clearly stronger spot in the same lake; absent where this is as good as it gets. */
  readonly better?: LatLng;
  readonly season?: Season;
  readonly notes: readonly string[];
  readonly inputs: readonly PotentialInputRecord[];
  /** Set on water the model leaves out, with the reason. `band` is null there. */
  readonly unscored?: PotentialScopeReason;
}

/**
 * How a spot is reached on foot from the nearest drivable road — the number
 * that decides whether a prime shoreline is tonight's plan or next summer's.
 */
export interface PotentialSpotAccess {
  readonly distanceM: number;
  readonly durationS: number;
  /** Lakes: straight-line distance from the spot to the nearest path or road the router knows. */
  readonly pathM?: number;
  /**
   * The router could not walk the last stretch (no path reaches the water), so
   * this is a straight-line floor rather than a route. Said out loud in the UI:
   * an over-confident "12 min" to a spot with no path to it is exactly the kind
   * of number that gets someone into a bog at dusk.
   */
  readonly approximate: boolean;
  /** Where the walk starts — the nearest point on a road a car can reach. */
  readonly from: LatLng;
  /**
   * Hunter-only reading of the mapped walk-in against the habitat signals.
   * Null when route geometry was unavailable or the derived surface does not
   * cover enough of either the route or direct fallback to make a claim.
   */
  readonly approach?: PotentialApproachAssessment | null;
}

export type PotentialApproachRisk = 'clear' | 'caution' | 'high';

/** Whether a mapped approach enters likely holding cover before the stand. */
export interface PotentialApproachAssessment {
  readonly risk: PotentialApproachRisk;
  /** Whether this follows Valhalla geometry or the stated direct off-path fallback. */
  readonly basis: 'mapped-route' | 'direct-line';
  /** Route metres crossing strong habitat with young or mature cover. */
  readonly holdingCoverM: number;
  /** Route metres for which the persisted habitat signals could be read. */
  readonly assessedM: number;
}

/** One spoke of a hunting stand's terrain/canopy shooting-lane rose. */
export interface PotentialStandLane {
  readonly key: string;
  readonly label: string;
  readonly bearing: number;
  /** Modelled visible open ground, capped at the planner's maximum. */
  readonly rangeM: number;
}

/** Hunter-side half of a paired habitat/stand recommendation (E8). */
export interface PotentialStandPlan {
  readonly maxRangeM: number;
  /** Elevation above/below the mean ground within maxRangeM. */
  readonly vantageM: number;
  readonly lanes: readonly PotentialStandLane[];
  /** Direction and distance of the quarry habitat this stand is paired with. */
  readonly aim: {
    readonly label: string;
    readonly bearing: number;
    readonly distanceM: number;
    readonly position: LatLng;
  };
  /** The safety boundary: terrain/canopy visibility is not a backstop check. */
  readonly warning: string;
  readonly protection?: readonly StandProtection[] | null;
}

/** One numbered recommendation from "best spots in view". */
export interface PotentialSpot {
  /** Stable within a response, and the id the map markers carry. */
  readonly id: string;
  readonly position: LatLng;
  /** The derived cell this came out of, for provenance. */
  readonly cell: string;
  /** Percentile rank within its own cell, 0..1. */
  readonly rank: number;
  /** Rank over the wider derive cell; `rank` is recomputed for the requested view. */
  readonly cellRank: number;
  /** `rank` as 0..100, the same number the explain card quotes. */
  readonly score: number;
  readonly band: SurfaceBandKey;
  readonly bandLabel: string;
  /** The strongest factor's own sentence — why *this* point, in one line. */
  readonly reason: string;
  /** The full weighted breakdown, in the weather card's shape. */
  readonly factors: readonly ConditionFactor[];
  /** Null when the router could not be asked, or found no road at all. */
  readonly access: PotentialSpotAccess | null;
  /** Present for hunting: the marker is a stand paired with the habitat heatmap. */
  readonly stand: PotentialStandPlan | null;
  /** Marker colour, where the surface is a heatmap rather than the stepped bands. */
  readonly color?: string;
  /** Lakes: the water around the spot that scores about as well, as rings of `[lng, lat]`. */
  readonly area?: readonly (readonly (readonly [number, number])[])[];
  /** Lakes: metres from land, where it is more than a cast. */
  readonly offshoreM?: number;
  /** Lakes: name of the lake, and what is known about the species in it. */
  readonly lake?: string;
  readonly fish?: LakeFish;
}

/** Fishing from land reaches a cast out; a boat reaches everything. */
export type FishingFrom = 'bank' | 'boat';

/** GET /api/potential/:layer/:target/spots?bbox=w,s,e,n */
export interface PotentialSpotsResponse {
  readonly layer: string;
  readonly target: string;
  readonly vocabulary: SurfaceVocabulary;
  /** Hunting returns stands over the habitat heatmap; fishing returns habitat spots. */
  readonly mode: 'habitat' | 'stands';
  /** Strongest first, already thinned to real alternatives. */
  readonly spots: readonly PotentialSpot[];
  /**
   * Cells under this view that are not derived yet. Above zero the shortlist is
   * **provisional** — the best water in view may still be building — and the UI
   * has to say so rather than presenting eight of them as the answer.
   */
  readonly pending: number;
  /**
   * Derived cells whose contrast gate found no standout. Not a failure: it is
   * the surface declining to point at anything, and the reason an empty list
   * can be honest.
   */
  readonly flat: number;
  /** Whether walk-in times could be asked for at all (the router may be down). */
  readonly accessAvailable: boolean;
  /** Why the list is empty or short. Null when it needs no explanation. */
  readonly note: string | null;
}

// ---- URLs -----------------------------------------------------------------

/** Where the derive service lives. `origin` is '' on the web (same-origin). */
export function potentialLayersUrl(origin: string): string {
  return `${origin}/api/potential/layers`;
}

export function potentialPrepareUrl(origin: string): string {
  return `${origin}/api/potential/prepare`;
}

export function fishingLakeUrl(origin: string, at: LatLng): string {
  return `${origin}/api/potential/lake?lat=${at.lat.toFixed(6)}&lng=${at.lng.toFixed(6)}`;
}

/**
 * A derived layer's MapLibre raster template. The `{z}/{x}/{y}` placeholders
 * are left for the map to substitute, exactly like `overlayTileUrl`.
 *
 * No cache-busting parameter, on purpose: a re-derive rewrites the *same* URL
 * and the route answers `no-cache` with a content ETag, so the client
 * revalidates and can never be shown a surface that has since been rebuilt.
 */
export function potentialTileUrl(origin: string, layer: string, target: string): string {
  return (
    `${origin}/api/potential/${encodeURIComponent(layer)}/${encodeURIComponent(target)}` +
    `/{z}/{x}/{y}.png`
  );
}

export function potentialExplainUrl(
  origin: string,
  layer: string,
  target: string,
  at: LatLng,
): string {
  return (
    `${origin}/api/potential/${encodeURIComponent(layer)}/${encodeURIComponent(target)}/explain` +
    `?lat=${at.lat}&lng=${at.lng}`
  );
}

/**
 * The shortlist for what is on screen. A GET with the bbox in the query, so it
 * caches and retries like any read — the cells it reads were queued by
 * `/prepare`, and asking for spots never starts work of its own.
 */
export function potentialSpotsUrl(
  origin: string,
  layer: string,
  target: string,
  bbox: LngLatBbox,
  limit?: number,
  from?: FishingFrom,
): string {
  const query = new URLSearchParams({ bbox: bbox.map((n) => n.toFixed(6)).join(',') });
  if (limit !== undefined) query.set('limit', String(limit));
  if (from === 'boat') query.set('from', from);
  return (
    `${origin}/api/potential/${encodeURIComponent(layer)}/${encodeURIComponent(target)}/spots` +
    `?${query.toString()}`
  );
}

export function potentialCellUrl(
  origin: string,
  layer: string,
  target: string,
  cell: Cell,
): string {
  return (
    `${origin}/api/potential/${encodeURIComponent(layer)}/${encodeURIComponent(target)}` +
    `/cell/${cell.x}/${cell.y}.json`
  );
}

/** Does this answer hold a score, or a reason for having none? Dry land holds neither. */
export function explainsPoint(body: PotentialExplainResponse): boolean {
  return body.band !== null || body.unscored !== undefined;
}

import type { LayerMeta } from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from '../status.js';
import type { FetchLike, HostGates, UpstreamGateOptions } from '../upstream.js';
import type { OverlayLayer } from './catalog.js';

export interface OverlayApiOptions {
  /** Disk tile cache root (disposable volume — wipe freely). */
  cacheDir: string;
  /** Test seam: replaces the built-in Norwegian registry. */
  layers?: OverlayLayer[];
  /**
   * Vector layers appended to the /api/layers catalog. They have no upstream —
   * their `/api/overlay/:id/features` route is registered by whoever owns the
   * data (the NVDB speed-camera layer lives beside the other NVDB routes), so
   * the raster registry only lists them and never probes or proxies them.
   */
  extraMeta?: LayerMeta[];
  /** Rows that come and go, or change, while the server runs; asked on every catalog read. */
  liveMeta?: () => Promise<LayerMeta[]>;
  /** Test seam: upstream HTTP. */
  fetchImpl?: typeof fetch;
  /** Test seam: env for token gating / URL substitution. */
  env?: Record<string, string | undefined>;
  /** Health registry: each configured layer is a probed source. */
  status?: StatusRegistry;
  /**
   * Extra card rows for a layer's nearest identify answer, by layer id —
   * evidence another source holds about the same spot (the newest Regobs ice
   * report on a weakened-ice polygon). A rejection or timeout adds nothing.
   *
   * On a layer with no identify source of its own the rows are the whole
   * answer (the tide on the nautical chart): none means nothing there, and a
   * rejection is reported as one.
   */
  identifyExtras?: Record<string, IdentifyExtra>;
  /** Test seam: pacing and rest for each upstream host's gate. */
  upstream?: UpstreamGateOptions;
}

export type IdentifyExtra = (
  at: { lat: number; lng: number },
  bounds?: { west: number; south: number; east: number; north: number },
) => Promise<Record<string, string>>;

/**
 * Per-registration state the tile, identify and label routes share. Built once
 * by `registerOverlayApi`; nothing here is module-level, so two app instances
 * (and two tests) never see each other's layers, caches or fetch stub.
 */
export interface OverlayContext {
  app: FastifyInstance;
  /** Configured layers, tokenless ones already dropped. */
  layers: OverlayLayer[];
  byId: Map<string, OverlayLayer>;
  fetchImpl: typeof fetch;
  /**
   * `fetchImpl` through the upstream host's gate (`gatedFetch`): six calls at
   * once per host, and a rest after a 429, a 503 or a dead connection during
   * which it throws `UpstreamBusyError` without asking. Every route that
   * reaches an agency on a user's behalf goes through it.
   */
  upstream: FetchLike;
  gates: HostGates;
  env: Record<string, string | undefined>;
  cacheDir: string;
  /** Records upstream reachability for a layer on the status page. */
  record(layerId: string, ok: boolean, detail?: string): void;
  identifyExtras: Record<string, IdentifyExtra>;
}

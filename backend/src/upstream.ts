import type { FastifyReply } from 'fastify';
import type { StatusRegistry } from './status.js';

/**
 * The parts of a well-behaved upstream client that every proxy needs. They come
 * from the POI source (poi-source.ts), which learned them by getting this host
 * refused by overpass-api.de on 2026-09-19. Each proxy takes the parts that fit
 * its provider:
 *
 * - `LruMap`: a cache bounded by entry count. When it is full it evicts the
 *   least recently used entry instead of dropping everything.
 * - `SingleFlight`: identical requests in flight share one upstream call.
 * - `UpstreamGate`: at most N calls at once, a minimum gap between starts, and
 *   a rest after any failure. During the rest, callers fail fast with
 *   `UpstreamBusyError` instead of queueing more.
 * - `restAfterFailure`: how long that rest lasts. It doubles with each failure
 *   and is never shorter than the provider's `Retry-After`, or 30 s after a
 *   429. A refused connection gets the maximum at once, because that is how
 *   some operators enforce a ban.
 * - `UpstreamCache`: the three above put together for the common shape, a
 *   value per stable key with a lifetime. A fresh copy never reaches upstream;
 *   a stale one is the answer while the gate rests or when the refetch fails,
 *   so a dead upstream is asked once per rest, not once per request.
 * - `upstreamReporter`: what a proxy writes to its status row, including the
 *   `…; backing off N s` while it rests.
 * - `gatedFetch` / `HostGates`: a fetch through a gate (one, or one per host
 *   for a proxy over many providers) for request-shaped traffic that has no
 *   cache to fall back on. It rests on the provider's overload signals only.
 */

/** The upstream is resting after a failure; ask again in `retryAfterS`. */
export class UpstreamBusyError extends Error {
  constructor(
    readonly retryAfterS: number,
    message = 'upstream is backing off',
  ) {
    super(message);
  }
}

/** An upstream answer that was not a usable one; `retryAfterS` when it said when to come back. */
export class UpstreamHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfterS?: number,
  ) {
    super(message);
  }
}

/** `Retry-After` in seconds, given as delta-seconds or an HTTP-date; undefined when absent or past. */
export function retryAfterSeconds(header: string | null, now = Date.now()): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/** Throws `UpstreamHttpError` (with any `Retry-After`) unless the answer is a 2xx. */
export function assertOk(res: Response, label: string): Response {
  if (res.ok) return res;
  throw new UpstreamHttpError(
    res.status,
    `${label} HTTP ${res.status}`,
    retryAfterSeconds(res.headers.get('retry-after')),
  );
}

/** A status-page line: fetch's own errors (network, timeout) all mean "unreachable". */
export function failureReason(error: unknown): string {
  if (error instanceof UpstreamHttpError) return error.message;
  if (!(error instanceof Error) || error.name === 'TypeError' || error.name === 'TimeoutError') {
    return 'unreachable';
  }
  return error.message;
}

/** A refused connection is how overpass-api.de enforces a ban. */
export function refused(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } })?.cause;
  return (
    cause?.code === 'ECONNREFUSED' || !!cause?.errors?.some((item) => item.code === 'ECONNREFUSED')
  );
}

export interface RestPolicy {
  /** Rest after the first failure; each further failure in a row doubles it. */
  baseMs: number;
  maxMs: number;
}

/**
 * How long an upstream rests after its `failures`-th failure in a row. Every
 * failure counts: operators ban clients that keep collecting 429s, and a
 * malformed query repeated on every request is the same load.
 */
export function restAfterFailure(failures: number, error: unknown, policy: RestPolicy): number {
  if (refused(error)) return policy.maxMs;
  const doubling = policy.baseMs * 2 ** Math.max(0, failures - 1);
  const http = error instanceof UpstreamHttpError ? error : null;
  const asked = (http?.retryAfterS ?? 0) * 1000;
  const floor = http?.status === 429 ? 30_000 : 0;
  return Math.min(policy.maxMs, Math.max(doubling, asked, floor));
}

/** 503 with `Retry-After`: tells our own client when to come back instead of letting it retry. */
export function sendBusy(reply: FastifyReply, error: UpstreamBusyError, message: string) {
  reply.header('Retry-After', String(error.retryAfterS));
  return reply.code(503).send({ error: message });
}

export interface LruBudget<V> {
  /** Total of `sizeOf` over every entry; the oldest go until it fits. */
  maxBytes: number;
  sizeOf: (value: V) => number;
}

/**
 * A Map capped at `maxEntries`, and optionally at a byte budget, that evicts
 * the least recently used entry.
 */
export class LruMap<K, V> {
  private readonly map = new Map<K, V>();
  private bytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly budget?: LruBudget<V>,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key)!;
    this.map.delete(key);
    this.map.set(key, value); // most recently used last
    return value;
  }

  set(key: K, value: V): this {
    this.delete(key);
    this.map.set(key, value);
    if (this.budget) this.bytes += this.budget.sizeOf(value);
    for (const oldest of this.map.keys()) {
      if (this.map.size <= this.maxEntries && (!this.budget || this.bytes <= this.budget.maxBytes))
        break;
      this.delete(oldest);
    }
    return this;
  }

  delete(key: K): boolean {
    if (!this.map.has(key)) return false;
    if (this.budget) this.bytes -= this.budget.sizeOf(this.map.get(key)!);
    return this.map.delete(key);
  }
}

/** Identical calls in flight share one promise. */
export class SingleFlight<K, V> {
  private readonly inflight = new Map<K, Promise<V>>();

  run(key: K, task: () => Promise<V>): Promise<V> {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const promise = task().finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }
}

export interface UpstreamGateOptions {
  /** Upstream calls in flight at once. */
  maxConcurrent?: number;
  /** Least time between the starts of two calls. */
  minGapMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  now?: () => number;
}

/**
 * Admission control for one upstream. `run` waits for a free slot and for the
 * gap since the last start. When a call fails, the gate rests: every caller
 * still waiting, and every new one until the rest ends, gets
 * `UpstreamBusyError` instead of a call. A success resets the doubling.
 */
export class UpstreamGate {
  private readonly maxConcurrent: number;
  private readonly minGapMs: number;
  private readonly policy: RestPolicy;
  private readonly now: () => number;
  private active = 0;
  private nextStartAt = 0;
  private failures = 0;
  private restingUntil = 0;
  private readonly waiting: { resolve: () => void; reject: (error: unknown) => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: UpstreamGateOptions = {}) {
    this.maxConcurrent = options.maxConcurrent ?? 1;
    this.minGapMs = options.minGapMs ?? 0;
    this.policy = {
      baseMs: options.baseBackoffMs ?? 30_000,
      maxMs: options.maxBackoffMs ?? 30 * 60_000,
    };
    this.now = options.now ?? Date.now;
  }

  /** Seconds until the gate takes calls again; 0 while it is open. */
  retryAfterS(): number {
    const ms = this.restingUntil - this.now();
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      const value = await task();
      this.failures = 0;
      return value;
    } catch (error) {
      // Calls that were already in flight when the rest began failed for the
      // same reason. They can lengthen the rest, but they do not count as
      // further failures.
      if (this.retryAfterS() === 0) this.failures++;
      this.restingUntil = Math.max(
        this.restingUntil,
        this.now() + restAfterFailure(this.failures, error, this.policy),
      );
      throw error;
    } finally {
      this.active--;
      this.drain();
    }
  }

  private acquire(): Promise<void> {
    const resting = this.retryAfterS();
    if (resting) return Promise.reject(new UpstreamBusyError(resting));
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.drain();
    });
  }

  private drain(): void {
    if (this.timer) return;
    while (this.waiting.length && this.active < this.maxConcurrent) {
      const resting = this.retryAfterS();
      if (resting) {
        for (const waiter of this.waiting.splice(0)) waiter.reject(new UpstreamBusyError(resting));
        return;
      }
      const wait = this.nextStartAt - this.now();
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.drain();
        }, wait);
        return;
      }
      this.active++;
      this.nextStartAt = this.now() + this.minGapMs;
      this.waiting.shift()!.resolve();
    }
    // A rest that began while callers queued behind a full gate reaches them
    // here, not after the rest has run out.
    const resting = this.retryAfterS();
    if (resting && this.waiting.length) {
      for (const waiter of this.waiting.splice(0)) waiter.reject(new UpstreamBusyError(resting));
    }
  }
}

/**
 * Records one upstream call's outcome on a status row. A caller turned away
 * because the gate is resting is not a new failure of the upstream, so it is
 * not recorded; a real failure says how long the rest is.
 */
export function upstreamReporter(
  status: StatusRegistry | undefined,
  probe: string,
  gate: UpstreamGate,
): (ok: boolean, error?: unknown) => void {
  return (ok, error) => {
    if (!status) return;
    if (ok) status.record(probe, true);
    else if (!(error instanceof UpstreamBusyError)) {
      const rest = gate.retryAfterS();
      status.record(
        probe,
        false,
        rest ? `${failureReason(error)}; backing off ${rest} s` : failureReason(error),
      );
    }
  };
}

/** One loaded value and how long it stays fresh. */
export interface Loaded<V> {
  value: V;
  ttlMs: number;
}

export interface UpstreamCacheOptions<V> {
  gate: UpstreamGate;
  /** Keys held; least recently read goes first. */
  maxEntries: number;
  /** Bytes held, for values whose size varies by orders of magnitude. */
  maxBytes?: number;
  sizeOf?: (value: V) => number;
  now?: () => number;
  /** Called once per upstream call, never for a cache hit. */
  report?: (ok: boolean, error?: unknown) => void;
}

/**
 * A value per stable key (a tile, a snapped bbox, a rounded point, or one
 * whole feed), fetched through a gate:
 *
 * - a fresh copy is returned without asking upstream;
 * - identical calls in flight share one upstream call, which is never aborted
 *   because a caller left: its answer is cached for whoever asks next;
 * - while the gate rests, a stale copy is the answer, and with none the caller
 *   gets `UpstreamBusyError`, which a route turns into 503 + `Retry-After`;
 * - a failed refetch falls back to the stale copy and caches nothing, so an
 *   error is never remembered as "no data". `load` throws for an answer that
 *   is not a usable one rather than returning an empty value.
 */
export class UpstreamCache<K, V> {
  private readonly entries: LruMap<K, { value: V; expiresAt: number }>;
  private readonly flights = new SingleFlight<K, V>();
  private readonly gate: UpstreamGate;
  private readonly now: () => number;
  private readonly report?: (ok: boolean, error?: unknown) => void;

  constructor(options: UpstreamCacheOptions<V>) {
    const { maxBytes, sizeOf } = options;
    this.entries = new LruMap<K, { value: V; expiresAt: number }>(
      options.maxEntries,
      maxBytes !== undefined && sizeOf
        ? { maxBytes, sizeOf: (entry: { value: V }) => sizeOf(entry.value) }
        : undefined,
    );
    this.gate = options.gate;
    this.now = options.now ?? Date.now;
    this.report = options.report;
  }

  /** The cached value, fresh or stale, without asking upstream. */
  peek(key: K): V | undefined {
    return this.entries.get(key)?.value;
  }

  async get(key: K, load: () => Promise<Loaded<V>>): Promise<V> {
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > this.now()) return cached.value;
    const resting = this.gate.retryAfterS();
    if (resting) {
      if (cached) return cached.value;
      throw new UpstreamBusyError(resting);
    }
    return this.flights.run(key, async () => {
      try {
        const loaded = await this.gate.run(load);
        this.entries.set(key, { value: loaded.value, expiresAt: this.now() + loaded.ttlMs });
        this.report?.(true);
        return loaded.value;
      } catch (error) {
        this.report?.(false, error);
        const stale = this.entries.get(key);
        if (stale) return stale.value;
        throw error;
      }
    });
  }
}

/**
 * One gate per upstream host, made on first use with the same options. For a
 * proxy in front of many providers (the overlay catalog spans a dozen
 * agencies): each host gets its own budget and its own rest, so one agency
 * throttling us never darkens another's layers.
 */
export class HostGates {
  private readonly gates = new Map<string, UpstreamGate>();

  constructor(private readonly options: UpstreamGateOptions = {}) {}

  for(url: string | URL): UpstreamGate {
    const host = new URL(url).host;
    let gate = this.gates.get(host);
    if (!gate) {
      gate = new UpstreamGate(this.options);
      this.gates.set(host, gate);
    }
    return gate;
  }
}

/** The part of `fetch` a proxy calls: what `gatedFetch` returns, and what `fetch` itself is. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** HTTP statuses that mean the provider, not the question, is in trouble. */
const OVERLOADED = new Set([429, 503]);

/**
 * `fetch` through a gate. A 429 or 503 — the provider saying it is overloaded
 * or throttling us — and a failed connection throw, so the gate rests; every
 * other status is returned for the caller to judge. A 500 or a 400 is usually
 * about the one request (a slow query, a layer the service has dropped), and
 * resting a whole provider on it would take its other answers down too.
 * `retryAfter` reads a provider's own "come back at" header when it has one.
 */
export function gatedFetch(
  fetchImpl: typeof fetch,
  gate: UpstreamGate | HostGates,
  retryAfter: (headers: Headers) => number | undefined = (headers) =>
    retryAfterSeconds(headers.get('retry-after')),
): FetchLike {
  return (input, init) =>
    (gate instanceof HostGates ? gate.for(input) : gate).run(async () => {
      const res = await fetchImpl(input, init);
      if (OVERLOADED.has(res.status)) {
        await res.body?.cancel().catch(() => {});
        throw new UpstreamHttpError(res.status, `HTTP ${res.status}`, retryAfter(res.headers));
      }
      return res;
    });
}

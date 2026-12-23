import {
  buildEnturHubsRequest,
  buildEnturPatternsRequest,
  nearbyPatterns,
  parseEnturHubsResponse,
  parseEnturPatternsResponse,
  withRouteHints,
  type TransitNearbyResult,
  type TransitPattern,
} from '@atlas/transit';

import { LruMap } from './upstream.js';

/** Stops and routes change with the timetable, which is republished nightly. */
const KEEP_MS = 6 * 60 * 60_000;
/** Something Entur had no answer for is asked about again, but not on every refresh. */
const MISSING_MS = 10 * 60_000;
/** Departures are worth more than their arrows: past this the board goes without. */
const WAIT_MS = 2_500;
const TIMEOUT_MS = 10_000;
/** Oslo S asks for 142 patterns, 1.6 MB, in 0.4 s; this keeps the largest boards near that. */
const PATTERNS_PER_REQUEST = 150;
const PLACES_PER_REQUEST = 1000;

type Ask = (body: object, signal: AbortSignal) => Promise<unknown>;

/** What is known about each id, "nothing" included, for as long as it is worth believing. */
class Known<V> {
  private readonly entries: LruMap<string, { value: V | undefined; until: number }>;

  constructor(
    maxEntries: number,
    private readonly now: () => number,
  ) {
    this.entries = new LruMap(maxEntries);
  }

  /** The last known value; an outdated one beats none while a new one is fetched. */
  get(id: string): V | undefined {
    return this.entries.get(id)?.value;
  }

  missing(ids: Iterable<string>): string[] {
    return [...new Set(ids)].filter((id) => (this.entries.get(id)?.until ?? 0) <= this.now());
  }

  /** An answer about `asked`: whatever it leaves out does not exist. */
  learn(asked: readonly string[], found: ReadonlyMap<string, V>): void {
    for (const id of asked) {
      const value = found.get(id);
      this.entries.set(id, {
        value,
        until: this.now() + (value === undefined ? MISSING_MS : KEEP_MS),
      });
    }
  }
}

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

/**
 * Direction and via for a departure board, looked up beside it and remembered.
 *
 * The first board at a place costs two more questions to Entur, a refresh none. The
 * lookup carries on after the board has stopped waiting for it, so the next refresh
 * has what this one missed.
 */
export class RouteHints {
  private readonly patterns: Known<TransitPattern>;
  private readonly hubs: Known<number>;

  constructor(
    private readonly ask: Ask,
    private readonly waitMs = WAIT_MS,
    now: () => number = Date.now,
  ) {
    this.patterns = new Known(4_000, now);
    this.hubs = new Known(20_000, now);
  }

  async add(
    result: TransitNearbyResult,
    onError: (error: unknown) => void,
  ): Promise<TransitNearbyResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.look(nearbyPatterns(result)).catch(onError),
      new Promise((resolve) => (timer = setTimeout(resolve, this.waitMs))),
    ]);
    clearTimeout(timer);
    return withRouteHints(
      result,
      (id) => this.patterns.get(id),
      (id) => this.hubs.get(id),
    );
  }

  private async look(wanted: ReadonlyMap<string, string>): Promise<void> {
    await Promise.all(
      chunks(this.patterns.missing(wanted.keys()), PATTERNS_PER_REQUEST).map(async (ids) => {
        const request = buildEnturPatternsRequest(ids.map((id) => wanted.get(id)!));
        const found = parseEnturPatternsResponse(await this.request(request));
        this.patterns.learn(ids, new Map(found.map((pattern) => [pattern.id, pattern])));
      }),
    );
    const places = [...wanted.keys()].flatMap(
      (id) => this.patterns.get(id)?.stops.map(({ placeId }) => placeId) ?? [],
    );
    await Promise.all(
      chunks(this.hubs.missing(places), PLACES_PER_REQUEST).map(async (ids) => {
        this.hubs.learn(
          ids,
          parseEnturHubsResponse(await this.request(buildEnturHubsRequest(ids))),
        );
      }),
    );
  }

  private request(body: object): Promise<unknown> {
    return this.ask(body, AbortSignal.timeout(TIMEOUT_MS));
  }
}

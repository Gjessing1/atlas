import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { SingleFlight, UpstreamBusyError, type UpstreamGate } from '../upstream.js';

/** How long a request may wait for a first or an overdue load before it is told to come back. */
const WAIT_MS = 8_000;

export interface SeaDatasetOptions<T> {
  /** File name of the disk copy; a restart then does not pull the country again. */
  name: string;
  dir: string;
  /** Bump when the stored shape changes: an old copy is then ignored. */
  version: number;
  ttlMs: number;
  /** Older than this, a request waits for the refresh before settling for the old copy. */
  overdueMs: number;
  gate: UpstreamGate;
  /** Throws for an answer that is not a plausible one; the old copy then stays. */
  load: () => Promise<T>;
  report?: (ok: boolean, error?: unknown) => void;
  now?: () => number;
}

export interface SeaData<T> {
  data: T;
  /** Epoch ms it was read from its publisher. */
  asOf: number;
}

/**
 * One publisher's whole dataset, held in memory with a copy on disk. An old
 * copy is served while a new one is fetched, always with the day it was read,
 * so nothing old passes for new.
 */
export class SeaDataset<T> {
  private held: SeaData<T> | null = null;
  private diskRead: Promise<void> | null = null;
  private readonly flights = new SingleFlight<'load', SeaData<T>>();
  private readonly now: () => number;

  constructor(private readonly options: SeaDatasetOptions<T>) {
    this.now = options.now ?? Date.now;
  }

  private get file(): string {
    return path.join(this.options.dir, `${this.options.name}.json`);
  }

  private readDisk(): Promise<void> {
    this.diskRead ??= readFile(this.file, 'utf8')
      .then((text) => {
        const copy = JSON.parse(text) as { version?: number; asOf?: number; data?: T };
        if (copy.version === this.options.version && copy.asOf && copy.data !== undefined) {
          this.held ??= { data: copy.data, asOf: copy.asOf };
        }
      })
      .catch(() => {
        // No copy yet, or a torn one: the network has the answer.
      });
    return this.diskRead;
  }

  private refresh(): Promise<SeaData<T>> {
    return this.flights.run('load', async () => {
      try {
        const data = await this.options.gate.run(this.options.load);
        this.held = { data, asOf: this.now() };
        this.options.report?.(true);
        await this.save(this.held).catch(() => {
          // A full disk costs a refetch after the next restart, nothing more.
        });
        return this.held;
      } catch (error) {
        this.options.report?.(false, error);
        throw error;
      }
    });
  }

  private async save(held: SeaData<T>): Promise<void> {
    await mkdir(this.options.dir, { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: this.options.version, ...held }));
    await rename(temporary, this.file);
  }

  /** What is held now, without asking anybody. */
  peek(): SeaData<T> | null {
    return this.held;
  }

  /** Refreshes when due; for the timer that keeps the slow registers current. */
  async keepFresh(): Promise<void> {
    await this.readDisk();
    if (!this.held || this.now() - this.held.asOf > this.options.ttlMs) await this.refresh();
  }

  async get(): Promise<SeaData<T>> {
    await this.readDisk();
    const held = this.held;
    const age = held ? this.now() - held.asOf : Infinity;
    if (held && age <= this.options.ttlMs) return held;
    const refresh = this.refresh();
    if (held && age <= this.options.overdueMs) {
      refresh.catch(() => {});
      return held;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new UpstreamBusyError(15, 'still loading')), WAIT_MS);
    });
    try {
      return await Promise.race([refresh, late]);
    } catch (error) {
      refresh.catch(() => {});
      if (held) return held;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

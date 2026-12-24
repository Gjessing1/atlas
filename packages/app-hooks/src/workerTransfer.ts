import { abortError, type StepControl, tr } from '@atlas/core';
import type { LibraryTransfer, TransferJob, TransferResult } from './libraryTransfer.js';

export interface TransferRequest {
  id: number;
  job: TransferJob;
}
export type TransferReply =
  | { id: number; type: 'progress'; fraction: number }
  | { id: number; type: 'done'; result: TransferResult<TransferJob> }
  | { id: number; type: 'failed'; error: string };

/**
 * The part of a DOM `Worker` used here. Spelled out because this package compiles without the
 * DOM types, so that nothing browser-only reaches Android.
 */
export interface TransferWorker {
  // Handlers are loosely typed: a DOM event type is not assignable to a narrower shape.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  onmessage: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  terminate(): void;
}

/** An idle worker still holds the last file's memory, so it is let go. */
const IDLE_MS = 10_000;

interface Pending {
  resolve: (result: never) => void;
  reject: (error: Error) => void;
  onProgress?: (fraction: number) => void;
}

/** One worker, started when there is work and stopped once idle. Jobs run in order. */
class Lane {
  private worker: TransferWorker | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(private readonly spawn: () => TransferWorker) {}

  run<J extends TransferJob>(job: J, { signal, onProgress }: StepControl) {
    return new Promise<TransferResult<J>>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      clearTimeout(this.idle);
      const worker = (this.worker ??= this.start());
      const id = this.nextId++;
      // A busy worker cannot hear a message, so cancelling means stopping it. Only the lane
      // for cancellable work is ever stopped this way, and it runs one import at a time.
      const abort = () => this.stop(abortError());
      signal?.addEventListener('abort', abort, { once: true });
      const settled = () => signal?.removeEventListener('abort', abort);
      this.pending.set(id, {
        resolve: (result) => (settled(), resolve(result)),
        reject: (error) => (settled(), reject(error)),
        onProgress,
      });
      // The file's bytes are handed over, not copied: nothing here needs them again.
      const transfer =
        job.kind === 'read-file' && typeof job.content !== 'string'
          ? [job.content.buffer as ArrayBuffer]
          : [];
      worker.postMessage({ id, job } satisfies TransferRequest, transfer);
    });
  }

  private start(): TransferWorker {
    const worker = this.spawn();
    worker.onmessage = ({ data: reply }: { data: TransferReply }) => {
      const pending = this.pending.get(reply.id);
      if (!pending) return;
      if (reply.type === 'progress') {
        pending.onProgress?.(reply.fraction);
        return;
      }
      this.pending.delete(reply.id);
      if (this.pending.size === 0) this.idle = setTimeout(() => this.stop(), IDLE_MS);
      if (reply.type === 'done') pending.resolve(reply.result as never);
      else pending.reject(new Error(reply.error));
    };
    // Out of memory, or the script did not load: every job it held has failed.
    worker.onerror = (event: { message?: string; preventDefault?: () => void }) => {
      event.preventDefault?.();
      this.stop(new Error(event.message || tr('the file could not be processed')));
    };
    return worker;
  }

  private stop(error?: Error): void {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    const dropped = [...this.pending.values()];
    this.pending.clear();
    for (const { reject } of dropped) reject(error ?? abortError());
  }
}

/**
 * Runs the jobs in Web Workers. Cancellable work has a worker of its own, because cancelling
 * stops it; geometry the map is waiting for is never lost to a cancelled import, nor queued
 * behind a long one.
 */
export function createWorkerTransfer(spawn: () => TransferWorker): LibraryTransfer {
  const cancellable = new Lane(spawn);
  const background = new Lane(spawn);
  return {
    run: (job, control = {}) => (control.signal ? cancellable : background).run(job, control),
  };
}

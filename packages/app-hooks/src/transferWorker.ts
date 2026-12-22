/**
 * Web Worker entry for library transfers. Its own package entry point, so the worker's bundle
 * does not carry React:
 *   import { serveTransfers } from '@atlas/app-hooks/transfer-worker';
 *   serveTransfers();
 */
import { drainSteps } from '@atlas/core';
import { transferSteps, type TransferJob } from './libraryTransfer.js';
import type { TransferReply, TransferRequest } from './workerTransfer.js';

/** Progress is for a bar a person watches; more often than this only costs messages. */
const PROGRESS_MS = 100;

interface WorkerScope {
  onmessage: ((event: { data: TransferRequest }) => void) | null;
  postMessage(message: TransferReply, transfer?: ArrayBuffer[]): void;
}

export function serveTransfers(scope = globalThis as unknown as WorkerScope): void {
  scope.onmessage = ({ data: { id, job } }) => {
    let reported = Date.now();
    try {
      const result = drainSteps(transferSteps<TransferJob>(job), (fraction) => {
        if (Date.now() - reported < PROGRESS_MS) return;
        reported = Date.now();
        scope.postMessage({ id, type: 'progress', fraction });
      });
      // An archive's bytes are handed over rather than copied.
      const transfer = result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : [];
      scope.postMessage({ id, type: 'done', result }, transfer);
    } catch (err) {
      scope.postMessage({
        id,
        type: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

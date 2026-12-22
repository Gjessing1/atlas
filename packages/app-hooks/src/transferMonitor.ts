import { useSyncExternalStore } from 'react';

/** The import or export under way, as a progress row shows it. */
export interface TransferStatus {
  kind: 'import' | 'export';
  /** What it is doing: the file being read, or the step. */
  label: string;
  /** 0–1. */
  fraction: number;
  /** False once it is being written: the save is one transaction and finishes or fails whole. */
  cancellable: boolean;
}

/**
 * Where a running transfer reports itself. Kept outside React state: progress moves several
 * times a second, and the hook that owns the transfer sits at the root of both apps, so state
 * there would redraw the whole app for every step of a bar.
 */
export class TransferMonitor {
  private status: TransferStatus | null = null;
  private controller: AbortController | null = null;
  private readonly listeners = new Set<() => void>();

  readonly get = (): TransferStatus | null => this.status;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  /** Stop the running transfer, if it still can be stopped. */
  readonly cancel = (): void => {
    if (this.status?.cancellable) this.controller?.abort();
  };

  /** Start one; null while another is running. */
  begin(kind: TransferStatus['kind'], label: string): AbortSignal | null {
    if (this.controller) return null;
    this.controller = new AbortController();
    this.set({ kind, label, fraction: 0, cancellable: true });
    return this.controller.signal;
  }

  update(patch: Partial<TransferStatus>): void {
    if (!this.status) return;
    const next = { ...this.status, ...patch };
    const percent = (status: TransferStatus) => Math.floor(status.fraction * 100);
    // A listener hears about whole percents only.
    if (
      percent(next) === percent(this.status) &&
      next.label === this.status.label &&
      next.cancellable === this.status.cancellable
    )
      return;
    this.set(next);
  }

  end(): void {
    this.controller = null;
    this.set(null);
  }

  private set(status: TransferStatus | null): void {
    this.status = status;
    for (const listener of this.listeners) listener();
  }
}

/** Whether one is running, for the buttons that would start another. */
export const useTransferActive = (monitor: TransferMonitor): boolean =>
  useSyncExternalStore(
    monitor.subscribe,
    () => monitor.get() !== null,
    () => false,
  );

export const useTransferStatus = (monitor: TransferMonitor): TransferStatus | null =>
  useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get);

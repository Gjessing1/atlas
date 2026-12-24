/**
 * Long work written as a generator, so one implementation runs three ways: straight through (a
 * test, a small file, a Web Worker), or in slices on a thread that also has to draw and answer
 * taps (Android has no JS worker). Each `yield` is a point where the work may pause; the value
 * is how far along it is, 0–1.
 */

import { tr } from './i18n/index.js';
export type Steps<T> = Generator<number, T, void>;

/** Run to completion without pausing. */
export function drainSteps<T>(steps: Steps<T>, onProgress?: (fraction: number) => void): T {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    onProgress?.(next.value);
  }
}

/** Nest a stage inside a longer job: its 0–1 becomes `from`–`to` of the whole. */
export function* stageSteps<T>(steps: Steps<T>, from: number, to: number): Steps<T> {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    yield from + (to - from) * next.value;
  }
}

export interface StepControl {
  /** Stops the work at its next pause; the promise then rejects with an `AbortError`. */
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** The rejection of cancelled work. A plain Error: Hermes has no DOMException. */
export function abortError(): Error {
  const error = new Error(tr('Cancelled||task'));
  error.name = 'AbortError';
  return error;
}

export const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

/**
 * How long a slice may hold the thread. Under the 50 ms at which a tap starts to feel late, yet
 * long enough that the wait between slices (about a frame on React Native) stays the smaller part.
 */
const SLICE_MS = 20;

/** Run in slices, giving the thread back between them. */
export async function runSteps<T>(steps: Steps<T>, control: StepControl = {}): Promise<T> {
  const { signal, onProgress } = control;
  for (;;) {
    if (signal?.aborted) throw abortError();
    const until = Date.now() + SLICE_MS;
    let fraction = 0;
    do {
      const next = steps.next();
      if (next.done) return next.value;
      fraction = next.value;
    } while (Date.now() < until);
    onProgress?.(fraction);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

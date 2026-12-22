import { describe, expect, it } from 'vitest';
import { drainSteps, runSteps, stageSteps, type Steps } from './steps.js';

function* count(to: number, spinMs = 0): Steps<string> {
  for (let i = 1; i <= to; i++) {
    const until = performance.now() + spinMs;
    while (performance.now() < until);
    yield i / to;
  }
  return 'done';
}

describe('steps', () => {
  it('drains to the result, reporting progress', () => {
    const seen: number[] = [];
    expect(drainSteps(stageSteps(count(2), 0.5, 1), (f) => seen.push(f))).toBe('done');
    expect(seen).toEqual([0.75, 1]);
  });

  it('gives the thread back while it runs', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    expect(await runSteps(count(30, 5))).toBe('done');
    clearInterval(timer);
    // 150 ms of work in 20 ms slices: a timer gets a turn after each.
    expect(ticks).toBeGreaterThanOrEqual(4);
  });

  it('stops at the next pause once aborted, and never starts when already aborted', async () => {
    const controller = new AbortController();
    const steps = count(1000, 5);
    const running = runSteps(steps, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    let started = false;
    const untouched = (function* (): Steps<void> {
      started = true;
      yield 1;
    })();
    await expect(runSteps(untouched, { signal: controller.signal })).rejects.toThrow('Cancelled');
    expect(started).toBe(false);
  });
});

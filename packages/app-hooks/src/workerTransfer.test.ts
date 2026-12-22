import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serveTransfers } from './transferWorker.js';
import { createWorkerTransfer, type TransferWorker } from './workerTransfer.js';

const GPX = `<gpx><trk><name>Ride</name><trkseg><trkpt lat="59.9" lon="10.7"/><trkpt lat="59.91" lon="10.71"/></trkseg></trk></gpx>`;

/** The real worker script behind a fake `Worker`: messages are cloned and arrive later. */
class FakeWorker implements TransferWorker {
  static all: FakeWorker[] = [];
  onmessage: TransferWorker['onmessage'] = null;
  onerror: TransferWorker['onerror'] = null;
  terminated = false;
  private readonly scope: Parameters<typeof serveTransfers>[0] = {
    onmessage: null,
    postMessage: (message, transfer = []) => {
      const data = structuredClone(message, { transfer });
      queueMicrotask(() => !this.terminated && this.onmessage?.({ data }));
    },
  };
  constructor() {
    FakeWorker.all.push(this);
    serveTransfers(this.scope);
  }
  postMessage(message: unknown, transfer: ArrayBuffer[]) {
    const data = structuredClone(message, { transfer }) as never;
    setTimeout(() => !this.terminated && this.scope!.onmessage?.({ data }), 5);
  }
  terminate() {
    this.terminated = true;
  }
}

beforeEach(() => {
  FakeWorker.all = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = async <T>(work: Promise<T>): Promise<T> => {
  void work.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(20);
  return work;
};

it('returns results and errors from the worker, and hands the file over', async () => {
  const transfer = createWorkerTransfer(() => new FakeWorker());
  const content = new TextEncoder().encode(GPX);
  const contents = await settle(
    transfer.run({ kind: 'read-file', name: 'ride.gpx', content, expandedBytes: 1e6 }),
  );
  expect(contents).toMatchObject({ kind: 'records', track: { name: 'Ride', gpx: GPX } });
  expect(content.length).toBe(0);
  await expect(settle(transfer.run({ kind: 'track-data', gpx: '<foo/>' }))).rejects.toThrow(/gpx/i);
  expect(FakeWorker.all).toHaveLength(1);
});

it('stops only its own worker when an import is cancelled', async () => {
  const transfer = createWorkerTransfer(() => new FakeWorker());
  const controller = new AbortController();
  const geometry = transfer.run({ kind: 'track-data', gpx: GPX });
  const cancelled = transfer.run({ kind: 'track-kml', gpx: GPX }, { signal: controller.signal });
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  expect((await settle(geometry)).segments[0]).toHaveLength(2);
  expect(FakeWorker.all.map((worker) => worker.terminated)).toEqual([false, true]);

  // The next one starts a fresh worker.
  const signal = new AbortController().signal;
  expect(await settle(transfer.run({ kind: 'track-kml', gpx: GPX }, { signal }))).toContain('<kml');
});

it('fails every waiting job when the worker dies, and recovers', async () => {
  const transfer = createWorkerTransfer(() => new FakeWorker());
  const jobs = [1, 2].map(() => transfer.run({ kind: 'track-data', gpx: GPX }));
  FakeWorker.all[0]!.onerror!({ message: 'out of memory' });
  for (const job of jobs) await expect(job).rejects.toThrow('out of memory');
  expect((await settle(transfer.run({ kind: 'track-data', gpx: GPX }))).name).toBe('Ride');
});

it('lets an idle worker go', async () => {
  const transfer = createWorkerTransfer(() => new FakeWorker());
  await settle(transfer.run({ kind: 'track-data', gpx: GPX }));
  expect(FakeWorker.all[0]!.terminated).toBe(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(FakeWorker.all[0]!.terminated).toBe(true);
});

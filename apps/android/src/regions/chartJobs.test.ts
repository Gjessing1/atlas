import type { RegionPackJob, RegionPackManifest } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import { finishedCharts } from './chartJobs';

const manifest = (id: string, version: number) => ({ id, version }) as RegionPackManifest;
const job = (id: string, extra: Partial<RegionPackJob> = {}): RegionPackJob =>
  ({
    id,
    layer: 'nautical-chart',
    status: 'done',
    manifest: manifest(id, 2),
    ...extra,
  }) as RegionPackJob;
const ids = (jobs: RegionPackJob[]) => jobs.map((entry) => entry.id);

describe('finishedCharts', () => {
  it('starts a finished copy once, and never a region build', () => {
    const region = { ...job('region') };
    delete region.layer;
    const jobs = [job('a'), job('b'), job('c', { status: 'extracting' }), region];
    expect(ids(finishedCharts(jobs, [], ['b']).ready)).toEqual(['a']);
  });

  it('forgets a copy once it is on the phone, whatever it was called on the server', () => {
    const refresh = job('new', { replaces: 'old', manifest: manifest('old', 3) });
    expect(ids(finishedCharts([refresh], [manifest('old', 2)], []).ready)).toEqual(['new']);
    const after = finishedCharts([refresh], [manifest('old', 3)], []);
    expect(ids(after.installed)).toEqual(['new']);
    expect(after.ready).toEqual([]);
  });
});

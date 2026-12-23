import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRegionPackJobs, type RegionJobSettings } from './useRegionPackJobs.js';

describe('useRegionPackJobs', () => {
  it('queues a region, persists its id and polls it to completion', async () => {
    const settings: RegionJobSettings = {
      status: 'ready',
      getSetting: vi.fn(() => Promise.resolve(null)),
      setSetting: vi.fn(),
    };
    let status = 'queued';
    const fetchImpl = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve(
          Response.json({
            id: 'custom-1',
            name: 'Cabin',
            bbox: { sw: { lat: 60, lng: 10 }, ne: { lat: 60.2, lng: 10.2 } },
            status: 'queued',
            progress: 0,
            detail: 'Waiting',
            createdAt: 1,
            updatedAt: 1,
          }),
        );
      }
      status = 'done';
      return Promise.resolve(
        Response.json({
          id: 'custom-1',
          name: 'Cabin',
          bbox: { sw: { lat: 60, lng: 10 }, ne: { lat: 60.2, lng: 10.2 } },
          status,
          progress: 1,
          detail: 'Ready',
          createdAt: 1,
          updatedAt: 2,
        }),
      );
    }) as typeof fetch;
    const { result } = renderHook(() => useRegionPackJobs(settings, 'https://atlas', fetchImpl));
    await act(() =>
      result.current.create('Cabin', {
        sw: { lat: 60, lng: 10 },
        ne: { lat: 60.2, lng: 10.2 },
      }),
    );
    expect(settings.setSetting).toHaveBeenCalledWith('local.regions.job-ids', '["custom-1"]');
    await waitFor(() => expect(result.current.jobs[0]?.status).toBe('done'));
  });

  it('follows a chart copy beside a region, and lets go of it alone', async () => {
    const settings: RegionJobSettings = {
      status: 'ready',
      getSetting: vi.fn(() => Promise.resolve('["custom-1"]')),
      setSetting: vi.fn(),
    };
    const posted: { url: string; body: unknown }[] = [];
    const job = (id: string) => ({
      id,
      name: id,
      bbox: { sw: { lat: 59, lng: 10 }, ne: { lat: 59.1, lng: 10.1 } },
      status: 'done',
      progress: 1,
      detail: 'Ready',
      createdAt: 1,
      updatedAt: 1,
    });
    const fetchImpl = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posted.push({ url, body: JSON.parse(String(init.body)) });
        return Promise.resolve(Response.json(job('custom-2')));
      }
      return Promise.resolve(Response.json(job(url.split('/').pop()!)));
    }) as typeof fetch;
    const { result } = renderHook(() => useRegionPackJobs(settings, 'https://atlas', fetchImpl));
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    const request = {
      name: 'Hvaler',
      layer: 'nautical-chart',
      bbox: { sw: { lat: 59, lng: 10 }, ne: { lat: 59.1, lng: 10.1 } },
      replaces: 'custom-0',
    };
    await act(() => result.current.createChart(request));
    expect(posted).toEqual([{ url: 'https://atlas/api/chart-jobs', body: request }]);
    await waitFor(() => expect(result.current.jobs).toHaveLength(2));
    act(() => result.current.forget(['custom-2']));
    expect(settings.setSetting).toHaveBeenLastCalledWith('local.regions.job-ids', '["custom-1"]');
    await waitFor(() => expect(result.current.jobs.map((each) => each.id)).toEqual(['custom-1']));
  });
});

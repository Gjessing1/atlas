import type { PotentialView, RegionPackJobsController } from '@atlas/app-hooks';
import { usePersistedSetting } from '@atlas/app-hooks';
import {
  CHART_PACK_MAX_TILES,
  chartAgeDays,
  chartFetchedLabel,
  chartIsOld,
  chartTileCount,
  jsonSetting,
  NAUTICAL_CHART_ID,
  type BBox,
  type LatLng,
  type LayerMeta,
  type RegionPackManifest,
  tr,
} from '@atlas/core';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';

import type { PrimarySurfaceController } from '../ui/primarySurface';
import type { UserData } from '../useUserData';
import { finishedCharts } from './chartJobs';
import { packWithImagery } from './localSurfaces';
import type { LocalPack } from './packs';
import { viewBbox } from './potentialPack';
import type { PackDownloadsController } from './usePackDownloads';

/**
 * Copies already handed to the downloader. Kept across restarts, so a download
 * the user stopped does not start again by itself the next time Atlas opens.
 */
const HANDED_OVER = jsonSetting<string[]>({
  key: 'local.regions.chart-downloads',
  scope: 'local',
  defaultValue: [],
  parse: (value) =>
    Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : undefined,
});

export interface KeptChart {
  manifest: RegionPackManifest;
  /** "Fetched 9 Dec 2026", with a warning once it is older than the chart's own rhythm. */
  label: string;
  ageDays: number;
  old: boolean;
}

/**
 * Keeping an area of the nautical chart on the phone.
 *
 * The server copies the framed area from Kartverket at an easy pace, which takes
 * minutes; the finished copy then downloads by itself, now or the next time
 * Atlas is open. A refresh is the same copy again under the same id, so the old
 * one stays in use until the new one is in place.
 */
export function useChartOffline({
  data,
  jobs,
  packs,
  packsRead,
  chart,
  viewport,
  center,
  downloads,
  primary,
}: {
  data: UserData;
  jobs: RegionPackJobsController;
  packs: LocalPack[];
  /** The installed packs have been read; before that a missing one proves nothing. */
  packsRead: boolean;
  /** The chart's catalog row; absent when the server does not offer it. */
  chart: LayerMeta | undefined;
  viewport: PotentialView | null;
  center: LatLng | null;
  downloads: PackDownloadsController;
  primary: PrimarySurfaceController;
}) {
  const [area, setArea] = useState<BBox | null>(null);
  const [sending, setSending] = useState(false);
  const handed = usePersistedSetting(data, HANDED_OVER);
  const { jobs: allJobs, forget, createChart } = jobs;

  useEffect(() => {
    if (!packsRead || !handed.loaded) return;
    const { installed, ready } = finishedCharts(
      allJobs,
      packs.map((pack) => pack.manifest),
      handed.value,
    );
    for (const job of ready) downloads.start(job.manifest!);
    if (ready.length > 0) {
      void handed.setValue((ids) => [...ids, ...ready.map((job) => job.id)].slice(-50));
    }
    if (installed.length > 0) forget(installed.map((job) => job.id));
  }, [allJobs, packs, packsRead, handed, downloads, forget]);

  const chartJobs = allJobs.filter((job) => job.layer !== undefined);
  const copying = chartJobs.find((job) => job.status !== 'done' && job.status !== 'failed');
  const failure = chartJobs.find((job) => job.status === 'failed')?.error;
  const fetching = downloads.jobs.find(
    (job) =>
      (job.phase === 'waiting' || job.phase === 'downloading' || job.phase === 'installing') &&
      chartJobs.some((chartJob) => chartJob.manifest?.id === job.id),
  );
  const progress = copying
    ? copying.status === 'queued'
      ? tr('Waiting for the server…')
      : tr('Copying the chart {progress}%', { progress: Math.round(copying.progress * 100) })
    : fetching
      ? tr('Downloading {fraction}%', { fraction: Math.round(fetching.fraction * 100) })
      : null;

  const send = useCallback(
    async (request: { name: string; bbox: BBox; replaces?: string }): Promise<boolean> => {
      // An earlier attempt's error has been read by now.
      forget(chartJobs.filter((job) => job.status === 'failed').map((job) => job.id));
      setSending(true);
      const problem = await createChart({ ...request, layer: NAUTICAL_CHART_ID });
      setSending(false);
      if (problem) Alert.alert(tr('Offline chart'), problem);
      return problem === null;
    },
    [chartJobs, createChart, forget],
  );

  const describe = (manifest: RegionPackManifest): KeptChart => {
    const now = Date.now();
    return {
      manifest,
      label: chartFetchedLabel(manifest.builtAt, now),
      ageDays: chartAgeDays(manifest.builtAt, now),
      old: chartIsOld(manifest.builtAt, now),
    };
  };
  const here = packWithImagery(packs, NAUTICAL_CHART_ID, center)?.manifest;

  const keep = () => {
    if (!viewport) return;
    const bbox = viewBbox(viewport.bbox);
    if (
      chart?.offlineArea &&
      chartTileCount(bbox, chart.offlineArea.maxzoom) > CHART_PACK_MAX_TILES
    ) {
      Alert.alert(
        tr('Offline chart'),
        tr('The map shows too large an area to keep. Zoom in to about 40 km across and try again.'),
      );
      return;
    }
    // The prompt sits over the area being kept, so the sheet covering it goes.
    primary.close('layers');
    setArea(bbox);
  };

  return {
    /** False until the server offers copies of this chart. */
    offered: chart?.offlineArea !== undefined,
    busy: sending || progress !== null,
    progress,
    failure: failure ?? null,
    /** The kept copy where the map is looking. */
    here: here ? describe(here) : null,
    describe,
    keep: viewport ? keep : null,
    refresh: (manifest: RegionPackManifest) =>
      void send({ name: manifest.name, bbox: manifest.bbox, replaces: manifest.id }),
    naming: area !== null,
    cancel: () => setArea(null),
    confirm: (name: string) => {
      if (!area) return;
      setArea(null);
      void send({ name: name.trim() || tr('Nautical chart'), bbox: area }).then((sent) => {
        if (sent) primary.openIfIdle({ kind: 'settings', section: 'offline' });
      });
    },
  };
}

export type ChartOffline = ReturnType<typeof useChartOffline>;

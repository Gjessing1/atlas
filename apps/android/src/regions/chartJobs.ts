import type { RegionPackJob, RegionPackManifest } from '@atlas/core';

/**
 * What to do with the chart copies the server has finished: those already on the
 * phone can be forgotten, those not yet handed to the downloader start now.
 */
export function finishedCharts(
  jobs: readonly RegionPackJob[],
  installed: readonly RegionPackManifest[],
  handedOver: readonly string[],
): { installed: RegionPackJob[]; ready: RegionPackJob[] } {
  const done = jobs.filter((job) => job.layer && job.status === 'done' && job.manifest);
  const onPhone = (job: RegionPackJob) =>
    installed.some(
      (manifest) => manifest.id === job.manifest!.id && manifest.version >= job.manifest!.version,
    );
  return {
    installed: done.filter(onPhone),
    ready: done.filter((job) => !onPhone(job) && !handedOver.includes(job.id)),
  };
}

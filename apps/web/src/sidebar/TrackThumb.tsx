import { garminSportIcon } from '@atlas/core';
import { trackThumbnailPath, type TrackDigest } from '@atlas/gpx';

const SIZE = 36;

/**
 * A track row's leading tile: the shape of the line, north up, with its sport as a badge —
 * runs that share a sport and a distance are told apart by shape at a glance. Until the
 * track's digest has been computed (or when it has no geometry) the tile is the sport alone.
 * A track with no sport gets no badge: the generic squiggle said nothing the line does not.
 */
export function TrackThumb({
  digest,
  sport,
}: {
  digest: TrackDigest | undefined;
  sport: string | null;
}) {
  if (!digest)
    return (
      <span className="track-thumb track-thumb-empty" aria-hidden="true">
        {garminSportIcon(sport)}
      </span>
    );
  const path = trackThumbnailPath(digest, SIZE, 5);
  // The start dot sits where the path's first command does.
  const start = /^M([\d.]+) ([\d.]+)/.exec(path);
  return (
    <span className="track-thumb" aria-hidden="true">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <path d={path} />
        {start && <circle cx={start[1]} cy={start[2]} r={2.2} />}
      </svg>
      {sport && <span className="track-thumb-badge">{garminSportIcon(sport)}</span>}
    </span>
  );
}

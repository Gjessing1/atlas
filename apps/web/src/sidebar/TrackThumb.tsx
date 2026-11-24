import { trackThumbnailPath, type TrackDigest } from '@atlas/gpx';

const SIZE = 36;

/**
 * A track row's leading tile: the outline of the whole track, north up and nothing drawn over
 * it, so runs that share a sport and a distance are told apart by shape at a glance. The row's
 * text already names the sport. Until the track's digest has been computed (or when it has no
 * geometry) the tile stays empty rather than standing in with something that is not the track.
 */
export function TrackThumb({ digest }: { digest: TrackDigest | undefined }) {
  return (
    <span className="track-thumb" aria-hidden="true">
      {digest && (
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          <path d={trackThumbnailPath(digest, SIZE, 4)} />
        </svg>
      )}
    </span>
  );
}

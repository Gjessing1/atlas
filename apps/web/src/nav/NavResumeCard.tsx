import type { NavResumeController } from '@atlas/app-hooks';
import { fmtDistanceM } from '@atlas/core';

/** Offers back a trip that died with the tab; nothing when there is none. */
export function NavResumeCard({ resume }: { resume: NavResumeController }) {
  const trip = resume.resumable;
  if (!trip) return null;
  return (
    <div className="nav-resume" data-testid="nav-resume-card">
      <div className="nav-resume-text">
        <div className="nav-resume-title">Resume navigation?</div>
        <div className="nav-resume-detail">
          {trip.remainingM !== null
            ? `${fmtDistanceM(trip.remainingM)} to go`
            : 'Your last trip was interrupted'}
          {trip.vias.length > 0
            ? ` · ${trip.vias.length} stop${trip.vias.length === 1 ? '' : 's'} left`
            : ''}
        </div>
      </div>
      <button type="button" className="nav-resume-go" onClick={resume.resume}>
        Resume
      </button>
      <button
        type="button"
        className="nav-resume-dismiss"
        aria-label="Dismiss"
        onClick={resume.dismiss}
      >
        ✕
      </button>
    </div>
  );
}

import type { NavResumeController } from '@atlas/app-hooks';
import { trn, fmtDistanceM, tr } from '@atlas/core';

/** Offers back a trip that died with the tab; nothing when there is none. */
export function NavResumeCard({ resume }: { resume: NavResumeController }) {
  const trip = resume.resumable;
  if (!trip) return null;
  return (
    <div className="nav-resume" data-testid="nav-resume-card">
      <div className="nav-resume-text">
        <div className="nav-resume-title">{tr('Resume navigation?')}</div>
        <div className="nav-resume-detail">
          {trip.remainingM !== null
            ? tr('{distanceM} to go', { distanceM: fmtDistanceM(trip.remainingM) })
            : tr('Your last trip was interrupted')}
          {trip.vias.length > 0
            ? ` · ${trn(trip.vias.length, '{n} stop left', '{n} stops left')}`
            : ''}
        </div>
      </div>
      <button type="button" className="nav-resume-go" onClick={resume.resume}>
        {tr('Resume')}
      </button>
      <button
        type="button"
        className="nav-resume-dismiss"
        aria-label={tr('Dismiss')}
        onClick={resume.dismiss}
      >
        ✕
      </button>
    </div>
  );
}

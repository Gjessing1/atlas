import type { NavController } from '@atlas/app-hooks';
import {
  fmtClock,
  fmtDistanceM,
  fmtDuration,
  fmtKm,
  routeDeltaLabel,
  type NavWidgetId,
  tr,
} from '@atlas/core';
import {
  backToTrack,
  laneGlyphs,
  laneLabel,
  maneuverActionText,
  remainingAscentM,
  remainingElevationProfile,
  type ElevationPoint,
  tunnelChipLabel,
} from '@atlas/navigation';
import { formatExitSign, ROUTING_PROFILES, type RouteLane } from '@atlas/routing';
import { formatRoadWeatherWarning } from '@atlas/traffic';
import { TurnIcon } from './TurnIcon.js';

/** Ground speed in km/h, or null when stationary/unknown. */
function speedKph(speedMps: number | null): number | null {
  if (speedMps == null || speedMps < 0.5) return null;
  return Math.round(speedMps * 3.6);
}

function widgetValue(widget: NavWidgetId, nav: NavController): { value: string; unit: string } {
  switch (widget) {
    case 'speed':
      return { value: String(speedKph(nav.speedMps) ?? 0), unit: 'km/h' };
    case 'altitude':
      return {
        value: nav.altitudeM === null ? '—' : String(Math.round(nav.altitudeM)),
        unit: tr('altitude m'),
      };
    case 'ascent': {
      // Climb still ahead — the number that matters on a hike. An honest dash
      // where the route carries no elevation (offline packs have no DEM).
      const ascent = nav.activePath
        ? remainingAscentM(nav.activePath.points, nav.state?.traveledM ?? 0)
        : null;
      return { value: ascent === null ? '—' : String(ascent), unit: tr('climb m') };
    }
    case 'next-turn':
      return {
        value: nav.state?.upcoming ? fmtDistanceM(nav.state.upcoming.distanceToM) : '—',
        unit: tr('next turn'),
      };
    case 'remaining':
      return {
        value: nav.state ? fmtDistanceM(nav.state.distanceRemainingM) : '—',
        unit: 'remaining',
      };
  }
}

function LaneRow({ lanes }: { lanes: RouteLane[] }) {
  return (
    <div className="nav-lanes" aria-label={tr('Lane guidance')}>
      {lanes.map((lane, index) => (
        <span
          className={`nav-lane nav-lane-${lane.state}`}
          aria-label={tr('Lane {index}: {laneLabel}', {
            index: index + 1,
            laneLabel: laneLabel(lane),
          })}
          key={index}
        >
          <svg viewBox="0 0 24 32" aria-hidden="true">
            {laneGlyphs(lane).map((glyph) => (
              <path
                d={glyph.path}
                className={glyph.recommended ? 'nav-lane-recommended' : undefined}
                key={glyph.direction}
              />
            ))}
          </svg>
        </span>
      ))}
    </div>
  );
}

/** The planner's elevation story, narrowed to only the ground still ahead. */
function RemainingElevationChart({
  points,
  traveledM,
}: {
  points: ElevationPoint[];
  traveledM: number;
}) {
  const profile = remainingElevationProfile(points, traveledM, 72);
  if (profile.length < 2) return null;
  const width = 440;
  const height = 48;
  const min = Math.min(...profile.map((point) => point.elevationM));
  const max = Math.max(...profile.map((point) => point.elevationM));
  const padding = Math.max(5, (max - min) * 0.08);
  const floor = min - padding;
  const ceiling = max + padding;
  const distanceM = profile.at(-1)!.distanceM;
  const x = (value: number) => (distanceM > 0 ? (value / distanceM) * width : 0);
  const y = (value: number) => height - ((value - floor) / (ceiling - floor)) * height;
  const line = profile
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${x(point.distanceM).toFixed(1)},${y(point.elevationM).toFixed(1)}`,
    )
    .join('');

  return (
    <div
      className="nav-elevation-ahead"
      aria-label={tr('Elevation ahead for {distanceM}, from {elevationM} to {elevationM2} metres', {
        distanceM: fmtDistanceM(distanceM),
        elevationM: Math.round(profile[0]!.elevationM),
        elevationM2: Math.round(profile.at(-1)!.elevationM),
      })}
    >
      <span>{tr('Elevation ahead')}</span>
      <span>{fmtDistanceM(distanceM)}</span>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-hidden="true">
        <path d={`${line}L${width},${height}L0,${height}Z`} className="nav-elevation-area" />
        <path d={line} className="nav-elevation-line" />
      </svg>
    </div>
  );
}

function NavActionIcon({ kind }: { kind: 'recenter' | 'overview' | 'follow' | 'sound' | 'mute' }) {
  if (kind === 'recenter') {
    return (
      <svg className="nav-action-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="5" />
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      </svg>
    );
  }
  if (kind === 'overview') {
    return (
      <svg className="nav-action-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m3.5 6 5-2.5 7 3 5-2.5v14l-5 2.5-7-3-5 2.5zM8.5 3.5v14M15.5 6.5v14" />
      </svg>
    );
  }
  if (kind === 'follow') {
    return (
      <svg className="nav-action-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m12 3 7.5 17-7.5-3.4L4.5 20z" />
      </svg>
    );
  }
  return (
    <svg className="nav-action-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10v4h4l5 4V6L8 10z" />
      {kind === 'mute' ? (
        <path d="m17 9 5 5M22 9l-5 5" />
      ) : (
        <path d="M16.5 9.2a4 4 0 0 1 0 5.6M19 6.8a7.3 7.3 0 0 1 0 10.4" />
      )}
    </svg>
  );
}

/**
 * Turn-by-turn banner for web navigation (Android NavBanner's twin): next
 * maneuver (+ "then" hint), progress, ETA, plus mute / orientation / overview /
 * recenter / End controls, a current-road chip at the bottom of the screen,
 * and a small trip summary on arrival.
 */
export function NavBanner({
  nav,
  followPaused,
  onResumeFollow,
  followMode,
  onToggleFollowMode,
  overview,
  onToggleOverview,
  widgets,
  onToggleAddStop,
  addStopOpen,
}: {
  nav: NavController;
  followPaused: boolean;
  onResumeFollow: () => void;
  followMode: 'course' | 'north';
  onToggleFollowMode: () => void;
  overview: boolean;
  onToggleOverview: () => void;
  widgets: NavWidgetId[];
  /** Open/close the quick add-a-stop panel (gas, charging, food). */
  onToggleAddStop: () => void;
  addStopOpen: boolean;
}) {
  // The preview phase has its own bottom card (RoutePreview) — no banner.
  if (nav.phase === 'idle' || nav.phase === 'preview') return null;
  const { state } = nav;
  const maneuver = state?.upcoming;
  const guiding = nav.phase === 'navigating' || nav.phase === 'rerouting';
  const exploring = nav.phase === 'exploring';
  const moving = guiding || exploring;
  const sustain = guiding ? (state?.sustain ?? null) : null;
  // "then …" hint when the maneuver after the current one follows hot on its
  // heels — or the distant maneuver demoted below a long-road sustain cue.
  const thenManeuver =
    sustain && maneuver
      ? maneuver
      : maneuver && state?.then && state.then.distanceToM - maneuver.distanceToM < 300
        ? state.then
        : null;
  // Inside a mapped tunnel the chip names the tunnel and counts it down — the
  // road underneath is still E6, but "Brynstunnelen · 1.2 km" is what the
  // driver can check against the world outside the windscreen.
  const tunnel = guiding ? (state?.tunnel ?? null) : null;
  const road = tunnel ? tunnelChipLabel(tunnel) : guiding ? (state?.currentRoad ?? null) : null;
  const walking = nav.profile === 'foot' || nav.profile === 'hike';
  // No speed-limit roundel on foot: the 80 km/h sign on the road a footpath
  // parallels is driving furniture, not guidance.
  const speedLimit = guiding && !walking ? (state?.speedLimitKph ?? null) : null;
  // ATK camera guidance (car routes in Norway only — elsewhere the data is
  // simply absent, so no chip: the Norway-only rule). A section in progress outranks
  // the next point camera; the average is what section control is about.
  const sectionControl = guiding && !walking ? (state?.sectionControl ?? null) : null;
  const speedCamera = !sectionControl && guiding && !walking ? (state?.speedCamera ?? null) : null;
  const sectionOver =
    sectionControl?.avgKph != null &&
    sectionControl.limitKph != null &&
    sectionControl.avgKph > sectionControl.limitKph;
  // Walking modes offer the reroute instead of performing it — and for the
  // hiker who lost the trail with no network, the straight line back to it is
  // the half that still works offline.
  const trackBack =
    nav.rerouteOffered && state && nav.activePath
      ? backToTrack(nav.activePath.points, state.raw)
      : null;
  const trackWord = nav.profile === 'hike' ? tr('Trail') : tr('Route');
  // The manual way out, offered only near the destination — where the automatic
  // rules can fail (a fix that never gets accurate enough in a car park) and
  // where "I've arrived" is the one thing the traveller knows better than we do.
  // Deliberately distinct from End: this completes the trip rather than
  // abandoning it, so it banks the summary.
  const canDeclareArrival = guiding && state != null && state.distanceRemainingM <= 150;
  const canContinuePastStop = guiding && nav.nextIntermediateStop !== null;
  const profileLabel = ROUTING_PROFILES.find((candidate) => candidate.id === nav.profile)?.label;
  const shownWidgets: NavWidgetId[] = exploring ? ['speed', 'altitude'] : widgets;
  const showSpeed = shownWidgets.includes('speed') || speedLimit !== null;
  const otherWidgets = shownWidgets.filter((widget) => widget !== 'speed');

  return (
    <>
      <div className="nav-banner" role="status">
        <div className="nav-card">
          {exploring ? (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">{tr('Explorer mode')}</span>
              <span className="nav-maneuver">
                {nav.position
                  ? tr('{profile} · Following your position', {
                      profile: profileLabel ?? tr('Travel'),
                    })
                  : tr('Finding your position…')}
              </span>
              <span className="nav-arrival-summary">
                {tr('No destination or turn-by-turn guidance')}
              </span>
            </div>
          ) : nav.phase === 'starting' ? (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">{tr('Navigation')}</span>
              <span className="nav-maneuver">{tr('Finding the best route…')}</span>
            </div>
          ) : nav.phase === 'error' ? (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">
                {nav.activity === 'explorer'
                  ? tr('Explorer unavailable')
                  : tr('Navigation unavailable')}
              </span>
              <span className="nav-error">{nav.error ?? tr('Navigation error')}</span>
            </div>
          ) : nav.phase === 'paused' ? (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">{tr('Navigation paused')}</span>
              <span className="nav-maneuver">{tr('Your trip is waiting')}</span>
              <span className="nav-arrival-summary">
                {state ? tr('{km} remaining · ', { km: fmtKm(state.distanceRemainingM) }) : ''}
                {tr('Position, progress and voice guidance are stopped')}
              </span>
              {nav.error ? <span className="nav-error">{nav.error}</span> : null}
            </div>
          ) : nav.phase === 'arrived' ? (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">{tr('Trip complete')}</span>
              <span className="nav-maneuver">{tr('You have arrived')}</span>
              {nav.tripSummary ? (
                <span className="nav-arrival-summary">
                  {tr('Estimated {duration} · Actual {duration2} · {km}', {
                    duration: fmtDuration(nav.tripSummary.originalEstimateMs),
                    duration2: fmtDuration(nav.tripSummary.durationMs),
                    km: fmtKm(nav.tripSummary.distanceM),
                  })}
                </span>
              ) : null}
            </div>
          ) : maneuver ? (
            <>
              <div className="nav-guidance-row">
                <div className="nav-turn-panel">
                  <TurnIcon instruction={sustain ? { sign: 0 } : maneuver.instruction} size={44} />
                </div>
                <div className="nav-maneuver-text">
                  <span className="nav-distance-to">
                    {sustain
                      ? tr('Continue for {km}', { km: fmtKm(sustain.distanceRemainingM) })
                      : tr('In {km}', { km: fmtKm(maneuver.distanceToM) })}
                  </span>
                  <span className="nav-maneuver">
                    {sustain ? sustain.road : maneuverActionText(maneuver.instruction)}
                  </span>
                  {!sustain && maneuver.instruction.streetName ? (
                    <span className="nav-road-name">{maneuver.instruction.streetName}</span>
                  ) : null}
                  {!sustain && maneuver.instruction.exitSign ? (
                    <span className="nav-exit-sign">
                      {formatExitSign(maneuver.instruction.exitSign)}
                    </span>
                  ) : null}
                </div>
              </div>
              {state?.laneGuidance ? <LaneRow lanes={state.laneGuidance} /> : null}
              {thenManeuver ? (
                <div className="nav-then-row">
                  <TurnIcon instruction={thenManeuver.instruction} size={20} />
                  <span className="nav-then-text">
                    {tr('Then {maneuverActionText}', {
                      maneuverActionText: maneuverActionText(thenManeuver.instruction),
                    })}
                  </span>
                </div>
              ) : null}
            </>
          ) : (
            <div className="nav-state-block">
              <span className="nav-state-eyebrow">{tr('On route')}</span>
              <span className="nav-maneuver">{tr('Continue straight ahead')}</span>
            </div>
          )}

          {nav.phase === 'rerouting' ? (
            <span className="nav-reroute">{tr('Rerouting…')}</span>
          ) : null}
          {guiding && nav.headingCalibrationNeeded ? (
            <span className="nav-reroute">
              {tr('Compass needs calibration — move your phone in a figure 8')}
            </span>
          ) : null}
          {nav.rerouteOffered ? (
            <div className="nav-offroute-row">
              <span className="nav-offroute-text">
                {tr('Off route')}
                {trackBack
                  ? tr(' — {trackWord} is {distanceM} {cardinal}', {
                      trackWord: trackWord.toLowerCase(),
                      distanceM: fmtDistanceM(trackBack.distanceM),
                      cardinal: trackBack.cardinal,
                    })
                  : ''}
              </span>
              <button type="button" className="nav-offroute-reroute" onClick={nav.rerouteNow}>
                {tr('Reroute')}
              </button>
            </div>
          ) : null}
          {nav.rerouteFailed && nav.phase === 'navigating' ? (
            <span className="nav-reroute">
              {nav.rerouteOffered
                ? // The offline-hike case: no new line is coming, and the offer
                  // row above still points the way back to the track.
                  tr('Can’t reroute — no connection')
                : tr('Can’t reroute — continue on the line')}
            </span>
          ) : null}
          {nav.fasterRoute && nav.phase === 'navigating' ? (
            <div className="nav-faster-row">
              <span className="nav-faster-text">
                {nav.fasterRoute.reason === 'closure'
                  ? tr('Road closure ahead — another route is available')
                  : nav.fasterRoute.reason === 'time'
                    ? tr('Faster route — saves {duration}', {
                        duration: fmtDuration(nav.fasterRoute.savesMs),
                      })
                    : tr('Shorter route — saves {distanceM}', {
                        distanceM: fmtDistanceM(nav.fasterRoute.savesM),
                      })}
              </span>
              <button type="button" className="nav-faster-switch" onClick={nav.acceptFasterRoute}>
                {tr('Switch')}
              </button>
              <button
                type="button"
                className="nav-faster-dismiss"
                onClick={nav.dismissFasterRoute}
                aria-label={tr('Keep the current route')}
                title={tr('Keep the current route')}
              >
                ✕
              </button>
            </div>
          ) : null}
          {!nav.fasterRoute && guiding && nav.routeAlternatives.length > 0 ? (
            <div className="nav-alternatives-row" aria-label={tr('Other driving routes')}>
              {nav.routeAlternatives.map((alternative, index) => (
                <button
                  type="button"
                  key={index}
                  className="nav-alternative-button"
                  onClick={() => nav.selectRouteAlternative(index)}
                  aria-label={tr(
                    'Switch to grey route {index}, {routeDeltaLabel} compared with current route',
                    { index: index + 1, routeDeltaLabel: routeDeltaLabel(alternative.deltaMs) },
                  )}
                >
                  {tr('Grey {index} · {routeDeltaLabel}', {
                    index: index + 1,
                    routeDeltaLabel: routeDeltaLabel(alternative.deltaMs),
                  })}
                </button>
              ))}
            </div>
          ) : null}
          {state && guiding ? (
            <>
              {/* Time left leads (Android parity): mid-drive "12 min" is the
                  number the driver decides on, and needs no "left" label in a
                  guidance banner. Arrival clock next, distance last. */}
              <div className="nav-trip-row">
                <span className="nav-eta">
                  <strong>{fmtDuration(state.timeRemainingMs)}</strong>
                </span>
                <span className="nav-summary">
                  {tr('{clock} arrival · {km}', {
                    clock: fmtClock(state.etaEpochMs),
                    km: fmtKm(state.distanceRemainingM),
                  })}
                </span>
              </div>
              <div className="nav-progress-track" aria-hidden="true">
                <div
                  className="nav-progress-fill"
                  style={{
                    width: `${Math.round(Math.min(1, Math.max(0, state.routeProgress)) * 100)}%`,
                  }}
                />
              </div>
              {nav.roadWeatherWarning ? (
                <div className="nav-road-weather" role="status">
                  {tr('⚠ {roadWeatherWarning} · {distanceM} ahead', {
                    roadWeatherWarning: formatRoadWeatherWarning(nav.roadWeatherWarning),
                    distanceM: fmtDistanceM(nav.roadWeatherWarning.distanceAheadM),
                  })}
                </div>
              ) : null}
              {nav.profile === 'hike' && nav.activePath ? (
                <RemainingElevationChart
                  points={nav.activePath.points}
                  traveledM={state.traveledM}
                />
              ) : null}
            </>
          ) : null}
        </div>
        <div className={`nav-actions${canDeclareArrival ? ' nav-actions-arrival' : ''}`}>
          {moving ? (
            <div
              className="nav-widgets"
              role="group"
              tabIndex={0}
              aria-label={tr('Navigation widgets')}
            >
              {showSpeed ? (
                <span className="nav-speed-cluster">
                  <span className="nav-speed-reading">
                    <strong>{speedKph(nav.speedMps) ?? 0}</strong>
                    <small>{tr('km/h')}</small>
                  </span>
                  {speedLimit != null ? (
                    <span className="nav-speed-limit" title={tr('Speed limit')}>
                      {speedLimit}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {otherWidgets.map((widget) => {
                const display = widgetValue(widget, nav);
                return (
                  <span className="nav-widget" key={widget}>
                    <strong>{display.value}</strong>
                    <small>{display.unit}</small>
                  </span>
                );
              })}
              {/* Absent wherever the map data has no limit — an honest gap
                  beats a stale number the driver might trust. */}
            </div>
          ) : (
            <span />
          )}
          <div className="nav-buttons">
            {moving && followPaused ? (
              <button
                type="button"
                className="nav-action-button"
                onClick={onResumeFollow}
                aria-label={tr('Recenter')}
                title={tr('Recenter')}
              >
                <NavActionIcon kind="recenter" />
              </button>
            ) : null}
            {guiding ? (
              <button
                type="button"
                className="nav-action-button"
                onClick={onToggleAddStop}
                aria-label={tr('Add a stop')}
                aria-pressed={addStopOpen}
                title={tr('Add a stop (gas, charging, food)')}
              >
                <svg className="nav-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            ) : null}
            {guiding ? (
              <button
                type="button"
                className="nav-action-button"
                onClick={onToggleOverview}
                aria-label={overview ? tr('Back to follow view') : tr('Show route overview')}
                aria-pressed={overview}
                title={
                  overview ? tr('Back to the follow view') : tr('Show the whole remaining route')
                }
              >
                <NavActionIcon kind={overview ? 'follow' : 'overview'} />
              </button>
            ) : null}
            {moving ? (
              <button
                type="button"
                className="nav-action-button nav-orientation-button"
                onClick={onToggleFollowMode}
                aria-label={
                  followMode === 'course' ? tr('Switch to north-up') : tr('Switch to course-up')
                }
                title={
                  followMode === 'course' ? tr('Switch to north-up') : tr('Switch to course-up')
                }
              >
                {followMode === 'course' ? 'N' : <NavActionIcon kind="follow" />}
              </button>
            ) : null}
            {guiding ? (
              <button
                type="button"
                className="nav-action-button"
                onClick={nav.toggleMute}
                aria-label={nav.muted ? tr('Unmute guidance') : tr('Mute guidance')}
                aria-pressed={nav.muted}
                title={nav.muted ? tr('Unmute guidance') : tr('Mute guidance')}
              >
                <NavActionIcon kind={nav.muted ? 'mute' : 'sound'} />
              </button>
            ) : null}
            {guiding ? (
              <button type="button" className="nav-pause" onClick={nav.pause}>
                {tr('Pause')}
              </button>
            ) : nav.phase === 'paused' ? (
              <button type="button" className="nav-arrived" onClick={nav.continueTrip}>
                {tr('Resume')}
              </button>
            ) : null}
            {canContinuePastStop ? (
              <button
                type="button"
                className="nav-arrived"
                onClick={nav.continuePastIntermediateStop}
                title={tr('Mark the current intermediate stop visited and continue')}
              >
                {tr('Stop visited')}
              </button>
            ) : null}
            {canDeclareArrival ? (
              <button
                type="button"
                className="nav-arrived"
                onClick={nav.arriveNow}
                title={tr('Finish the trip here')}
              >
                {tr("I've arrived")}
              </button>
            ) : null}
            <button type="button" className="nav-stop" onClick={nav.stop}>
              {nav.phase === 'arrived' ? tr('Done') : tr('End')}
            </button>
          </div>
        </div>
      </div>
      {road ? <div className="nav-road-chip">{road}</div> : null}
      {sectionControl ? (
        <div
          className={`nav-camera-chip${sectionOver ? ' nav-camera-over' : ''}`}
          role="status"
          aria-label={tr('Average speed check')}
        >
          {sectionControl.avgKph !== null
            ? tr('Avg {speed} km/h · ', {
                speed: [sectionControl.avgKph, sectionControl.limitKph]
                  .filter((v) => v !== null)
                  .join(' / '),
              })
            : tr('Average speed check · ')}
          {tr('{km} left', { km: fmtKm(sectionControl.remainingM) })}
        </div>
      ) : speedCamera ? (
        <div className="nav-camera-chip" role="status" aria-label={tr('Speed camera ahead')}>
          {tr('Speed camera · {distanceM}', { distanceM: fmtDistanceM(speedCamera.distanceM) })}
        </div>
      ) : null}
    </>
  );
}

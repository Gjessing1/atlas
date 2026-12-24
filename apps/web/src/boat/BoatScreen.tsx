import type { BoatController, BoatDepth, DepthWatch } from '@atlas/app-hooks';
import { noticesInOrder } from '@atlas/navigation';
import { knotsValue } from '@atlas/core';
import { speedLimitLine } from '@atlas/navigation';
import { useEffect, useRef, useState } from 'react';

import { DepthWatchSettings } from '../depth/DepthControls.js';
import { ChevronIcon, CrosshairIcon, NavArrowIcon, NorthIcon } from '../icons.js';
import { BoatDialog } from './BoatDialog.js';
import { BoatResumeCard } from './BoatResumeCard.js';
import type { BoatCamera } from './useBoatCamera.js';

/** The coastal radio's emergency number, from any phone in Norway. */
const COASTAL_RADIO = '120';

/** One number with its name. The name comes first for a screen reader as well. */
function Reading({
  label,
  value,
  note,
  className = '',
}: {
  label: string;
  value: string;
  note?: string | undefined;
  className?: string;
}) {
  return (
    <div className={`boat-reading ${className}`}>
      <dt>{label}</dt>
      <dd>
        {value}
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

/** What is wrong with the position, if anything (B5). */
function PositionStatus({
  boat,
}: {
  boat: Pick<BoatController, 'status' | 'error' | 'retry' | 'fix'>;
}) {
  const { status, error, retry, fix } = boat;
  // The visible text counts every second; read aloud, that would never stop.
  const spoken =
    error ??
    (status.state === 'live'
      ? status.coarse
        ? 'Position is not accurate'
        : 'Position found'
      : fix
        ? 'Position lost'
        : 'Waiting for position');
  return (
    <>
      <p className="sr-only" role="status">
        {spoken}
      </p>
      {(error || status.message) && (
        <div className="boat-status" data-testid="boat-status">
          <p>
            {status.message && <strong>{status.message}</strong>}
            {error && <span>{error}</span>}
          </p>
          {error && (
            <button type="button" className="boat-button" onClick={retry}>
              Try again
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Notices({ notices }: Pick<BoatController, 'notices'>) {
  return (
    <ul className="boat-notices" aria-live="polite" aria-label="Notices" hidden={!notices.length}>
      {notices.map((notice) => (
        <li key={notice.id} data-level={notice.level}>
          <strong>{notice.title}</strong>
          {notice.detail && <span>{notice.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

/** What is looked for ahead, and the way to change it. A watch nobody can see is not trusted. */
function DepthLine({ watch, onOpen }: { watch: DepthWatch; onOpen: () => void }) {
  if (!watch.line) return null;
  return (
    <button
      type="button"
      className="boat-depth-line"
      aria-label={`Depth warnings. ${watch.line}`}
      onClick={onOpen}
    >
      <span>
        {watch.line}
        {watch.caveat && <small>{watch.caveat}</small>}
      </span>
      <strong>Change</strong>
    </button>
  );
}

function RouteReadings({ boat }: { boat: BoatController }) {
  const { route } = boat.panel;
  if (!route) return null;
  return (
    <section className="boat-route" aria-label="Route">
      <div className="boat-next">
        <button
          type="button"
          className="boat-button boat-step"
          aria-label="Back to the previous point"
          disabled={!boat.canPrevious}
          onClick={boat.previousPoint}
        >
          <ChevronIcon size={26} style={{ transform: 'rotate(-90deg)' }} />
        </button>
        <p>
          <small>Next point · {route.position}</small>
          <strong>{route.next}</strong>
        </p>
        <button
          type="button"
          className="boat-button boat-step"
          aria-label="Skip to the next point"
          disabled={!boat.canNext}
          onClick={boat.nextPoint}
        >
          <ChevronIcon size={26} style={{ transform: 'rotate(90deg)' }} />
        </button>
      </div>
      <dl className="boat-readings boat-readings-3">
        <Reading label="Bearing" value={route.bearing} />
        <Reading label="Distance" value={route.distance} />
        <Reading label="Time" value={route.time} />
      </dl>
      <dl className="boat-readings boat-readings-2">
        <Reading label="Off line" value={route.offLine} />
        <Reading label="Arrival" value={route.arrival} note={route.arrivalBasis || undefined} />
      </dl>
    </section>
  );
}

/** Everything but the way back is gone from the screen (B20). */
function ManOverboard({ boat, onEnd }: { boat: BoatController; onEnd: () => void }) {
  const mob = boat.mob!;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone; without this the keyboard would be nowhere.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <header className="boat-mob-head">
        <h2 ref={heading} tabIndex={-1}>
          Man overboard
        </h2>
        <p>
          <span className="sr-only">Time since: </span>
          <strong>{mob.elapsed}</strong>
        </p>
      </header>
      <PositionStatus boat={boat} />
      {mob.note && <p className="boat-mob-note">{mob.note}</p>}
      <dl className="boat-readings boat-readings-2 boat-mob-back">
        <Reading label="Bearing back" value={mob.bearing} />
        <Reading label="Distance" value={mob.distance} />
      </dl>
      <dl className="boat-mob-position">
        <Reading label="Position for the radio" value={mob.position ?? '–'} />
      </dl>
      <div className="boat-mob-call">
        <a className="boat-button danger" href={`tel:${COASTAL_RADIO}`}>
          Call {COASTAL_RADIO}
        </a>
        <p>
          or <strong>VHF 16</strong>
        </p>
      </div>
      <button type="button" className="boat-button boat-mob-end" onClick={onEnd}>
        End man overboard…
      </button>
    </>
  );
}

function MapButtons({ boat, camera }: { boat: BoatController; camera: BoatCamera }) {
  const courseUp = boat.orientation === 'course-up';
  return (
    <div className="boat-map-buttons" role="group" aria-label="Map view">
      {camera.freed && (
        <button type="button" className="boat-button boat-recentre" onClick={camera.recentre}>
          <CrosshairIcon size={24} /> Re-centre
        </button>
      )}
      <button
        type="button"
        className="boat-button boat-map-button"
        aria-label={courseUp ? 'Course up. Switch to north up' : 'North up. Switch to course up'}
        onClick={() => boat.setOrientation(courseUp ? 'north-up' : 'course-up')}
      >
        {courseUp ? <NavArrowIcon size={24} /> : <NorthIcon size={24} />}
        <small>{courseUp ? 'Course' : 'North'} up</small>
      </button>
      <button
        type="button"
        className="boat-button boat-map-button boat-zoom"
        aria-label="Zoom in"
        onClick={() => camera.zoomBy(1)}
      >
        +
      </button>
      <button
        type="button"
        className="boat-button boat-map-button boat-zoom"
        aria-label="Zoom out"
        onClick={() => camera.zoomBy(-1)}
      >
        −
      </button>
    </div>
  );
}

/**
 * The boat screen (docs/BOAT.md B4–B9, B13, B19–B21): speed, course and trip, the
 * way to the next point, and the way back to a person overboard. It only draws
 * what `useBoat` says.
 */
export function BoatScreen({
  boat,
  depth,
  depthWatch,
  camera,
  panelRef,
}: {
  boat: BoatController;
  depth: BoatDepth;
  depthWatch: DepthWatch;
  camera: BoatCamera;
  /** Measured, so the boat is kept in the part of the map the panel leaves open. */
  panelRef: (el: HTMLElement | null) => void;
}) {
  const [asking, setAsking] = useState<'end' | 'end-mob' | 'depth' | 'trip' | null>(null);
  const { panel, fix, status, mob, speedLimit } = boat;
  const live = status.state === 'live';
  const limitLine = speedLimit && speedLimitLine(speedLimit);
  const close = () => setAsking(null);
  return (
    <div className="boat-screen" data-testid="boat-screen">
      <MapButtons boat={boat} camera={camera} />
      <section
        ref={panelRef}
        className={mob ? 'boat-panel boat-panel-mob' : 'boat-panel'}
        aria-label={mob ? 'Man overboard' : 'Boat'}
        data-live={live}
      >
        {mob ? (
          <ManOverboard boat={boat} onEnd={() => setAsking('end-mob')} />
        ) : (
          <>
            <PositionStatus boat={boat} />
            <Notices notices={noticesInOrder(boat.notices, depthWatch.notices)} />
            <dl className="boat-main">
              <div className="boat-reading boat-speed">
                <dt>Speed</dt>
                <dd>
                  <strong>{knotsValue(fix?.speedMps)}</strong> <span>kn</span>
                </dd>
              </div>
              <Reading label="Course" value={panel.course} className="boat-course" />
              {speedLimit && speedLimit.knots !== null && (
                <div className="boat-limit" data-exceeded={speedLimit.exceeded}>
                  <dt>{speedLimit.exceeded ? 'Over the limit' : 'Speed limit'}</dt>
                  <dd>{speedLimit.text}</dd>
                </div>
              )}
            </dl>
            {limitLine && <p className="boat-limit-line">{limitLine}</p>}
            <RouteReadings boat={boat} />
            <DepthLine watch={depthWatch} onOpen={() => setAsking('depth')} />
            <BoatResumeCard boat={boat} />
            <div className="boat-foot">
              <button
                type="button"
                className="boat-button"
                onClick={() => (boat.route ? setAsking('end') : boat.stop())}
              >
                End
              </button>
              <button
                type="button"
                className="boat-button boat-trip"
                aria-label={`Trip: ${panel.trip}. Set to zero.`}
                onClick={() => setAsking('trip')}
              >
                <small>Trip</small>
                <strong>{panel.trip}</strong>
              </button>
              <button
                type="button"
                className="boat-button danger boat-mob-button"
                aria-label="Man overboard"
                onClick={boat.markMob}
              >
                MOB
              </button>
            </div>
          </>
        )}
      </section>
      {asking === 'depth' && (
        <BoatDialog title="Shallow water" keepLabel="Done" onClose={close}>
          <DepthWatchSettings depth={depth} />
        </BoatDialog>
      )}
      {asking === 'trip' && (
        <BoatDialog
          title="Set the trip to zero?"
          actions={[{ label: 'Set to zero', onPick: boat.resetTrip }]}
          keepLabel="Keep it"
          onClose={close}
        />
      )}
      {asking === 'end' && (
        <BoatDialog
          title="End the route?"
          actions={[
            { label: 'End route, keep speed and course', onPick: boat.endRoute },
            { label: 'Close boat screen', onPick: boat.stop },
          ]}
          keepLabel="Keep steering"
          onClose={close}
        />
      )}
      {asking === 'end-mob' && (
        <BoatDialog
          title="End man overboard?"
          body="The marked position is deleted from this device."
          actions={[{ label: 'End and delete the mark', onPick: boat.clearMob, danger: true }]}
          keepLabel="Keep the mark"
          onClose={close}
        />
      )}
    </div>
  );
}

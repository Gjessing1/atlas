import { tr } from '@atlas/core';
import type { NearbyTransit, NearbyTransitRoute } from '@atlas/app-hooks';
import {
  departureInLabel,
  departureIsLive,
  entryRun,
  headingArrow,
  laterDeparturesLabel,
  nearbyStatusLabel,
  norwayClock,
  serviceEntryLabel,
  serviceEntryNote,
  stopWalkLabel,
  TRANSIT_MODE_LABEL,
  transitNotices,
  type TransitDeparture,
  type TransitDepartureStop,
  type TransitLine,
  type TransitNotice,
  type TransitServiceCall,
  type TransitServiceEntry,
  type TransitStopGroup,
} from '@atlas/transit';
import { useEffect, useId, useRef, useState } from 'react';

import { useBottomSheet, type BottomSheet } from '../BottomSheet.js';
import { Glyph, LucideIcon } from '../LucideIcon.js';
import './nearbyTransit.css';

function LineBadge({ line }: { line: TransitLine }) {
  return (
    <span
      className="transit-badge"
      style={
        line.colour ? { background: line.colour, color: line.textColour ?? '#fff' } : undefined
      }
    >
      {line.publicCode}
    </span>
  );
}

/** The dot is the whole difference between a live time and a scheduled one. */
function DepartureTime({
  departure,
  nowMs,
  stale,
}: {
  departure: TransitDeparture;
  nowMs: number;
  stale: boolean;
}) {
  const live = departureIsLive(departure, stale);
  return (
    <span className={`transit-time${live ? ' live' : ''}`}>
      {departureInLabel(departure.expectedDepartureMs, nowMs)}
    </span>
  );
}

function NoticeText({ notice }: { notice: TransitNotice }) {
  const { situation } = notice;
  return (
    <div className="transit-notice-text">
      <strong>{situation.summary}</strong>
      {situation.description && <p>{situation.description}</p>}
      {situation.advice && <p>{situation.advice}</p>}
      {situation.url && (
        <a href={situation.url} target="_blank" rel="noreferrer">
          {tr('More from the operator ↗')}
        </a>
      )}
    </div>
  );
}

/** One line in one direction. The icon opens the notice; the rest opens the route. */
function ServiceRow({ entry, nearby }: { entry: TransitServiceEntry; nearby: NearbyTransit }) {
  const { nowMs, stale } = nearby;
  const [reading, setReading] = useState(false);
  const noticeId = useId();
  const notices = transitNotices(entry.departures);
  const arrow = headingArrow(entryRun(entry));
  const note = serviceEntryNote(entry);
  const later = laterDeparturesLabel(entry, nowMs);
  return (
    <li>
      <div className="transit-row">
        <button
          type="button"
          className="transit-row-main"
          aria-label={serviceEntryLabel(entry, nowMs, stale)}
          onClick={() => nearby.openRoute(entry)}
        >
          <LineBadge line={entry.line} />
          <span className="transit-row-text">
            <span className="transit-row-destination">
              {arrow && (
                <span
                  className="transit-heading"
                  title={tr('Heads {label}', { label: arrow.label })}
                  data-heading={arrow.degrees}
                  style={{ transform: `rotate(${arrow.degrees}deg)` }}
                >
                  <Glyph name="arrow-up" size={16} />
                </span>
              )}
              <span>{entry.destination}</span>
            </span>
            {note && <span className="transit-row-sub">{note}</span>}
          </span>
          <span className="transit-row-times">
            {entry.next ? (
              <DepartureTime departure={entry.next} nowMs={nowMs} stale={stale} />
            ) : (
              <span className="transit-time cancelled">{tr('Cancelled')}</span>
            )}
            {later && <small>{later}</small>}
          </span>
        </button>
        {notices.length > 0 && (
          <button
            type="button"
            className={`transit-notice-button${notices[0]!.active ? ' active' : ''}`}
            aria-label={tr('Service notice for line {publicCode}', {
              publicCode: entry.line.publicCode,
            })}
            aria-expanded={reading}
            aria-controls={noticeId}
            onClick={() => setReading(!reading)}
          >
            <LucideIcon id="triangle-exclamation-point" size={16} />
          </button>
        )}
      </div>
      {reading && (
        <div id={noticeId}>
          {notices.map((notice) => (
            <NoticeText key={notice.key} notice={notice} />
          ))}
        </div>
      )}
    </li>
  );
}

function StopSection({
  group,
  nearby,
  onShow,
}: {
  group: TransitStopGroup;
  nearby: NearbyTransit;
  /** Show the stop on the map; only the full list has it drawn there. */
  onShow?: () => void;
}) {
  const { stop } = group;
  const { highlightStop, revealed } = nearby;
  const walk = stopWalkLabel(stop);
  const section = useRef<HTMLElement>(null);
  // Picked on the map: bring its departures to the top of the list. Only the list
  // itself may scroll, so not scrollIntoView, which moves everything around it too.
  const picked = onShow && revealed?.stopId === stop.id ? revealed.count : null;
  useEffect(() => {
    const body = section.current?.parentElement;
    if (picked === null || !section.current || !body) return;
    const down = section.current.getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTo({ top: body.scrollTop + down - 4, behavior: 'smooth' });
  }, [picked]);
  const highlight = onShow && (() => highlightStop(stop.id));
  const heading = (
    <>
      <span>{stop.name}</span>
      {walk && <small>{walk}</small>}
    </>
  );
  return (
    <section
      ref={section}
      className="transit-stop"
      aria-label={stop.name}
      data-highlighted={(onShow && nearby.highlighted === stop.id) || undefined}
      onPointerDown={highlight}
      onPointerEnter={highlight && ((event) => event.pointerType === 'mouse' && highlight())}
      onFocus={highlight}
    >
      <h3>
        {onShow ? (
          <button type="button" title={tr('Show on the map')} onClick={onShow}>
            {heading}
          </button>
        ) : (
          heading
        )}
      </h3>
      {group.entries.length > 0 ? (
        <ul>
          {group.entries.map((entry) => (
            <ServiceRow key={entry.key} entry={entry} nearby={nearby} />
          ))}
        </ul>
      ) : (
        <p className="transit-state">{tr('Nothing leaves here in the next three hours.')}</p>
      )}
    </section>
  );
}

function StatusLine({ nearby }: { nearby: NearbyTransit }) {
  return (
    <p className="transit-status">
      <span>{nearbyStatusLabel(nearby.updatedMs, nearby.stale)}</span>
      {nearby.stale && (
        <button type="button" className="link-button" onClick={nearby.refresh}>
          {tr('Try again')}
        </button>
      )}
    </p>
  );
}

/** Loading, failed or empty: what stands where the rows will be. */
function EmptyState({ nearby }: { nearby: NearbyTransit }) {
  if (nearby.groups === null && nearby.error) {
    return (
      <p className="transit-state" role="alert">
        {nearby.error}{' '}
        <button type="button" className="link-button" onClick={nearby.refresh}>
          {tr('Try again')}
        </button>
      </p>
    );
  }
  if (nearby.groups === null)
    return <p className="transit-state">{tr('Looking up departures…')}</p>;
  if (nearby.groups.length === 0) {
    return <p className="transit-state">{tr('No public transport stop within 1.5 km.')}</p>;
  }
  return <p className="transit-state">{tr('Nothing leaves nearby in the next three hours.')}</p>;
}

/** The few rows inside the place card. It has no scroller of its own. */
export function NearbyDepartures({ nearby }: { nearby: NearbyTransit }) {
  const { compact, groups } = nearby;
  return (
    <section
      className="nearby-departures"
      data-testid="nearby-departures"
      aria-label={tr('Departures')}
    >
      {compact.length > 0 ? (
        compact.map((group) => <StopSection key={group.stop.id} group={group} nearby={nearby} />)
      ) : (
        <EmptyState nearby={nearby} />
      )}
      {groups && groups.length > 0 && (
        <button type="button" className="transit-all" onClick={nearby.showAll}>
          {tr('View all departures')}
          <Glyph name="chevron-right" size={18} />
        </button>
      )}
      {groups && <StatusLine nearby={nearby} />}
    </section>
  );
}

function AllDepartures({
  nearby,
  onShowStop,
}: {
  nearby: NearbyTransit;
  onShowStop: (stop: TransitDepartureStop) => void;
}) {
  const served = nearby.groups?.filter((group) => group.entries.length > 0) ?? [];
  const quiet = nearby.groups?.filter((group) => group.entries.length === 0) ?? [];
  return (
    <>
      {served.length > 0 ? (
        served.map((group) => (
          <StopSection
            key={group.stop.id}
            group={group}
            nearby={nearby}
            onShow={() => onShowStop(group.stop)}
          />
        ))
      ) : (
        <EmptyState nearby={nearby} />
      )}
      {served.length > 0 && quiet.length > 0 && (
        <p className="transit-state">
          {tr('Nothing in the next three hours from ')}
          {quiet.map(({ stop }) => stop.name).join(', ')}.
        </p>
      )}
      {nearby.loadMore && (
        <button
          type="button"
          className="transit-all"
          disabled={nearby.loading}
          onClick={nearby.loadMore}
        >
          {nearby.loading ? tr('Looking for more stops…') : tr('Show more stops')}
        </button>
      )}
      {nearby.groups && <StatusLine nearby={nearby} />}
    </>
  );
}

function CallRow({
  call,
  index,
  last,
  selected,
  onSelect,
}: {
  call: TransitServiceCall;
  index: number;
  last: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const row = useRef<HTMLButtonElement>(null);
  // Chosen on the map: bring its row into the list's view.
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);
  const ms = index === 0 ? call.expectedDepartureMs : call.expectedArrivalMs;
  const note = call.cancelled
    ? tr('Not served')
    : index === 0
      ? [
          tr('Board here'),
          call.quay.publicCode && tr('platform {code}', { code: call.quay.publicCode }),
        ]
          .filter(Boolean)
          .join(', ')
      : !call.alighting
        ? tr('Pick-up only')
        : null;
  return (
    <li className={`${index === 0 ? 'first' : ''}${last ? ' last' : ''}`}>
      <button
        ref={row}
        type="button"
        className={`transit-call${call.cancelled ? ' cancelled' : ''}`}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span className="transit-call-name">
          {call.name}
          {note && <small>{note}</small>}
        </span>
        <span className={`transit-call-time${call.realtime ? ' live' : ''}`}>
          {norwayClock(ms)}
        </span>
      </button>
    </li>
  );
}

function RouteNotice({ notice }: { notice: TransitNotice }) {
  return (
    <details className={`transit-route-notice${notice.active ? ' active' : ''}`}>
      <summary>
        <LucideIcon id="triangle-exclamation-point" size={16} />
        <span>{notice.situation.summary}</span>
      </summary>
      <NoticeText notice={notice} />
    </details>
  );
}

function RouteDetail({
  nearby,
  detail,
  onShowStop,
}: {
  nearby: NearbyTransit;
  detail: NearbyTransitRoute;
  onShowStop: (call: TransitServiceCall) => void;
}) {
  const { nowMs, stale } = nearby;
  const { entry, departure, route, walk } = detail;
  const notices = transitNotices([departure, ...(route?.calls ?? [])]);
  const runs = entry.departures.includes(departure)
    ? entry.departures
    : [departure, ...entry.departures];
  const walkText = walk
    ? tr('Walk: {walk}', {
        walk: stopWalkLabel({ ...entry.stop, distanceM: walk.distanceM }) ?? tr('a few steps'),
      })
    : stopWalkLabel(entry.stop);
  const drawn = route?.shapes.some(Boolean) ?? false;
  return (
    <>
      <div className="transit-runs" role="group" aria-label={tr('Departures')}>
        {runs.map((run) => (
          <button
            key={run.id}
            type="button"
            aria-pressed={run === departure}
            disabled={run.cancelled}
            title={run.cancelled ? tr('Cancelled') : undefined}
            onClick={() => nearby.selectDeparture(run)}
          >
            {run.expectedDepartureMs < nowMs - 30_000 ? (
              <span className="transit-time">
                {tr('Left {norwayClock}', { norwayClock: norwayClock(run.expectedDepartureMs) })}
              </span>
            ) : (
              <DepartureTime departure={run} nowMs={nowMs} stale={stale} />
            )}
          </button>
        ))}
      </div>
      {walkText && <p className="transit-walk">{walkText}</p>}
      {notices.map((notice) => (
        <RouteNotice key={notice.key} notice={notice} />
      ))}
      {detail.loading && <p className="transit-state">{tr('Looking up the route…')}</p>}
      {detail.error && (
        <p className="transit-state" role="alert">
          {detail.error}
        </p>
      )}
      {route && !drawn && (
        <p className="transit-state">
          {tr(
            'The operator has not published this route’s line, so only its stops are on the map.',
          )}
        </p>
      )}
      {route && (
        <>
          <button
            type="button"
            className="transit-all"
            onClick={() => nearby.setWhole(!detail.whole)}
          >
            {detail.whole ? tr('Show where to board') : tr('Show the whole route')}
          </button>
          <ol
            className="transit-calls"
            style={{ '--line': entry.line.colour ?? 'var(--accent)' } as React.CSSProperties}
          >
            {route.calls.map((call, index) => (
              <CallRow
                key={call.position}
                call={call}
                index={index}
                last={index === route.calls.length - 1}
                selected={detail.selectedStop === index}
                onSelect={() => {
                  nearby.selectStop(index);
                  onShowStop(call);
                }}
              />
            ))}
          </ol>
        </>
      )}
      <StatusLine nearby={nearby} />
    </>
  );
}

function Sheet({
  title,
  subtitle,
  badge,
  backLabel,
  hidden = false,
  sheet,
  shifted,
  onBack,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  backLabel: string;
  hidden?: boolean;
  sheet: BottomSheet;
  shifted: boolean;
  onBack: () => void;
  children: React.ReactNode;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!hidden) back.current?.focus({ preventScroll: true });
  }, [hidden]);
  return (
    <div
      ref={sheet.sheetRef}
      className={`transit-sheet${shifted ? ' place-card-shifted' : ''}`}
      role="dialog"
      aria-label={title}
      data-hidden={hidden || undefined}
      inert={hidden}
    >
      <div className="sheet-grabber" {...sheet.grabberProps}>
        <span className="sheet-grabber-pill" aria-hidden="true" />
      </div>
      <div className="transit-sheet-head">
        <button
          ref={back}
          type="button"
          className="icon-button"
          aria-label={backLabel}
          onClick={onBack}
        >
          <Glyph name="chevron-left" />
        </button>
        {badge}
        <div>
          <strong>{title}</strong>
          {subtitle && <small>{subtitle}</small>}
        </div>
      </div>
      <div className="transit-sheet-body">{children}</div>
    </div>
  );
}

/** Every stop's departures, over the lower half of a map that shows where the stops are. */
function AllDeparturesSheet({
  nearby,
  placeName,
  shifted,
  onShowStop,
}: {
  nearby: NearbyTransit;
  placeName: string;
  shifted: boolean;
  onShowStop: (stop: TransitDepartureStop) => void;
}) {
  const sheet = useBottomSheet({ onDismiss: nearby.back, initial: 'half' });
  const { snap, setSnap } = sheet;
  // A sheet down at its header has nowhere to scroll the picked stop to.
  const picked = nearby.revealed?.count;
  const snapNow = useRef(snap);
  snapNow.current = snap;
  useEffect(() => {
    if (picked !== undefined && snapNow.current === 'peek') setSnap('half');
  }, [picked, setSnap]);
  return (
    <Sheet
      title={tr('Departures nearby')}
      subtitle={tr('Around {placeName}', { placeName })}
      backLabel={tr('Back to {placeName}', { placeName })}
      hidden={nearby.view === 'route'}
      sheet={sheet}
      shifted={shifted}
      onBack={nearby.back}
    >
      <AllDepartures
        nearby={nearby}
        onShowStop={(stop) => {
          // A full sheet hides the map the stop is about to be shown on.
          if (snap === 'full') setSnap('half');
          onShowStop(stop);
        }}
      />
    </Sheet>
  );
}

function RouteSheet({
  nearby,
  route,
  placeName,
  shifted,
  onShowStop,
}: {
  nearby: NearbyTransit;
  route: NearbyTransitRoute;
  placeName: string;
  shifted: boolean;
  onShowStop: (call: TransitServiceCall) => void;
}) {
  const sheet = useBottomSheet({ onDismiss: nearby.back, initial: 'half' });
  return (
    <Sheet
      title={route.entry.destination}
      subtitle={[
        TRANSIT_MODE_LABEL[route.entry.mode],
        tr('from {name}', { name: route.entry.stop.name }),
        route.departure.quay.publicCode &&
          tr('platform {code}', { code: route.departure.quay.publicCode }),
      ]
        .filter(Boolean)
        .join(' · ')}
      badge={<LineBadge line={route.entry.line} />}
      backLabel={
        nearby.allOpen ? tr('Back to all departures') : tr('Back to {placeName}', { placeName })
      }
      sheet={sheet}
      shifted={shifted}
      onBack={nearby.back}
    >
      <RouteDetail nearby={nearby} detail={route} onShowStop={onShowStop} />
    </Sheet>
  );
}

/**
 * Every stop's departures, and one service's route over it. The list stays in the
 * page under the route, so going back finds it scrolled where it was.
 */
export function TransitSheets({
  nearby,
  placeName,
  shifted,
  onShowStop,
  onShowNearbyStop,
}: {
  nearby: NearbyTransit;
  placeName: string;
  shifted: boolean;
  onShowStop: (call: TransitServiceCall) => void;
  onShowNearbyStop: (stop: TransitDepartureStop) => void;
}) {
  const { route, back } = nearby;
  const active = nearby.view !== 'card';
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"], [role="alertdialog"]')) return;
      event.preventDefault();
      back();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active, back]);
  return (
    <>
      {nearby.allOpen && (
        <AllDeparturesSheet
          nearby={nearby}
          placeName={placeName}
          shifted={shifted}
          onShowStop={onShowNearbyStop}
        />
      )}
      {route && (
        <RouteSheet
          nearby={nearby}
          route={route}
          placeName={placeName}
          shifted={shifted}
          onShowStop={onShowStop}
        />
      )}
    </>
  );
}

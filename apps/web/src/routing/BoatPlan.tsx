import type { BoatCruise, SeaRouteBrief, SeaRouteItem } from '@atlas/app-hooks';
import {
  CRUISE_KN_LIMITS,
  fmtClock,
  fmtDayClock,
  fmtDuration,
  fmtNm,
  fmtSetKnots,
  tr,
} from '@atlas/core';
import type { BoatLeg } from '@atlas/navigation';
import { useEffect, useState } from 'react';

/** Further off than this, a clock time alone does not say which day. */
const SAME_DAY_MS = 20 * 3_600_000;

/** One leg of a boat plan, on the line between its two points (docs/BOAT.md B11). */
export function BoatLegLine({ leg, sea }: { leg: BoatLeg; sea?: string | undefined }) {
  return (
    <p className="boat-leg" aria-label={tr('Leg to {to}', { to: leg.to })} role="group">
      <strong title={tr('True bearing to steer')}>{leg.bearing}</strong>
      <span>{leg.distance}</span>
      <span>{fmtDuration(leg.timeMs)}</span>
      {sea && <small>{sea}</small>}
    </p>
  );
}

/** More than this pushes the plan itself out of sight. */
const SHOWN = 3;

function SeaItem({ item }: { item: SeaRouteItem }) {
  return (
    <li data-level={item.level}>
      <details>
        <summary>
          <strong>{item.title}</strong>
          <span>{item.where}</span>
          {item.reason && <span>{item.reason}</span>}
        </summary>
        <p>{item.detail}</p>
      </details>
    </li>
  );
}

/** What the sea is like on the way, what to look out for, and what nobody could say. */
export function SeaOnTheWay({ sea }: { sea: SeaRouteBrief }) {
  const [all, setAll] = useState(false);
  const { loading, headline, items, clear, gaps } = sea;
  const hidden = all ? 0 : Math.max(0, items.length - SHOWN);
  return (
    <section className="boat-sea" aria-label={tr('On the way')}>
      <h3>{tr('On the way')}</h3>
      <p className="boat-sea-headline" role="status">
        {headline ?? (loading ? tr('Reading the forecast and the warnings…') : tr('No forecast'))}
      </p>
      {items.length > 0 && (
        <ul>
          {items.slice(0, items.length - hidden).map((item) => (
            <SeaItem key={item.id} item={item} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="boat-sea-more" onClick={() => setAll(true)}>
          {tr('Show {hidden} more', { hidden })}
        </button>
      )}
      {clear && <p>{tr('No warnings or notices found along it.')}</p>}
      {gaps.length > 0 && (
        <ul className="boat-sea-gaps" aria-label={tr('Not known')}>
          {gaps.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
      )}
      <p className="boat-sea-source">MET Norway · Kystverket · Kartverket</p>
    </section>
  );
}

/** The speed every time in the plan rests on, changed where the times are read. */
export function CruiseSpeed({ cruise }: { cruise: BoatCruise }) {
  const { kn, setKn } = cruise;
  const [draft, setDraft] = useState<string | null>(null);
  // Changed from elsewhere, or held to its limits: the field shows what is used.
  useEffect(() => setDraft(null), [kn]);
  const commit = () => {
    const typed = Number((draft ?? '').replace(',', '.'));
    if (draft?.trim() && Number.isFinite(typed)) setKn(typed);
    setDraft(null);
  };
  const step = (by: number) => setKn(Math.round((kn + by) * 2) / 2);
  return (
    <div className="boat-cruise" role="group" aria-label={tr('Cruising speed')}>
      <span>{tr('Cruising speed')}</span>
      <button
        type="button"
        aria-label={tr('Slower')}
        disabled={kn <= CRUISE_KN_LIMITS.min}
        onClick={() => step(-0.5)}
      >
        −
      </button>
      <label>
        <input
          inputMode="decimal"
          aria-label={tr('Cruising speed in knots')}
          value={draft ?? String(Math.round(kn * 10) / 10)}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
            else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              step(event.key === 'ArrowUp' ? 0.5 : -0.5);
            }
          }}
        />
        {tr('kn')}
      </label>
      <button
        type="button"
        aria-label={tr('Faster')}
        disabled={kn >= CRUISE_KN_LIMITS.max}
        onClick={() => step(0.5)}
      >
        +
      </button>
    </div>
  );
}

/** Totals: time first, as for every other plan, then miles and the clock. */
export function BoatTotals({
  distanceM,
  timeMs,
  cruiseKn,
}: {
  distanceM: number;
  timeMs: number;
  cruiseKn: number;
}) {
  const arrival = (timeMs > SAME_DAY_MS ? fmtDayClock : fmtClock)(Date.now() + timeMs);
  return (
    <>
      <strong className="route-summary-time">
        {fmtDuration(timeMs)} <span>{fmtNm(distanceM)}</span>
      </strong>
      <span className="route-summary-detail">
        {tr('Leave now, arrive {arrival} · at {setKnots}', {
          arrival,
          setKnots: fmtSetKnots(cruiseKn),
        })}
      </span>
    </>
  );
}

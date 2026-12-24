import { languageTag, tr } from '@atlas/core';
import {
  ELEMENT_STALE_DAYS,
  elementAgeDays,
  orbitalPeriodMinutes,
  predictPasses,
  skyGetsDark,
  subpointAt,
  type Observer,
  type SatelliteOmm,
  type SatellitePass,
  type SatelliteTrain,
} from '@atlas/satellites';
import { useEffect, useMemo, useState } from 'react';
import { PlaceArticle } from '../place/PlaceArticle.js';
import { useSatelliteContent } from './useSatelliteContent.js';

const SEARCH_HOURS = 72;
const PASS_LIMIT = 8;

const timeOnly = new Intl.DateTimeFormat(languageTag(), {
  hour: '2-digit',
  minute: '2-digit',
});
const dayAndTime = new Intl.DateTimeFormat(languageTag(), {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

function compass(degrees: number): string {
  return COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16]!;
}

function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} min`;
}

function passTime(pass: SatellitePass): string {
  return `${dayAndTime.format(new Date(pass.start))}–${timeOnly.format(new Date(pass.end))}`;
}

function groupLabel(element: SatelliteOmm, layerId: string): string {
  if (element.ATLAS_GROUP === 'stations') return tr('Space station');
  if (layerId === 'starlink') return tr('Starlink satellite');
  return tr('Naked-eye catalog');
}

function elementAgeLabel(ageDays: number): string {
  if (!Number.isFinite(ageDays)) return 'unknown';
  if (ageDays < 1 / 24) return tr('less than an hour');
  if (ageDays < 1) return `${Math.max(1, Math.round(ageDays * 24))} h`;
  return tr('{days} days', { days: ageDays.toFixed(ageDays < 10 ? 1 : 0) });
}

export interface SatellitePassCardProps {
  element: SatelliteOmm;
  layerId: string;
  observer: Observer;
  observerSource: 'map' | 'location';
  /**
   * Lifted out of this card because the map draws the same floor as a circle:
   * two copies of it would let the ring and the list disagree about what
   * counts as a sighting.
   */
  minElevationDeg: number;
  onMinElevationChange: (deg: number) => void;
  /** Whether the object is above the observer's horizon this second. */
  overhead: boolean | null;
  /** The batch this object is still flying in formation with, if any. */
  train: SatelliteTrain | null;
  locating: boolean;
  locationError: boolean;
  shifted?: boolean;
  onUseMapCenter: () => void;
  onUseMyLocation: () => void;
  onClose: () => void;
}

/**
 * One selected orbit and the practical answer: when to walk outside, where to
 * look, and whether the prediction is built on fresh enough elements.
 *
 * Prediction stays on-device with the map propagation. The card therefore
 * still works after the network disappears, and changing observer/elevation is
 * a local calculation rather than a request carrying the user's position.
 */
export function SatellitePassCard({
  element,
  layerId,
  observer,
  observerSource,
  minElevationDeg,
  onMinElevationChange,
  overhead,
  train,
  locating,
  locationError,
  shifted,
  onUseMapCenter,
  onUseMyLocation,
  onClose,
}: SatellitePassCardProps) {
  const [visibleOnly, setVisibleOnly] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now);

  // The live facts move with the dot. Passes are deliberately not keyed on
  // this tick: recomputing a 72-hour scan every second would turn a clock into
  // a battery drain, while a prediction that starts a few seconds earlier is
  // indistinguishable to a person looking up.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const prediction = useMemo(() => {
    const from = new Date();
    const passes = predictPasses(element, observer, {
      from,
      hours: SEARCH_HOURS,
      minElevationDeg,
      visibleOnly,
      limit: PASS_LIMIT,
    });
    const allPasses =
      visibleOnly && passes.length === 0
        ? predictPasses(element, observer, {
            from,
            hours: SEARCH_HOURS,
            minElevationDeg,
            visibleOnly: false,
            limit: 1,
          })
        : passes;
    return {
      passes,
      hasAnyPass: allPasses.length > 0,
      getsDark: skyGetsDark(observer, from, SEARCH_HOURS),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- every field `observer` has is listed; the object may be new on each render.
  }, [element, observer.lat, observer.lng, observer.altitudeM, visibleOnly, minElevationDeg]);

  const article = useSatelliteContent(element, observer);
  const fix = subpointAt(element, new Date(nowMs));
  const ageDays = elementAgeDays(element, nowMs);
  const stale = ageDays >= ELEMENT_STALE_DAYS;

  let emptyMessage = tr(
    'This orbit does not climb above {minElevationDeg}° here in the next 3 days.',
    { minElevationDeg },
  );
  if (visibleOnly && prediction.hasAnyPass) {
    emptyMessage = prediction.getsDark
      ? tr('It passes overhead, but is not sunlit against a dark sky in the next 3 days.')
      : tr('The sky does not get dark enough here in the next 3 days.');
  }

  return (
    <div
      className={`place-card satellite-card${shifted ? ' place-card-shifted' : ''}`}
      role="dialog"
      aria-label={tr('{name} passes', { name: element.OBJECT_NAME })}
      data-testid="satellite-pass-card"
    >
      <div className="place-card-head">
        <div className="place-card-titles">
          <strong>{element.OBJECT_NAME}</strong>
          <span className="place-card-sub">
            {groupLabel(element, layerId)} · NORAD {element.NORAD_CAT_ID}
          </span>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label={tr('Close')}>
          ✕
        </button>
      </div>

      {/* The one thing about a freshly launched object worth saying before its
        altitude and speed: it is not alone up there. The spacing is the part a
        person can act on — it says how long to keep watching after the first
        one crosses. Always under a minute, by the definition of a train. */}
      {train && (
        <p className="satellite-train">
          {tr(
            'Flying as a train — {count} objects from launch {launchId}, one every {spacingSeconds} s',
            {
              count: train.noradIds.length,
              launchId: train.launchId,
              spacingSeconds: Math.round(train.spacingSeconds),
            },
          )}
        </p>
      )}

      <dl className="satellite-facts">
        <div>
          <dt>{tr('Now')}</dt>
          <dd>
            {fix
              ? tr('{altitudeKm} km · {speedKmS} km/h', {
                  altitudeKm: Math.round(fix.altitudeKm),
                  speedKmS: Math.round(fix.speedKmS * 3600).toLocaleString(),
                })
              : tr('position unavailable')}
          </dd>
        </div>
        <div>
          <dt>{tr('Light')}</dt>
          <dd>{fix ? (fix.sunlit ? tr('Sunlit') : tr('In Earth’s shadow')) : tr('unavailable')}</dd>
        </div>
        <div>
          <dt>{tr('Orbit')}</dt>
          <dd>
            {tr('{orbitalPeriodMinutes} min', {
              orbitalPeriodMinutes: Math.round(orbitalPeriodMinutes(element)),
            })}
          </dd>
        </div>
        <div>
          <dt>{tr('Elements')}</dt>
          <dd className={stale ? 'satellite-stale' : undefined}>
            {tr('{elementAgeLabel} old', { elementAgeLabel: elementAgeLabel(ageDays) })}
            {stale ? tr(' · predictions may drift') : ''}
          </dd>
        </div>
      </dl>

      {/* What the object *is*, when Wikipedia says. Below the live facts, so
        its late arrival never moves them, and simply absent for the many
        objects with no article — or with no network. */}
      {article.content.map((item) => (
        <PlaceArticle key={item.url} article={item} />
      ))}

      <section className="satellite-observer" aria-label={tr('Observer location')}>
        <div>
          <strong>
            {tr('Passes over ')}
            {observerSource === 'location' ? tr('my location') : tr('map centre')}
          </strong>
          <code>
            {observer.lat.toFixed(4)}, {observer.lng.toFixed(4)}
          </code>
          {overhead !== null && (
            <p className={overhead ? 'satellite-overhead on' : 'satellite-overhead'} role="status">
              {overhead
                ? tr('Above your horizon now — over {minElevationDeg}° up', { minElevationDeg })
                : tr('Below your horizon — outside the circle on the map')}
            </p>
          )}
        </div>
        <div className="satellite-observer-actions">
          <button type="button" onClick={onUseMapCenter}>
            {tr('Map centre')}
          </button>
          <button type="button" onClick={onUseMyLocation} disabled={locating}>
            {locating ? tr('Locating…') : tr('My location')}
          </button>
        </div>
        {locationError && (
          <p role="status">
            {tr('Location was unavailable. The map-centre forecast is unchanged.')}
          </p>
        )}
      </section>

      <div className="satellite-pass-controls">
        <div role="group" aria-label={tr('Pass visibility')}>
          <button
            type="button"
            className={visibleOnly ? 'on' : ''}
            aria-pressed={visibleOnly}
            onClick={() => setVisibleOnly(true)}
          >
            {tr('Visible')}
          </button>
          <button
            type="button"
            className={!visibleOnly ? 'on' : ''}
            aria-pressed={!visibleOnly}
            onClick={() => setVisibleOnly(false)}
          >
            {tr('All')}
          </button>
        </div>
        <div role="group" aria-label={tr('Minimum elevation')}>
          {[10, 30].map((elevation) => (
            <button
              type="button"
              key={elevation}
              className={minElevationDeg === elevation ? 'on' : ''}
              aria-pressed={minElevationDeg === elevation}
              onClick={() => onMinElevationChange(elevation)}
            >
              {elevation}°+
            </button>
          ))}
        </div>
      </div>

      <div className="satellite-pass-heading">
        <strong>{visibleOnly ? tr('Visible passes') : tr('All passes')}</strong>
        <span>{tr('next 3 days')}</span>
      </div>
      {prediction.passes.length > 0 ? (
        <ol className="satellite-pass-list">
          {prediction.passes.map((pass) => (
            <li key={`${pass.noradId}/${pass.start}`}>
              <time dateTime={pass.start}>{passTime(pass)}</time>
              <span>
                {tr('{compass} → {compass2} · peaks {maxElevationDeg}° · {duration}', {
                  compass: compass(pass.startAzimuth),
                  compass2: compass(pass.endAzimuth),
                  maxElevationDeg: Math.round(pass.maxElevationDeg),
                  duration: duration(pass.durationSeconds),
                })}
              </span>
              <small>
                {pass.magnitude !== undefined
                  ? tr('{magnitude} mag · ', { magnitude: pass.magnitude.toFixed(1) })
                  : ''}
                {visibleOnly
                  ? tr('sunlit after dark')
                  : `${pass.sunlit ? tr('sunlit') : tr('in shadow')} · ${pass.darkSky ? tr('dark sky') : tr('daylight')}`}
              </small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="satellite-pass-empty">{emptyMessage}</p>
      )}
      <p className="satellite-pass-note">
        {tr(
          '“Visible” means the satellite is sunlit while your sky is darker than civil twilight. Clouds and local obstructions are not included.',
        )}
      </p>
    </div>
  );
}

import {
  dangerousWavesOnRoute,
  seaLegWeather,
  seaLegWords,
  seaRouteHeadline,
  seaRouteSamples,
  seaWeatherAt,
  type OceanForecast,
  type SeaRoutePlan,
  type WeatherForecast,
} from '@atlas/conditions';
import {
  fmtClock,
  fmtDayClock,
  fmtNm,
  noticePeriodWords,
  SEA_NOTICE_LABELS,
  seaNoticesGap,
  type LatLng,
  tr,
} from '@atlas/core';
import { noticesAlongRoute } from '@atlas/navigation';
import { useEffect, useMemo, useState } from 'react';

import { useSeaNotices, type SeaStore } from './useSeaNotices.js';

/** A stretch or a spot on the way to know about before leaving. */
export interface SeaRouteItem {
  id: string;
  level: 'warning' | 'info';
  title: string;
  /** Where on the way and when: "3.2 nm out, about 14:20 · 0.3 nm off the line". */
  where: string;
  /** Why it is listed, when the title does not say. */
  reason?: string;
  /** The publisher's text, for whoever opens it. */
  detail: string;
}

/** What a sea route will meet, worded for the planner's summary. Clients only draw it. */
export interface SeaRouteBrief {
  loading: boolean;
  /** "Wind up to 14 kn · waves up to 0.8 m"; null when nothing is forecast. */
  headline: string | null;
  /** The worst of each leg, by its place in the plan. */
  legs: readonly (string | undefined)[];
  /** Dangerous waves and notices: warnings first, each kind in the order the boat meets them. */
  items: readonly SeaRouteItem[];
  /** Everything was read and nothing was found. Only then may a client say so. */
  clear: boolean;
  /** What could not be found out, one line each. Always shown: without it an empty list lies. */
  gaps: readonly string[];
}

/** A departure "now" moves on; a forecast is hourly. */
const DEPART_STEP_MS = 10 * 60_000;
/** Further off than this, a clock time alone does not say which day. */
const SAME_DAY_MS = 20 * 3_600_000;
/** More texts than this are counted, not quoted. */
const QUOTED_UNPLACED = 2;

const NOTHING: SeaRouteBrief = {
  loading: false,
  headline: null,
  legs: [],
  items: [],
  clear: false,
  gaps: [],
};

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

interface Answers {
  key: string;
  weather: (WeatherForecast | null)[];
  ocean: (OceanForecast | null)[];
}

/** A feed that did not answer, a sea the model does not cover, and a gap on the way are three things. */
function missing(
  asked: readonly unknown[] | undefined,
  found: readonly unknown[],
  what: 'wind' | 'wave',
): string[] {
  if (!asked || !found.includes(null)) return [];
  if (asked.every((answer) => answer === null))
    return [
      what === 'wind'
        ? tr('The wind forecast could not be read')
        : tr('The wave forecast could not be read'),
    ];
  const all = found.every((v) => v === null);
  if (what === 'wind')
    return [
      all ? tr('No wind forecast for this route') : tr('No wind forecast for part of the route'),
    ];
  return [
    all ? tr('No wave forecast for this route') : tr('No wave forecast for part of the route'),
  ];
}

/** Null `stops` (no sea route) asks for nothing. */
export function useSeaRoute(
  origin: string,
  stops: readonly { pos: LatLng }[] | null,
  speedKn: number,
  departAt: number,
  store?: SeaStore,
): SeaRouteBrief {
  const depart = Math.floor(departAt / DEPART_STEP_MS) * DEPART_STEP_MS;
  const key =
    stops && stops.length >= 2 && speedKn > 0
      ? JSON.stringify([stops.map(({ pos }) => [pos.lat, pos.lng]), speedKn, depart])
      : '';
  const [answers, setAnswers] = useState<Answers | null>(null);
  const { notices, failed } = useSeaNotices(origin, key !== '', store);

  const plan = useMemo((): SeaRoutePlan | null => {
    if (!key) return null;
    const [at, kn, departs] = JSON.parse(key) as [[number, number][], number, number];
    return { points: at.map(([lat, lng]) => ({ lat, lng })), speedKn: kn, departAt: departs };
  }, [key]);

  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    // A route being dragged asks once it rests.
    const timer = setTimeout(() => {
      const places = seaRouteSamples(plan).map(
        (s) => `lat=${s.position.lat.toFixed(2)}&lon=${s.position.lng.toFixed(2)}`,
      );
      // One request per place, however many samples round to it.
      const each = <T>(path: string) => {
        const asked = new Map<string, Promise<T | null>>();
        return Promise.all(
          places.map((q) => {
            const known = asked.get(q) ?? getJson<T>(`${origin}${path}?${q}`);
            asked.set(q, known);
            return known;
          }),
        );
      };
      void Promise.all([
        each<WeatherForecast>('/api/weather'),
        each<OceanForecast>('/api/weather/ocean'),
      ]).then(([weather, ocean]) => {
        if (!cancelled) setAnswers({ key, weather, ocean });
      });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [origin, plan, key]);

  return useMemo(() => {
    if (!plan) return NOTHING;
    // The last answer was for another route: nothing of it may stand under this one.
    const known = answers?.key === key ? answers : null;
    const weather = known
      ? seaRouteSamples(plan).map((sample, i) =>
          seaWeatherAt(sample, known.weather[i], known.ocean[i]),
        )
      : [];
    const legs: string[] = [];
    if (known) for (const leg of seaLegWeather(plan, weather)) legs[leg.leg] = seaLegWords(leg);

    const now = plan.departAt;
    const about = (at: number) => (at - now > SAME_DAY_MS ? fmtDayClock : fmtClock)(at);
    const passed = (distanceM: number, at: number | undefined) =>
      distanceM < 100 ? tr('At the start') : at ? tr('{distance} out, about {time}', { distance: fmtNm(distanceM), time: about(at) }) : tr('{distance} out', { distance: fmtNm(distanceM) }); // prettier-ignore
    const waves = known ? dangerousWavesOnRoute(plan, weather) : [];
    const items: SeaRouteItem[] = [
      ...waves.map(({ area, forecast, title, reason, at, distanceM }): SeaRouteItem => ({
        id: `waves-${area.id}`,
        level: forecast === 'match' ? 'warning' : 'info',
        title,
        where: passed(distanceM, at),
        reason,
        detail: tr('{text}\n\nKartverket, dangerous waves', { text: area.text }),
      })),
      ...(notices ? noticesAlongRoute(plan.points, notices.notices, plan) : []).map(
        ({ notice, distanceM, offM, at }): SeaRouteItem => ({
          id: notice.id,
          level: notice.kind === 'warning' || notice.kind === 'firing' ? 'warning' : 'info',
          title: notice.title,
          where: [
            passed(distanceM, at),
            offM < 50 ? tr('on the line') : tr('{nm} off the line', { nm: fmtNm(offM) }),
          ].join(' · '),
          detail: [
            [SEA_NOTICE_LABELS[notice.kind], noticePeriodWords(notice, now)]
              .filter(Boolean)
              .join('. '),
            notice.text,
            notice.ref,
          ]
            .filter(Boolean)
            .join('\n\n'),
        }),
      ),
    ];
    const unplaced = notices?.unplaced ?? [];
    const noticesGap = notices && seaNoticesGap(notices.sources, Date.now());
    return {
      loading: known === null || (notices === null && !failed),
      headline: seaRouteHeadline(weather),
      legs,
      items: [
        ...items.filter((i) => i.level === 'warning'),
        ...items.filter((i) => i.level === 'info'),
      ],
      clear: known !== null && notices !== null && !noticesGap && items.length === 0,
      gaps: [
        ...missing(
          known?.weather,
          weather.map((w) => w.wind),
          'wind',
        ),
        ...missing(
          known?.ocean,
          weather.map((w) => w.waves),
          'wave',
        ),
        ...(notices === null && failed ? [tr('Notices and warnings could not be read')] : []),
        ...(noticesGap ? [noticesGap] : []),
        ...(unplaced.length > QUOTED_UNPLACED
          ? [
              tr('{count} warnings in force name no position, so they are not listed', {
                count: unplaced.length,
              }),
            ]
          : unplaced.map((text) => tr('A warning in force names no position: “{text}”', { text }))),
      ],
    };
  }, [plan, key, answers, notices, failed]);
}

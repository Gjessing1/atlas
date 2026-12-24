/**
 * Tiny display helpers shared by the web panel and the Android sheet — pure
 * data mapping, no platform APIs.
 */

import { fmtClock, tr } from '@atlas/core';

import type { SunDay } from './sun.js';

/** met.no symbol_code base → a weather emoji (variant suffixes like `_day` are ignored). */
const SYMBOL_EMOJI: Record<string, string> = {
  clearsky: '☀️',
  fair: '🌤️',
  partlycloudy: '⛅',
  cloudy: '☁️',
  fog: '🌫️',
  lightrain: '🌦️',
  lightrainshowers: '🌦️',
  rain: '🌧️',
  rainshowers: '🌧️',
  heavyrain: '🌧️',
  heavyrainshowers: '🌧️',
  sleet: '🌨️',
  sleetshowers: '🌨️',
  lightsleet: '🌨️',
  lightsleetshowers: '🌨️',
  heavysleet: '🌨️',
  heavysleetshowers: '🌨️',
  snow: '❄️',
  snowshowers: '❄️',
  lightsnow: '❄️',
  lightsnowshowers: '❄️',
  heavysnow: '❄️',
  heavysnowshowers: '❄️',
};

/** Weather emoji for a met.no `symbol_code` ('' or unknown → a neutral thermometer). */
export function symbolEmoji(symbol: string): string {
  const base = symbol.split('_')[0] ?? '';
  if (SYMBOL_EMOJI[base]) return SYMBOL_EMOJI[base];
  // Any thunder variant (rainandthunder, lightssleetandthunder, …) gets the storm cloud.
  if (base.includes('thunder')) return '⛈️';
  return '🌡️';
}

// Arrows point the way the wind BLOWS (i.e. FROM-direction + 180°), the yr.no
// convention: a north wind (FROM 0°) blows south, so it reads as ↓.
const WIND_ARROWS = ['↓', '↙', '←', '↖', '↑', '↗', '→', '↘'] as const;

/**
 * A single arrow glyph for a wind `FROM` bearing, pointing where the wind is
 * going. Snapped to the nearest of eight directions — enough to read a table
 * cell at a glance without a rotated icon.
 */
export function windArrow(windFromDir: number): string {
  const idx = Math.round((((windFromDir % 360) + 360) % 360) / 45) % 8;
  return WIND_ARROWS[idx]!;
}

/** The day's light as a place card lays it out: a headline and what explains it. */
export interface SunDayFacts {
  /** How long the day is ("5 h 56 min"), or the polar case that replaces it. */
  value: string;
  /** Clock times, on every day the sun crosses the horizon. */
  sunrise?: string;
  sunset?: string;
  /** What is happening instead, on a day it does not. */
  note?: string;
}

/**
 * Sunrise, sunset and day length, or what is happening instead when the sun does
 * not cross the horizon at all. Null when there is nothing to say, so a card can
 * skip the row entirely.
 *
 * Both polar branches still check `dawn`/`dusk` rather than assuming twilight
 * exists. It does at Tromsø in December — the sun reaches about -3° at noon, so
 * there are usable hours — but not far enough north (Svalbard, deep winter),
 * where the sun stays below -6° all day and there is no twilight to name.
 */
export function sunDayFacts(sun: SunDay): SunDayFacts | null {
  if (sun.polar === 'day')
    return { value: tr('Midnight sun'), note: tr('The sun stays up all day') };
  if (sun.polar === 'night') {
    return {
      value: tr('Polar night'),
      note:
        sun.dawn && sun.dusk
          ? tr('Twilight {clock}–{clock2}', {
              clock: fmtClock(sun.dawn.valueOf()),
              clock2: fmtClock(sun.dusk.valueOf()),
            })
          : tr('No daylight or twilight'),
    };
  }
  if (!sun.sunrise || !sun.sunset) return null;
  // Rounded before it is split, or 5 h 59.7 min would read "5 h 60 min".
  const minutes = Math.round(sun.daylightMs / 60_000);
  return {
    value: tr('{minutes} h {minutes2} min', {
      minutes: Math.floor(minutes / 60),
      minutes2: minutes % 60,
    }),
    sunrise: fmtClock(sun.sunrise.valueOf()),
    sunset: fmtClock(sun.sunset.valueOf()),
  };
}

/**
 * What a sea light does, in words. The register writes a light the way a chart
 * prints it ("Oc (2) WRG 8s"); somebody looking at one at night needs "goes dark
 * twice every 8 s". Pure text work, no source is asked.
 */

import { tr } from '../i18n/index.js';

export type LightColor = 'W' | 'R' | 'G' | 'Y';

const COLOR_WORDS: Readonly<Record<LightColor, string>> = {
  W: tr('white'),
  R: tr('red'),
  G: tr('green'),
  Y: tr('yellow'),
};

/** The hues a chart uses, dark enough to read on white and on water. */
export const LIGHT_COLOR_HEX: Readonly<Record<LightColor, string>> = {
  W: '#f5c518',
  R: '#d7263d',
  G: '#14914b',
  Y: '#e08a00',
};

export function lightColorWord(color: LightColor): string {
  return COLOR_WORDS[color];
}

const NUMBERS = [
  '',
  tr('one'),
  tr('two'),
  tr('three'),
  tr('four'),
  tr('five'),
  tr('six'),
  tr('seven'),
  tr('eight'),
  tr('nine'),
];
const times = (n: number) =>
  n === 1 ? tr('once') : n === 2 ? tr('twice') : tr('{count} times', { count: NUMBERS[n] ?? n });
const plural = (n: number, one: string, many: string) =>
  `${NUMBERS[n] ?? n} ${n === 1 ? one : many}`;

export interface LightCharacter {
  /** As a chart prints it: "Oc(2) WRG 8s". */
  chart: string;
  /** The rhythm in words: "Occulting: goes dark twice every 8 s". */
  words: string;
  colors: LightColor[];
}

/**
 * Reads the register's `karakter`. Null when it holds no rhythm ("Udefinert"),
 * or one this does not know: a light described wrongly is worse than one quoted.
 */
export function lightCharacter(raw: string | null | undefined): LightCharacter | null {
  const text = (raw ?? '')
    .replace(/\blys\b/gi, ' ')
    .replace(/^\s*Fast\b/i, 'F')
    .replace(',', '.')
    .replace(/\s+/g, ' ')
    .trim();
  const m =
    /^(FFl|LFl|VQ|Iso|Mo|Oc|Fl|F|Q)\s*(?:\((\w+)\))?\s*([WRGY]{1,4})?\s*(LFl)?\s*(?:([\d.]+)\s*s)?$/i.exec(
      text,
    );
  if (!m) return null;
  const rhythm = m[1]!;
  const group = m[2];
  const colors = [...new Set((m[3] ?? '').toUpperCase())] as LightColor[];
  const long = Boolean(m[4]);
  const period = m[5] ? `${Number(m[5])} s` : null;
  const n = group && /^\d+$/.test(group) ? Number(group) : 1;
  const every = period ? tr(' every {period}', { period }) : '';
  const words = ((): string => {
    switch (rhythm.toLowerCase()) {
      case 'f':
        return tr('Steady, does not blink');
      case 'oc':
        return tr('Occulting: mostly on, goes dark {times}{every}', { times: times(n), every });
      case 'iso':
        return tr('Isophase: on and off for equal time{every}', { every });
      case 'fl':
        return tr('Flashing: {flashes}{every}', {
          flashes: plural(n, tr('flash'), tr('flashes')),
          every,
        });
      case 'lfl':
        return tr('Long flash{every}', { every });
      case 'ffl':
        return tr('Steady, with {flashes}{every}', {
          flashes: plural(n, tr('brighter flash'), tr('brighter flashes')),
          every,
        });
      case 'mo':
        return tr('Flashes the Morse letter {letter}{every}', {
          letter: group?.toUpperCase() ?? '',
          every,
        }).trim();
      default: {
        const veryQuick = rhythm.toLowerCase() === 'vq';
        if (!group) {
          return veryQuick
            ? tr('Very quick: flashes about twice a second')
            : tr('Quick: flashes about once a second');
        }
        return (
          (veryQuick ? tr('{n} very quick flashes', { n }) : tr('{n} quick flashes', { n })) +
          (long ? tr(', then a long one,') : '') +
          every
        );
      }
    }
  })();
  const chart =
    rhythm + (group ? `(${group})` : '') + (long ? '+LFl' : '') + tail(colors.join(''), period);
  return { chart, words, colors };
}

function tail(colors: string, period: string | null): string {
  return (colors ? ` ${colors}` : '') + (period ? ` ${period.replace(' ', '')}` : '');
}

/** One colour of a sector light, in bearings **from the boat to the light**, clockwise. */
export interface LightSector {
  color: LightColor;
  from: number;
  to: number;
}

const deg3 = (deg: number) => `${String(Math.round(deg) % 360).padStart(3, '0')}°`;

/** "White 336–022°, red 022–034°": the bearings at which each colour is seen. */
export function sectorWords(sectors: readonly LightSector[]): string {
  const byColor = new Map<LightColor, string[]>();
  for (const s of sectors) {
    byColor.set(s.color, [
      ...(byColor.get(s.color) ?? []),
      `${deg3(s.from).slice(0, 3)}–${deg3(s.to)}`,
    ]);
  }
  return (['W', 'G', 'R', 'Y'] as const)
    .filter((color) => byColor.has(color))
    .map((color) => `${COLOR_WORDS[color]} ${byColor.get(color)!.join(', ')}`)
    .join(' · ')
    .replace(/^./, (c) => c.toUpperCase());
}

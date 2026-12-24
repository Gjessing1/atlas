/**
 * What a sea light does, in words. The register writes a light the way a chart
 * prints it ("Oc (2) WRG 8s"); somebody looking at one at night needs "goes dark
 * twice every 8 s". Pure text work, no source is asked.
 */

export type LightColor = 'W' | 'R' | 'G' | 'Y';

const COLOR_WORDS: Readonly<Record<LightColor, string>> = {
  W: 'white',
  R: 'red',
  G: 'green',
  Y: 'yellow',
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

const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${NUMBERS[n] ?? n} times`);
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
  const every = period ? ` every ${period}` : '';
  const words = ((): string => {
    switch (rhythm.toLowerCase()) {
      case 'f':
        return 'Steady, does not blink';
      case 'oc':
        return `Occulting: mostly on, goes dark ${times(n)}${every}`;
      case 'iso':
        return `Isophase: on and off for equal time${every}`;
      case 'fl':
        return `Flashing: ${plural(n, 'flash', 'flashes')}${every}`;
      case 'lfl':
        return `Long flash${every}`;
      case 'ffl':
        return `Steady, with ${plural(n, 'brighter flash', 'brighter flashes')}${every}`;
      case 'mo':
        return `Flashes the Morse letter ${group?.toUpperCase() ?? ''}${every}`.trim();
      default: {
        const pace = rhythm.toLowerCase() === 'vq' ? 'very quick' : 'quick';
        if (!group) {
          return pace === 'quick'
            ? 'Quick: flashes about once a second'
            : 'Very quick: flashes about twice a second';
        }
        return `${n} ${pace} flashes${long ? ', then a long one,' : ''}${every}`;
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

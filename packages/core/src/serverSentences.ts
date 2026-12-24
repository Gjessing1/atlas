import { getLanguage, tr, trData } from './i18n/index.js';

/** Colour words said one by one, the figures between them left alone. */
const words = (text?: string): string =>
  sentenceCase(
    text!,
    text!.toLowerCase().replace(/[a-z]{3,}/g, (word) => trData(word)),
  );

/** `said`, with a capital where `source` has one. */
const sentenceCase = (source: string, said: string): string =>
  /^[A-Z]/.test(source) ? said.replace(/^./, (letter) => letter.toUpperCase()) : said;

/**
 * Sentences the server puts together for a tapped place, one language for every client. The app
 * takes them apart again by pattern and says them in its own language.
 */
const SENTENCES: readonly [RegExp, (...parts: string[]) => string][] = [
  [/^Rising until (\d\d:\d\d)$/, (time) => tr('Rising until {time}', { time })],
  [/^Falling until (\d\d:\d\d)$/, (time) => tr('Falling until {time}', { time })],
  [
    /^Above chart datum, predicted from (.+)$/,
    (station) => tr('Above chart datum, predicted from {station}', { station }),
  ],
  [
    /^Arrow towards (\d{3})°, the navigable side$/,
    (bearing) => tr('Arrow towards {bearing}°, the navigable side', { bearing }),
  ],
  // A mark's colours ("red–white") and a light's reach by colour ("White 5 nm, green 4 nm").
  [
    /^((?:white|red|green|yellow|black|orange|blue)(?:–(?:white|red|green|yellow|black|orange|blue))*)$/,
    words,
  ],
  [/^((?:white|red|green|yellow) [\d.]+ nm(?:, (?:red|green|yellow) [\d.]+ nm)*)$/i, words],
  [/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d\d:\d\d · .+)$/, (day, rest) => `${trData(day!)} ${rest}`],
];

/** A register's name for a road surface (`slushOnRoad`) in words: "slush on road". */
export function roadConditionWords(condition: string): string {
  const words = condition.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return trData(`${words}||road`).replace('||road', '');
}

/** A text from the server in the interface language; one nobody knows is left as it came. */
export function serverText(text: string): string {
  if (getLanguage() === 'en') return text;
  for (const [pattern, say] of SENTENCES) {
    const found = pattern.exec(text);
    if (found) return say(...found.slice(1));
  }
  return trData(text);
}

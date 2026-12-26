import type { LakeFish } from '@atlas/potential';
import { LAKE_FISH_TABLE } from './lakeFish.generated.js';

/** One entry of the table: `+1996s-2019`, as `scripts/build-lake-fish.py` writes it. */
export function parseLakeFish(entry: string): LakeFish | null {
  const match = /^([+x-])(\d{4})(s?)(?:-(\d{4}))?$/.exec(entry);
  if (!match) return null;
  return {
    status: match[1] === '+' ? 'found' : match[1] === 'x' ? 'lost' : 'not-mentioned',
    year: Number(match[2]),
    ...(match[3] ? { stocked: true } : {}),
    ...(match[4] ? { notMentioned: Number(match[4]) } : {}),
  };
}

let table: Map<number, string> | null = null;

/** What the fish surveys say about a species in one lake of the register, or null when it was never asked. */
export function surveyedFish(vatnlnr: number | null, species: string): LakeFish | null {
  if (vatnlnr === null) return null;
  table ??= new Map(
    LAKE_FISH_TABLE.trim()
      .split('\n')
      .map((line) => {
        const space = line.indexOf(' ');
        return [Number(line.slice(0, space)), line.slice(space + 1)] as const;
      }),
  );
  const entry = table
    .get(vatnlnr)
    ?.split(' ')
    .find((item) => /^[a-z]+/.exec(item)?.[0] === species);
  return entry ? parseLakeFish(entry.slice(species.length)) : null;
}

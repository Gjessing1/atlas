import type { SkarvSpecies } from './species.js';

/**
 * What the law says about hunting skarv, kept apart from the habitat rows: a season is not habitat,
 * and this table goes out of date on a known day.
 *
 * Sources, read 2026-12-24: forskrift 2022-01-21-128 om jakt- og fangsttider § 2 (as amended by
 * forskrift 2026-06-26-1379 and -1380) and viltressursloven (lov 2025-06-20-102) §§ 29, 33 and 34.
 */
export const SKARV_SEASON_URL = 'https://lovdata.no/forskrift/2022-01-21-128';
export const SKARV_ACT_URL = 'https://lovdata.no/lov/2025-06-20-102';

/** The regulation runs to and including 31 March 2028. Norway is on summer time by then. */
export const SKARV_RULES_END = Date.UTC(2028, 2, 31, 22);

/** County numbers, the first two digits of a kommune number. */
const SOUTH = new Set(['03', '31', '32', '33', '39', '40', '42']);
const NORTH = new Set(['11', '46', '15', '50', '18', '55', '56']);
const TROENDELAG = '50';
const TOPPSKARV = new Set([TROENDELAG, '18', '55', '56']);

export interface SkarvRule {
  /** False where the species has no open season at all. */
  readonly open: boolean;
  readonly text: string;
}

const YOUNG_ONLY =
  'At sea only young storskarv with a white belly may be shot. Dark adults are protected';

/**
 * The season for one kommune, or null where the regulation has none to give: outside Norway, in a
 * county without coast, or after the regulation has run out.
 */
export function skarvRule(
  species: Pick<SkarvSpecies, 'id'>,
  kommuneNumber: string | null,
  now: number,
): SkarvRule | null {
  const county = kommuneNumber?.slice(0, 2) ?? '';
  if (now >= SKARV_RULES_END || !(SOUTH.has(county) || NORTH.has(county))) return null;
  if (species.id === 'storskarv') {
    const season = SOUTH.has(county) ? '10 September to 9 November' : '1 October to 30 November';
    const alike = TOPPSKARV.has(county)
      ? ''
      : ' Toppskarv looks much the same and is protected here.';
    return { open: true, text: `${YOUNG_ONLY}. Season here: ${season}.${alike}` };
  }
  if (!TOPPSKARV.has(county)) {
    return {
      open: false,
      text: 'Toppskarv is protected here. It may be hunted only in Finnmark, Troms, Nordland and Trøndelag north of Trondheimsfjorden.',
    };
  }
  return {
    open: true,
    text:
      'Toppskarv season here: 1 October to 30 November' +
      (county === TROENDELAG
        ? ', only north of Trondheimsfjorden. South of the fjord it is protected.'
        : '.'),
  };
}

export const SKARV_RULES_ENDED =
  'The hunting seasons Atlas knows ran out on 31 March 2028. Check the new ones before you hunt.';

/** Who may hunt where, and the boat rule. */
export const SKARV_ACCESS_NOTE =
  'The sea beyond the waterline is open to everyone with a hunting licence. On land, islets and skerries that stay dry the landowner decides. ' +
  'No boat with an engine may be used for hunting within 2 km of land, islets or skerries; the exception is fetching a shot bird, at 5 knots or less.';

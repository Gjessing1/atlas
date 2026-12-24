/**
 * Time-dependent Norwegian speed limits (NVDB type 721 `Fartsgrense, variabel`):
 * winter and summer limits, school-hours limits and `Miljøfartsgrense`.
 *
 * The register's structured window cannot simply be applied. Measured on all
 * 57 objects on 2026-11-23: some windows exist only in free text ("til 2.
 * påskedag"), some notes contradict the fields (09–19 against "kl. 10–18"),
 * school limits carry no term dates, and the Tromsøysund tunnel's 60 applies
 * only when its signs are lit for an incident. So Atlas shows a limit only when
 * it is sure of it. Where a rule may or may not be in force the roundel is left
 * empty and the driver reads the road signs: one clear sign or none, because a
 * second value to interpret is a distraction at speed.
 */

export type VariableSpeedKind = 'school' | 'environment' | 'summer' | 'winter';

/** One time-dependent limit, with the register's window fields as published. */
export interface VariableSpeedRule {
  limitKph: number;
  kind: VariableSpeedKind;
  /** `MM-DD`, inclusive. A range may wrap the new year. */
  dateFrom?: string;
  dateTo?: string;
  /** `HH:MM`, Norwegian local time. */
  timeFrom?: string;
  timeTo?: string;
  /** NVDB's weekday text (`Hverdager`, `Hverdager u/ lørdag`, …). */
  weekdays?: string;
  /** NVDB's free-text remark, which sometimes holds the real window. */
  note?: string;
}

/**
 * - `active`: the published window is complete and says this limit applies now.
 * - `inactive`: outside the window, so the ordinary limit applies.
 * - `unsure`: it may apply now, and the data or a roadside sign decides.
 */
export type VariableLimitStatus = 'active' | 'inactive' | 'unsure';

export interface OsloClock {
  date: string;
  time: string;
  weekday: string;
}

let osloFormat: Intl.DateTimeFormat | null = null;

/** The wall clock in Norway, whatever zone the device happens to be set to. */
export function osloClock(atMs: number): OsloClock {
  osloFormat ??= new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo',
    weekday: 'short',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const part: Record<string, string> = {};
  for (const { type, value } of osloFormat.formatToParts(new Date(atMs))) part[type] = value;
  return {
    date: `${part['month']}-${part['day']}`,
    time: `${part['hour']}:${part['minute']}`,
    weekday: part['weekday'] ?? '',
  };
}

const isDate = (value: string | undefined): value is string =>
  typeof value === 'string' && /^\d{2}-\d{2}$/.test(value);
const isTime = (value: string | undefined): value is string =>
  typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);

/** Inclusive `MM-DD` range test that handles a window across the new year. */
function inDateRange(date: string, from: string, to: string): boolean {
  return from <= to ? date >= from && date <= to : date >= from || date <= to;
}

/** `to` is exclusive, except 23:59, which the register uses to mean end of day. */
function inTimeRange(time: string, from: string, to: string): boolean {
  const beforeEnd = to === '23:59' || time < to;
  return from < to ? time >= from && beforeEnd : time >= from || beforeEnd;
}

// The weekday codes `osloClock` returns, never shown and so never translated.
// In Norwegian traffic regulation `hverdager` includes Saturday, which is why
// the register has a separate value for Monday to Friday.
const WEEKDAYS: Record<string, readonly string[]> = {
  hverdager: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  'hverdager u/ lørdag': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  'lørdag og søndag': ['Sat', 'Sun'],
  mandag: ['Mon'],
  tirsdag: ['Tue'],
  onsdag: ['Wed'],
  torsdag: ['Thu'],
  fredag: ['Fri'],
  lørdag: ['Sat'],
  søndag: ['Sun'],
};

// Remarks that move or limit the window in a way the date fields do not show.
const MOVABLE_WINDOW = /påske|vinterferie|midlertidig|gjelder for \d{4}|for åra/i;
const SIGN_OPERATED = /ved\s+hend|kan\s+man\s+endre/i;
const NOTE_HOURS = /(?:kl\.?\s*|fra\s+(?:kl\.?\s*)?)(\d{1,2})(?::\d{2})?\s*(?:-|til)\s*(\d{1,2})/i;

/** The widest period a seasonal limit with no published dates could run. */
function seasonOf(rule: VariableSpeedRule): readonly [string, string] | null {
  if (rule.kind === 'winter' || /påske/i.test(rule.note ?? '')) return ['11-01', '05-15'];
  if (rule.kind === 'summer') return ['05-01', '09-30'];
  return null;
}

/** Whether a remark's hours disagree with the structured time fields. */
function noteContradictsTime(rule: VariableSpeedRule): boolean {
  const match = NOTE_HOURS.exec(rule.note ?? '');
  if (!match) return false;
  if (!isTime(rule.timeFrom) || !isTime(rule.timeTo)) return true;
  return (
    Number(match[1]) !== Number(rule.timeFrom.slice(0, 2)) ||
    Number(match[2]) !== Number(rule.timeTo.slice(0, 2))
  );
}

/** Whether a rule applies at `atMs`, as far as the published data can say. */
export function variableLimitStatus(rule: VariableSpeedRule, atMs: number): VariableLimitStatus {
  const note = rule.note ?? '';
  if (SIGN_OPERATED.test(note)) return 'unsure';

  const now = osloClock(atMs);
  let certain = rule.kind !== 'school' && !MOVABLE_WINDOW.test(note);
  if (noteContradictsTime(rule)) certain = false;

  const hasDates = isDate(rule.dateFrom) && isDate(rule.dateTo);
  const hasTimes = isTime(rule.timeFrom) && isTime(rule.timeTo);
  if (hasDates) {
    if (!inDateRange(now.date, rule.dateFrom!, rule.dateTo!)) return 'inactive';
  } else {
    const season = seasonOf(rule);
    if (season && !inDateRange(now.date, season[0], season[1])) return 'inactive';
    if (season || (!hasTimes && !rule.weekdays)) certain = false;
  }

  if (rule.weekdays) {
    const days = WEEKDAYS[rule.weekdays.trim().toLowerCase()];
    if (!days) certain = false;
    else if (!days.includes(now.weekday)) return 'inactive';
  }

  if (hasTimes && rule.timeFrom !== rule.timeTo) {
    if (!inTimeRange(now.time, rule.timeFrom!, rule.timeTo!)) return 'inactive';
  } else if (rule.timeFrom || rule.timeTo) {
    // A half-filled or zero-length window ("12:00–12:00") says nothing usable.
    certain = false;
  }
  return certain ? 'active' : 'unsure';
}

/**
 * The limit to show, or null when Atlas is not sure which one is in force. Null
 * renders as no roundel, which sends the driver to the road signs. A rule that
 * might apply but would not change the number leaves the limit standing.
 */
export function resolveSpeedLimit(
  baseKph: number | null | undefined,
  rules: readonly VariableSpeedRule[] | null | undefined,
  atMs: number,
): number | null {
  const base = baseKph ?? null;
  if (!rules || rules.length === 0) return base;

  const active: number[] = [];
  const unsure: number[] = [];
  for (const rule of rules) {
    const status = variableLimitStatus(rule, atMs);
    if (status === 'active') active.push(rule.limitKph);
    else if (status === 'unsure') unsure.push(rule.limitKph);
  }
  const current = active.length > 0 ? Math.min(...active) : base;
  return unsure.some((limit) => limit !== current) ? null : current;
}

const KINDS: Record<string, VariableSpeedKind> = {
  school: 'school',
  environment: 'environment',
  summer: 'summer',
  winter: 'winter',
};

/** A stored `variable_speed_segment` row as a rule, or null when malformed. */
export function variableRuleFromRow(row: {
  limitKph: unknown;
  kind: unknown;
  dateFrom?: unknown;
  dateTo?: unknown;
  timeFrom?: unknown;
  timeTo?: unknown;
  weekdays?: unknown;
  note?: unknown;
}): VariableSpeedRule | null {
  const kind = typeof row.kind === 'string' ? KINDS[row.kind] : undefined;
  if (!kind || typeof row.limitKph !== 'number' || row.limitKph <= 0) return null;
  const rule: VariableSpeedRule = { limitKph: row.limitKph, kind };
  if (typeof row.dateFrom === 'string' && row.dateFrom) rule.dateFrom = row.dateFrom;
  if (typeof row.dateTo === 'string' && row.dateTo) rule.dateTo = row.dateTo;
  if (typeof row.timeFrom === 'string' && row.timeFrom) rule.timeFrom = row.timeFrom;
  if (typeof row.timeTo === 'string' && row.timeTo) rule.timeTo = row.timeTo;
  if (typeof row.weekdays === 'string' && row.weekdays) rule.weekdays = row.weekdays;
  if (typeof row.note === 'string' && row.note) rule.note = row.note;
  return rule;
}

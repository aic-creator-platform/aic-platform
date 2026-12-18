/* AIC Creator Platform: date ranges for every screen. Presets, a custom range and "Compare to". Pure, so the server
   and the client agree.

   Dates are ISO strings ("2026-11-03"), worked out in UTC so no time zone moves a day. The ranges end yesterday, the
   last day with figures (rangeToday()); the 30-day series every screen gets runs from windowStart() to it. Both are
   read from the clock on each call, so a long-running server never keeps an old date. */
import { MONTHS } from '@/lib/format';

export type PresetKey = 'last7' | 'last14' | 'last30' | 'thisMonth' | 'lastMonth' | 'lastQuarter' | 'custom';
export type CompareMode = 'previous' | 'lastMonth' | 'none';

export type Span = { start: string; end: string };

export type DateRange = Span & {
  key: PresetKey;
  /** "Last 30 days", "Last month", "Custom range" */
  label: string;
  /** the number of days in the range */
  days: number;
  /** "Nov 3 to Dec 2" (the year only when it isn't this year) */
  dates: string;
};

/** the first day the platform has figures for (its first creator cohort joined in August 2026) */
export const FIRST_DAY = '2026-08-01';

const DAY = 864e5;
const toTime = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const fromTime = (t: number) => new Date(t).toISOString().slice(0, 10);

/** the calendar's today (UTC), for marking it */
export function calendarToday(): string {
  return new Date().toISOString().slice(0, 10);
}
/** the last day ranges reach: yesterday, the newest day with figures (the end of the 30-day series) */
export function rangeToday(): string {
  return addDays(calendarToday(), -1);
}
/** the first day of the 30-day series */
export function windowStart(): string {
  return addDays(rangeToday(), -29);
}

export function addDays(iso: string, n: number): string {
  return fromTime(toTime(iso) + n * DAY);
}

/** whole days from a to b (b - a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((toTime(b) - toTime(a)) / DAY);
}

export function isoOf(y: number, m0: number, d: number): string {
  return fromTime(Date.UTC(y, m0, d));
}

export function daysInMonth(y: number, m0: number): number {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}

/** "Nov 3", or "Nov 3, 2025" when the year differs from today's */
export function shortDate(iso: string, withYear = iso.slice(0, 4) !== rangeToday().slice(0, 4)): string {
  const s = MONTHS[+iso.slice(5, 7) - 1] + ' ' + +iso.slice(8, 10);
  return withYear ? s + ', ' + iso.slice(0, 4) : s;
}

/** "Nov 3 to Dec 2"; one day reads as one date */
export function spanText(s: Span): string {
  return s.start === s.end ? shortDate(s.start) : shortDate(s.start) + ' to ' + shortDate(s.end);
}

export const PRESET_LABEL: Record<PresetKey, string> = {
  last7: 'Last 7 days',
  last14: 'Last 14 days',
  last30: 'Last 30 days',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  lastQuarter: 'Last quarter',
  custom: 'Custom range',
};

export const PRESET_KEYS: Exclude<PresetKey, 'custom'>[] = [
  'last7',
  'last14',
  'last30',
  'thisMonth',
  'lastMonth',
  'lastQuarter',
];

function make(key: PresetKey, s: Span): DateRange {
  return { key, label: PRESET_LABEL[key], ...s, days: daysBetween(s.start, s.end) + 1, dates: spanText(s) };
}

export function presetSpan(key: Exclude<PresetKey, 'custom'>, today = rangeToday()): Span {
  const y = +today.slice(0, 4);
  const m = +today.slice(5, 7) - 1;
  switch (key) {
    case 'last7':
      return { start: addDays(today, -6), end: today };
    case 'last14':
      return { start: addDays(today, -13), end: today };
    case 'last30':
      return { start: addDays(today, -29), end: today };
    case 'thisMonth':
      return { start: isoOf(y, m, 1), end: today };
    case 'lastMonth':
      return { start: isoOf(y, m - 1, 1), end: isoOf(y, m, 0) };
    case 'lastQuarter': {
      const q = Math.floor(m / 3);
      return { start: isoOf(y, (q - 1) * 3, 1), end: isoOf(y, q * 3, 0) };
    }
  }
}

export function presetRange(key: Exclude<PresetKey, 'custom'>, today = rangeToday()): DateRange {
  return make(key, presetSpan(key, today));
}

export function customRange(a: string, b: string): DateRange {
  return make('custom', a <= b ? { start: a, end: b } : { start: b, end: a });
}

export function rangePresets(): DateRange[] {
  return PRESET_KEYS.map((k) => presetRange(k));
}

/** the comparison span for a range, or null for "none" */
export function compareSpan(r: Span, mode: CompareMode): Span | null {
  if (mode === 'none') return null;
  if (mode === 'previous') {
    const n = daysBetween(r.start, r.end) + 1;
    return { start: addDays(r.start, -n), end: addDays(r.start, -1) };
  }
  /* the same dates one month earlier, kept inside that month's length (Mar 31 to Feb 28) */
  const back = (iso: string) => {
    const y = +iso.slice(0, 4);
    const m = +iso.slice(5, 7) - 1;
    const d = +iso.slice(8, 10);
    return isoOf(y, m - 1, Math.min(d, daysInMonth(y, m - 1)));
  };
  return { start: back(r.start), end: back(r.end) };
}

export const COMPARE_LABEL: Record<CompareMode, string> = {
  previous: 'Previous period',
  lastMonth: 'Same period last month',
  none: 'No comparison',
};

/** "vs Oct 4 to Nov 2", or '' with no comparison */
export function compareText(r: Span, mode: CompareMode): string {
  const c = compareSpan(r, mode);
  return c ? 'vs ' + spanText(c) : '';
}

/** the longest range a screen loads */
export const MAX_RANGE_DAYS = 366;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (v: string | undefined): v is string => !!v && ISO_DAY.test(v) && fromTime(toTime(v)) === v;

/** a span as a range: under its preset's name when it is one ("Last month"), else a custom range */
export function rangeOf(s: Span): DateRange {
  const key = PRESET_KEYS.find((k) => {
    const p = presetSpan(k);
    return p.start === s.start && p.end === s.end;
  });
  return key ? presetRange(key) : customRange(s.start, s.end);
}

/** The range a page's address asks for (?from=2026-11-01&to=2026-11-30): real days, in order, ending yesterday at the
    latest and at most a year long. Anything else is the last 30 days. */
export function spanFromParams(from: string | undefined, to: string | undefined): Span {
  if (!realDay(from) || !realDay(to)) return presetSpan('last30');
  const last = rangeToday();
  const end = [from > to ? from : to, last].sort()[0];
  const start = from > to ? to : from;
  if (start > end) return presetSpan('last30');
  const limit = addDays(end, -(MAX_RANGE_DAYS - 1));
  return { start: start < limit ? limit : start, end };
}

/** the address's comparison (?vs=lastMonth, ?vs=none); the previous period when it names none */
export function compareFromParam(v: string | undefined): CompareMode {
  return v === 'lastMonth' || v === 'none' ? v : 'previous';
}

/** the percent change from b to a, rounded, or null when there is nothing to compare with */
export function pctChange(a: number, b: number): number | null {
  if (!b) return null;
  return Math.round(((a - b) / b) * 100);
}

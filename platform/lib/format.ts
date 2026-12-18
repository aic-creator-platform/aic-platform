/* AIC Creator Platform: number formatting shared by server and client.
   Tabular figures, a real minus sign and raised cents, exactly as global.js wrote them. The HTML builders
   return strings because the ported behaviours write them into existing markup. */

export const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-10" to "October 2026" */
export function monthName(ym: string): string {
  const [y, m] = ym.split('-');
  return MONTHS_LONG[Number(m) - 1] + ' ' + y;
}

/** "2026-10" to "October" */
export function monthOnly(ym: string): string {
  return MONTHS_LONG[Number(ym.split('-')[1]) - 1];
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function groups(n: number | string): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function count(n: number): string {
  return groups(Math.round(n));
}

export function moneyParts(v: number) {
  const neg = v < 0;
  const cents = Math.round(Math.abs(v) * 100);
  return { neg, dollars: groups(Math.floor(cents / 100)), cents: ('0' + (cents % 100)).slice(-2) };
}

/** $1,234<span class="a-amount__cents">.56</span> */
export function money(v: number): string {
  const p = moneyParts(v);
  return (p.neg ? '−' : '') + '$' + p.dollars + '<span class="a-amount__cents">.' + p.cents + '</span>';
}

/** $1,234 as plain text, rounded to the dollar */
export function dollars(v: number): string {
  return (v < 0 ? '−' : '') + '$' + groups(Math.round(Math.abs(v)));
}

/** a full Amazon Attribution URL as the screens show it: no scheme, no www, no ref and tag; the last 6 characters
    stay visible when the middle is truncated (a-midTrunc) */
export function linkParts(url: string): { start: string; end: string } {
  const shown = url.replace(/^https?:\/\/(www\.)?/, '').replace(/&ref_=aa_maas&tag=maas$/, '');
  return { start: shown.slice(0, -6), end: shown.slice(-6) };
}

/** $1,234.56 as plain text */
export function moneyText(v: number): string {
  const p = moneyParts(v);
  return (p.neg ? '−' : '') + '$' + p.dollars + '.' + p.cents;
}

/** A projected figure for "about …": up to the next 10 from 100, up to a whole number below that. Always up, as a
    projection is never under what has been reported so far, and its "about" shouldn't read under it either: to the
    nearest 10, a brand's first purchase showed as "about 0 purchases, 1 reported so far" (18 Dec). The tiny
    allowance keeps sums like 40.000000001 from rounding up a step (and "+ 0" turns the -0 it gives for 0 into 0). */
export function round10(v: number): number {
  return (v < 100 ? Math.ceil(v - 1e-9) : Math.ceil(v / 10 - 1e-9) * 10) + 0;
}

/** "about $1,230" for a projected figure */
export function estimate(v: number): string {
  return '<span class="a-amount__est">about </span>$' + groups(round10(v));
}

export function sum(arr: number[], from?: number, to?: number): number {
  let s = 0;
  for (let i = from || 0; i < (to === undefined ? arr.length : to); i++) s += arr[i];
  return s;
}

/** "Nov 3", "Nov 4" ... for n days from a start date */
export function dayNames(n: number, start = new Date(2026, 10, 3)): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(start.getTime() + i * 864e5);
    out.push(MONTHS[d.getMonth()] + ' ' + d.getDate());
  }
  return out;
}

/** "Nov 3 to Dec 2" */
export function rangeLabel(days: string[]): string {
  return days[0] + ' to ' + days[days.length - 1];
}

/** "1 to 20 of 38": a page of a list, 20 a page */
export function pageLabel(total: number, page = 1, per = 20): string {
  if (total <= 0) return '0 of 0'; // not "1 to 0 of 0"
  return groups((page - 1) * per + 1) + ' to ' + groups(Math.min(page * per, total)) + ' of ' + groups(total);
}

/** a full series with its settling days replaced by the estimate from `from` on */
export function withEstimate(base: number[], est: number[], from: number): number[] {
  const out = base.slice();
  for (let k = 0; k < est.length; k++) out[from + k] = est[k];
  return out;
}

export function escapeHTML(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

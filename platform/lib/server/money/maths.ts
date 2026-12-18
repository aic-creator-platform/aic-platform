/* AIC Creator Platform: money maths. Amounts are integer cents and rates integer basis points (12.5% = 1250); nothing
   here touches floating point. Products go through BigInt, so a large base times a rate can't lose a cent. */
import 'server-only';
import { MAX_RATE_BPS } from '@/db/schema';

/** a database value (bigint and numeric arrive as text) as a whole number of cents, refusing anything else */
export function toCents(v: unknown): number {
  const n = typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || (typeof v === 'string' && !/^\s*-?\d+\s*$/.test(v))) {
    throw new RangeError('not a whole number of cents');
  }
  return n;
}

/** a + b, refusing a sum too large to hold exactly */
export function addCents(a: number, b: number): number {
  const s = a + b;
  if (!Number.isSafeInteger(s)) throw new RangeError('amount out of range');
  return s;
}

/** Commission on a base at a rate: base * rate / 10000, rounded to the cent, half up. Negative bases (never sent by
    Amazon, but possible after a correction) round half away from zero, so -x always earns exactly -(x's commission). */
export function commissionCents(baseCents: number, rateBps: number): number {
  if (!Number.isSafeInteger(baseCents)) throw new RangeError('base must be whole cents');
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_RATE_BPS)
    throw new RangeError('rate must be 0 to ' + MAX_RATE_BPS + ' bps');
  const b = BigInt(baseCents);
  const magnitude = ((b < 0n ? -b : b) * BigInt(rateBps) + 5_000n) / 10_000n;
  const out = Number(b < 0n ? -magnitude : magnitude);
  return out === 0 ? 0 : out;
}

function splitCents(cents: number): { sign: string; whole: number; frac: string } {
  if (!Number.isSafeInteger(cents)) throw new RangeError('not whole cents');
  const abs = Math.abs(cents);
  const rem = abs % 100;
  return { sign: cents < 0 ? '-' : '', whole: (abs - rem) / 100, frac: String(rem).padStart(2, '0') };
}

/** "1206.80", "-22.40": for CSV files and anything a spreadsheet reads as a number */
export function decimalCents(cents: number): string {
  const { sign, whole, frac } = splitCents(cents);
  return sign + whole + '.' + frac;
}

/** "$1,206.80", "-$22.40": for emails and messages */
export function formatCents(cents: number): string {
  const { sign, whole, frac } = splitCents(cents);
  return sign + '$' + whole.toLocaleString('en-US') + '.' + frac;
}

/** "12.5%" from 1250 bps */
export function formatBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rem = bps % 100;
  return whole + (rem ? '.' + String(rem).padStart(2, '0').replace(/0$/, '') : '') + '%';
}

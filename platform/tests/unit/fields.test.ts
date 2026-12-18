/* Form fields arrive as text: dates must be real days, and money and percentages convert exactly. */
import { describe, expect, it } from 'vitest';
import { dollarsCents, isoDate, percentBps } from '@/lib/server/action';

describe('field parsing', () => {
  it('refuses dates that don’t exist', () => {
    expect(isoDate.safeParse('2026-02-30').success).toBe(false);
    expect(isoDate.safeParse('2026-13-01').success).toBe(false);
    expect(isoDate.safeParse('2028-02-29').success).toBe(true);
  });
  it('turns percentages into basis points exactly', () => {
    expect(percentBps.parse('12.5')).toBe(1250);
    expect(percentBps.parse('0.29')).toBe(29);
    expect(percentBps.parse('100')).toBe(10000);
    // up to 150%: AIC pays some placements more than the sale
    expect(percentBps.parse('150')).toBe(15000);
    expect(percentBps.parse('120.5')).toBe(12050);
    expect(percentBps.safeParse('150.01').success).toBe(false);
    expect(percentBps.safeParse('200').success).toBe(false);
  });
  it('turns dollars into cents exactly', () => {
    expect(dollarsCents.parse('$1,250.10')).toBe(125010);
    expect(dollarsCents.parse('0.29')).toBe(29);
    expect(dollarsCents.parse('−12.5')).toBe(-1250);
    expect(dollarsCents.parse('400')).toBe(40000);
  });
});

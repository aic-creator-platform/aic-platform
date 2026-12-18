/* Money maths: commission rounding (half up, in whole cents, no floating point), the cents helpers, and the CSV
   cells the finance export writes. */
import { describe, expect, it } from 'vitest';
import { csvCell, csvText, toCsv } from '@/lib/server/money/export';
import { addCents, commissionCents, decimalCents, formatBps, formatCents, toCents } from '@/lib/server/money/maths';

describe('commissionCents', () => {
  it('multiplies base by basis points and rounds half up to the cent', () => {
    expect(commissionCents(300_083, 1200)).toBe(36_010); // $3,000.83 at 12% = $360.0996 -> $360.10
    expect(commissionCents(223_500, 1000)).toBe(22_350);
    expect(commissionCents(154_000, 800)).toBe(12_320);
    expect(commissionCents(1, 5000)).toBe(1); // 0.5 cent rounds up
    expect(commissionCents(1, 4999)).toBe(0); // 0.4999 cent rounds down
    expect(commissionCents(3, 5000)).toBe(2); // 1.5 -> 2
    expect(commissionCents(5, 1250)).toBe(1); // 0.625 -> 1
    expect(commissionCents(4, 1250)).toBe(1); // exactly 0.5 -> 1
    expect(commissionCents(12, 1250)).toBe(2); // exactly 1.5 -> 2
  });

  it('handles 0%, 100%, zero base and fractional percents', () => {
    expect(commissionCents(123_456, 0)).toBe(0);
    expect(commissionCents(123_456, 10_000)).toBe(123_456);
    expect(commissionCents(0, 1500)).toBe(0);
    expect(commissionCents(99_999, 1)).toBe(10); // 0.01% of $999.99 = 9.9999 cents
    expect(commissionCents(1_000_000, 1234)).toBe(123_400);
  });

  it('rounds a negative base half away from zero, the mirror of the positive one', () => {
    expect(commissionCents(-1, 5000)).toBe(-1);
    expect(commissionCents(-300_083, 1200)).toBe(-36_010);
    expect(commissionCents(-4, 1250)).toBe(-1);
    expect(Object.is(commissionCents(-1, 4999), 0)).toBe(true); // never -0
  });

  it('is exact for bases far past what floating point multiplies exactly', () => {
    // 9e15 cents * 9999 bps overflows 2^53 as a double product; BigInt keeps every cent
    const base = 9_007_199_254_740_991;
    expect(commissionCents(base, 10_000)).toBe(base);
    expect(commissionCents(900_719_925_474_099, 3333)).toBe(300_209_951_160_517); // 3.0020995116051720...e14 -> ...517
  });

  it('prices rates above 100%, up to 150%', () => {
    expect(commissionCents(10_000, 15_000)).toBe(15_000);
    expect(commissionCents(1_999, 12_500)).toBe(2_499);
  });
  it('refuses rates and bases outside the rules', () => {
    expect(() => commissionCents(100, -1)).toThrow();
    expect(() => commissionCents(100, 15_001)).toThrow();
    expect(() => commissionCents(100, 12.5)).toThrow();
    expect(() => commissionCents(1.5, 100)).toThrow();
  });
});

describe('cents helpers', () => {
  it('reads database values as whole cents only', () => {
    expect(toCents('120680')).toBe(120_680);
    expect(toCents('-2240')).toBe(-2240);
    expect(toCents(42)).toBe(42);
    expect(toCents(42n)).toBe(42);
    expect(() => toCents('12.5')).toThrow();
    expect(() => toCents('1e3')).toThrow();
    expect(() => toCents('9007199254740993')).toThrow();
    expect(() => toCents(null)).toThrow();
    expect(() => toCents(1.5)).toThrow();
  });

  it('adds without losing precision', () => {
    expect(addCents(1, 2)).toBe(3);
    expect(() => addCents(Number.MAX_SAFE_INTEGER, 1)).toThrow();
  });

  it('formats amounts for people and for spreadsheets', () => {
    expect(formatCents(120_680)).toBe('$1,206.80');
    expect(formatCents(-2240)).toBe('-$22.40');
    expect(formatCents(5)).toBe('$0.05');
    expect(formatCents(0)).toBe('$0.00');
    expect(decimalCents(120_680)).toBe('1206.80');
    expect(decimalCents(-2240)).toBe('-22.40');
    expect(decimalCents(-5)).toBe('-0.05');
    expect(formatBps(1250)).toBe('12.5%');
    expect(formatBps(1000)).toBe('10%');
    expect(formatBps(1205)).toBe('12.05%');
  });
});

describe('CSV cells', () => {
  it('neutralises text a spreadsheet would run as a formula', () => {
    expect(csvText('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvText('+1')).toBe(`"'+1"`);
    expect(csvText('-2+3')).toBe(`"'-2+3"`);
    expect(csvText('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvText('\tcmd')).toBe(`"'\tcmd"`);
    expect(csvText('\rcmd')).toBe(`"'\rcmd"`);
    expect(csvText('  =1+1')).toBe(`"'  =1+1"`);
    expect(csvText('Imani Brooks')).toBe('"Imani Brooks"');
  });

  it('quotes text and doubles quotes, so commas and line breaks stay in their cell', () => {
    expect(csvText('Lee, "Big" Carver')).toBe('"Lee, ""Big"" Carver"');
    expect(csvText('two\nlines')).toBe('"two\nlines"');
  });

  it('writes amounts as plain numbers, even negative ones', () => {
    expect(csvCell({ cents: -2240 })).toBe('-22.40');
    expect(csvCell({ cents: 120_680 })).toBe('1206.80');
    expect(csvCell(null)).toBe('');
    expect(toCsv(['A', 'B'], [[{ text: 'x' }, { cents: 1 }]])).toBe('"A","B"\r\n"x",0.01\r\n');
  });
});

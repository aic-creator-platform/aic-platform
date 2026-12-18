import { describe, expect, it } from 'vitest';
import { round10 } from '@/lib/format';

describe('round10: the "about" figure of a projection', () => {
  it('never reads under what has been reported so far', () => {
    expect(round10(1)).toBe(1); // a first purchase is "about 1", not "about 0"
    expect(round10(39.99)).toBe(40);
    expect(round10(214)).toBe(220); // not 210 next to "214 reported so far"
    expect(round10(1231.4)).toBe(1240);
  });

  it('leaves exact figures alone and gives a plain 0', () => {
    expect(round10(0)).toBe(0);
    expect(round10(7)).toBe(7);
    expect(round10(220)).toBe(220);
  });

  it('ignores floating-point dust', () => {
    expect(round10(40.000000001)).toBe(40);
    expect(round10(0.1 + 0.2 + 99.7)).toBe(100);
  });
});

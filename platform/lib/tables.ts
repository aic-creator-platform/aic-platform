/* AIC Creator Platform: reading the display tables lib/data returns (chip counts, filter options, the first row). */
import type { TableData } from '@/lib/types';

/** every value in a column, in row order; `split` breaks "Winter glow, Holiday sets" into its parts */
export function column(t: TableData, col: string, split?: string): string[] {
  const i = t.head.indexOf(col);
  if (i < 0) throw new Error('no column ' + col);
  return t.rows.flatMap((r) => (split ? r[i].split(split).map((v) => v.trim()) : [r[i]]));
}

/** the distinct values of a column, sorted: a filter's options */
export function options(t: TableData, col: string, split?: string): string[] {
  return Array.from(new Set(column(t, col, split))).sort();
}

/** how many rows hold each value of a column: a chip's count */
export function countBy(t: TableData, col: string): Record<string, number> {
  const out: Record<string, number> = {};
  column(t, col).forEach((v) => {
    out[v] = (out[v] || 0) + 1;
  });
  return out;
}

/** a column's rows as a menu's choices: the name shown, the id sent. Two rows with one name are told apart by it. */
export function choices(t: TableData, label: string, value: string): { value: string; label: string }[] {
  const li = t.head.indexOf(label);
  const vi = t.head.indexOf(value);
  if (li < 0 || vi < 0) throw new Error('no column ' + (li < 0 ? label : value));
  const same = countBy(t, label);
  return t.rows
    .map((r) => ({ value: r[vi], label: same[r[li]] > 1 ? r[li] + ' (' + r[vi] + ')' : r[li] }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

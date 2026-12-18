/* AIC Creator Platform: the quiet table's column model, read from its props (see QuietTable for each prop).
   Pure, so the server wrapper and the client table read a spec the same way. */
import type { TableData } from '@/lib/types';

export type JoinSpec = { data: TableData; match: string; photo: string; line: string };

export type TableSpec = {
  cols: string;
  label: string;
  sub?: string;
  avatar?: 'initials' | 'portrait';
  filter?: string;
  /** "Column>/route/>Id column": that column's cells link to /route/ plus the row's own id; with no id column, every
      row links to the route itself. Rows are never told apart by the name they show. */
  rowlinks?: string;
  select?: boolean;
  action?: string;
  rows?: string;
  caption?: string;
  id?: string;
  join?: JoinSpec;
  unit?: string;
  arialabel?: string;
  linkbase?: string;
  photos?: string;
  cards?: string;
  photocls?: string;
  thumbsizes?: string;
  hash?: boolean;
  allplaces?: string;
  extra?: string;
  rowid?: string;
  rowdata?: string;
  settlerow?: string;
  empty?: string;
  /** "Column|Column": money cells in these columns are shaded by value (a heatmap in the AIC blue) */
  heat?: string;
  /** rows a page; the table pages itself after sorting and filtering, with its own pager */
  pageSize?: number;
};

export type Col = { i: number; shown: string; type: string };

export const RIGHT = new Set(['num', 'money', 'settle']);
export const UNSORTED = new Set(['link', 'suffix', 'form', 'places', 'toggle']);

/** "Name>value;Name>value"; `keepSpace` keeps a value's leading space (a unit: "Creators> creators") */
function pairs(s: string | undefined, keepSpace = false): Record<string, string> {
  const out: Record<string, string> = {};
  (s || '').split(';').forEach((p) => {
    const i = p.indexOf('>');
    if (i > -1) out[p.slice(0, i).trim()] = keepSpace ? p.slice(i + 1) : p.slice(i + 1).trim();
  });
  return out;
}

export function slug(t: string): string {
  return t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** the table as rows to show: its head, rows (sliced, with "all three" added), columns and every option read */
export function readSpec(data: TableData, a: TableSpec) {
  let head = data.head;
  let rows = data.rows;
  if (a.rows) {
    const [lo, hi] = a.rows.split('-').map((x) => parseInt(x, 10));
    rows = rows.slice(lo - 1, hi);
  }
  const cols: Col[] = a.cols.split('|').map((spec) => {
    const c = spec.indexOf(':');
    const name = c > -1 ? spec.slice(0, c) : spec;
    const type = c > -1 ? spec.slice(c + 1) : '';
    const e = name.indexOf('=');
    const src = e > -1 ? name.slice(0, e) : name;
    const shown = e > -1 ? name.slice(e + 1) : '';
    const i = head.indexOf(src);
    if (i < 0) throw new Error('table ' + a.label + ' has no column ' + src + ' (has ' + head.join(', ') + ')');
    return { i, shown: shown || src, type: type || 'text' };
  });
  if (a.allplaces) {
    const at = a.allplaces.indexOf('@');
    head = head.concat([a.allplaces.slice(0, at)]);
    rows = rows.map((r) => r.concat(['all three']));
    cols.splice(parseInt(a.allplaces.slice(at + 1), 10), 0, {
      i: head.length - 1,
      shown: a.allplaces.slice(0, at),
      type: 'places',
    });
  }
  const at = (name: string | undefined) => (name && head.indexOf(name) > -1 ? head.indexOf(name) : null);
  let action: { label: string; href: string | null; col: number | null; values: string[] } | null = null;
  if (a.action) {
    let label = a.action;
    let col: number | null = null;
    let values: string[] = [];
    const cond = label.indexOf('@');
    if (cond > -1) {
      const c = label.slice(cond + 1);
      label = label.slice(0, cond);
      col = head.indexOf(c.slice(0, c.indexOf('=')));
      values = c.slice(c.indexOf('=') + 1).split(',');
    }
    const gt = label.indexOf('>');
    action = { label: gt > -1 ? label.slice(0, gt) : label, href: gt > -1 ? label.slice(gt + 1) : null, col, values };
  }
  const join: Record<string, [string, string]> = {};
  if (a.join) {
    const jh = a.join.data.head;
    const j = a.join;
    j.data.rows.forEach((jr) => {
      join[jr[jh.indexOf(j.match)]] = [jr[jh.indexOf(j.photo)], jr[jh.indexOf(j.line)]];
    });
  }
  const extra = a.extra
    ? { head: a.extra.slice(0, a.extra.indexOf(':')), value: a.extra.slice(a.extra.indexOf(':') + 1) }
    : null;
  return {
    head,
    rows,
    cols,
    sub: at(a.sub),
    filter: at(a.filter),
    rowdata: at(a.rowdata),
    settlerow: at(a.settlerow),
    rowlinks: new Map(
      (a.rowlinks ? a.rowlinks.split('|') : []).map((x) => {
        const [col, base, id] = x.split('>');
        const at = id ? head.indexOf(id) : -1;
        if (head.indexOf(col) < 0 || (id && at < 0)) throw new Error('table ' + a.label + ' can’t link ' + x);
        return [head.indexOf(col), { base, id: at }] as const;
      }),
    ),
    photos: pairs(a.photos),
    photocls: pairs(a.photocls),
    units: pairs(a.unit, true),
    join,
    cards: new Set(a.cards ? a.cards.split('|').map((c) => c.trim()) : []),
    extra,
    action,
  };
}

export type Spec = ReturnType<typeof readSpec>;

/** the row's id attribute: its handle (rowid="Handle"), or the slug of its first column */
export function rowId(spec: Spec, a: TableSpec, r: string[]): string | undefined {
  if (!a.rowid) return undefined;
  const h = spec.head.indexOf(a.rowid);
  if (h > -1) return r[h].toLowerCase().replace(/[^a-z0-9.]+/g, '');
  return slug(r[spec.cols[0].i]);
}

/** Python's str(float), so sort values compare as the static build's did ("12869.2", "18.0") */
function pyFloat(v: number): string {
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

export function sortValue(text: string): string {
  const t = text.trim();
  const m = t.match(/^(?:about )?(−|-)?\$?([\d,]+(?:\.\d+)?)/);
  if (m) {
    const v = parseFloat(m[2].replace(/,/g, ''));
    return pyFloat(m[1] ? -v : v);
  }
  return t.toLowerCase();
}

const MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNIT: Record<string, number> = { min: 1, hour: 60, hours: 60, day: 1440, days: 1440 };

/** A cell that says when, as a number to sort by (minutes; later is larger), or null when it isn't one: "4 min ago",
    "Yesterday", "Never", "12 days" (a wait), "Dec 17", "Dec 17, 2026". A date without a year is the one nearest today. */
export function timeValue(text: string, now = Date.now()): number | null {
  const t = text.trim().toLowerCase();
  if (t === 'never' || t === 'not yet') return -Infinity;
  if (t === 'just now') return now / 60_000;
  if (t === 'yesterday') return now / 60_000 - 1440;
  if (t === 'today') return 0;
  const rel = t.match(/^(\d+) (min|hours?|days?)( ago)?$/);
  if (rel) return rel[3] ? now / 60_000 - Number(rel[1]) * UNIT[rel[2]] : Number(rel[1]) * UNIT[rel[2]];
  const date = t.match(/^([a-z]{3}) (\d{1,2})(?:, (\d{4}))?$/);
  const m = date ? MONTH.indexOf(date[1]) : -1;
  if (!date || m < 0) return null;
  const at = (y: number) => Date.UTC(y, m, Number(date[2])) / 60_000;
  if (date[3]) return at(Number(date[3]));
  const y = new Date(now).getUTCFullYear();
  return [y - 1, y, y + 1].map(at).sort((a, b) => Math.abs(a - now / 60_000) - Math.abs(b - now / 60_000))[0];
}

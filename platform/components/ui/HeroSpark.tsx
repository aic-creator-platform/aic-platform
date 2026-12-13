'use client';
/* AIC Creator Platform: the hero's chart. It sits under the figure, never
   behind it: light gridlines with their values at the right, the days along the bottom, one smooth line in the logo
   blue over a soft fill, and the last day marked. Days that can still change (settling or projected) come after
   `split`: the line turns dashed there and the zone is named, so a settling dip never reads as a fall. Hover, touch
   or arrow keys read any day out. The curve is monotone, so it never swings past a real value. */
import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';

const W = 1000;
const H = 240;
const PAD_T = 14;
const PAD_B = 6;

/** a round axis top, at or above the largest value, whose half is a whole number too (the labels show whole
    numbers: a top of 1 or 3 put "$1" on both lines, or "$2" on a line at 1.50). All zeros: 10, so an empty chart
    still reads as an axis, $10 and $5. */
function niceMax(v: number): number {
  if (v <= 0) return 10;
  if (v <= 2) return 2;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of p === 1 ? [4, 6, 8, 10] : [1, 2, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** monotone cubic through the points (Fritsch-Carlson), as an SVG path */
function monotone(pts: [number, number][]): string {
  const n = pts.length;
  if (n < 2) return '';
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / dx[i]);
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d +=
      ' C' +
      (x0 + h).toFixed(1) +
      ' ' +
      (y0 + t[i] * h).toFixed(1) +
      ' ' +
      (x1 - h).toFixed(1) +
      ' ' +
      (y1 - t[i + 1] * h).toFixed(1) +
      ' ' +
      x1.toFixed(1) +
      ' ' +
      y1.toFixed(1);
  }
  return d;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
const num = new Intl.NumberFormat('en-US');
function axis(v: number, money: boolean): string {
  const s = v >= 10000 ? num.format(Math.round(v / 100) / 10) + 'K' : num.format(Math.round(v));
  return money ? '$' + s : s;
}

export function HeroSpark({
  values,
  labels,
  split,
  splitLabel = 'Settling',
  money = true,
  name = 'Daily total',
}: {
  values: number[];
  /** one label per value, such as "Nov 3" */
  labels?: string[];
  /** index of the first day that can still change; from it on the line is dashed */
  split?: number;
  splitLabel?: string;
  money?: boolean;
  /** what a value is, for the readout and screen readers */
  name?: string;
}) {
  const n = values.length;
  const [hover, setHover] = useState<number | null>(null);
  const g = useMemo(() => {
    const top = niceMax(Math.max(...values, 0));
    const y = (v: number) => PAD_T + (1 - v / top) * (H - PAD_T - PAD_B);
    const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
    const pts = values.map((v, i) => [x(i), y(v)] as [number, number]);
    const cut = split !== undefined && split > 0 && split < n ? split : null;
    const solid = monotone(cut === null ? pts : pts.slice(0, cut));
    const dashed = cut === null ? '' : monotone(pts.slice(cut - 1));
    const line = monotone(pts);
    const area = line + ' L' + W + ' ' + H + ' L0 ' + H + ' Z';
    return { top, pts, cut, solid, dashed, area, ticks: [top, top / 2] };
  }, [values, split, n]);
  if (n < 2) return null;

  const fmt = (v: number) => (money ? usd.format(v) : num.format(v));
  const at = hover ?? n - 1;
  const p = g.pts[at];
  const xPct = (p[0] / W) * 100;
  const yPct = (p[1] / H) * 100;
  const xIdx = [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
  const peak = Math.max(...values);
  const summary =
    name +
    (labels ? ', ' + labels[0] + ' to ' + labels[n - 1] : '') +
    ': peak ' +
    fmt(peak) +
    ', latest ' +
    fmt(values[n - 1]) +
    (g.cut !== null ? '. From ' + (labels?.[g.cut] ?? 'day ' + (g.cut + 1)) + ' on, ' + splitLabel.toLowerCase() : '');

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHover(Math.round(f * (n - 1)));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const k = hover ?? n - 1;
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? n - 1
          : Math.min(n - 1, Math.max(0, k + (e.key === 'ArrowRight' ? 1 : -1)));
    setHover(next);
  };

  return (
    <figure className="s-chart">
      <div
        className={'s-chart__plot' + (hover !== null ? ' is-reading' : '')}
        role="img"
        aria-label={summary}
        tabIndex={0}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={onKey}
      >
        {g.cut !== null && (
          <div className="s-chart__zone" style={{ left: (g.pts[g.cut - 1][0] / W) * 100 + '%' }} aria-hidden="true">
            <span>{splitLabel}</span>
          </div>
        )}
        {g.ticks.map((t) => (
          <div
            key={t}
            className="s-chart__grid"
            style={{ top: ((PAD_T + (1 - t / g.top) * (H - PAD_T - PAD_B)) / H) * 100 + '%' }}
            aria-hidden="true"
          >
            <span>{axis(t, money)}</span>
          </div>
        ))}
        <div className="s-chart__grid -base" style={{ top: ((H - PAD_B) / H) * 100 + '%' }} aria-hidden="true" />
        <svg viewBox={'0 0 ' + W + ' ' + H} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="s-chart-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--c-accent)" stopOpacity="0.32" />
              <stop offset="0.6" stopColor="var(--c-accent)" stopOpacity="0.08" />
              <stop offset="1" stopColor="var(--c-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="s-chart__area" d={g.area} />
          <path className="s-chart__line" d={g.solid} />
          {g.dashed && <path className="s-chart__line -dashed" d={g.dashed} />}
        </svg>
        <i className="s-chart__cursor" style={{ left: xPct + '%' }} aria-hidden="true" />
        <i className="s-chart__dot" style={{ left: xPct + '%', top: yPct + '%' }} aria-hidden="true" />
        <div className={'s-chart__tip' + (xPct > 72 ? ' -left' : '')} style={{ left: xPct + '%' }} aria-live="polite">
          <span>{labels?.[at] ?? 'Day ' + (at + 1)}</span>
          <b>{fmt(values[at])}</b>
          {g.cut !== null && at >= g.cut && <small>{splitLabel}</small>}
        </div>
      </div>
      {labels && (
        <div className="s-chart__x" aria-hidden="true">
          {xIdx.map((i, k) => (
            <span
              key={i + ':' + k}
              className={k === 0 ? '-first' : k === xIdx.length - 1 ? '-last' : ''}
              style={{ left: (g.pts[i][0] / W) * 100 + '%' }}
            >
              {labels[i]}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}

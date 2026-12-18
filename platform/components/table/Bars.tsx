'use client';
/* AIC Creator Platform: one metric of a trend table as a bar chart. A y-axis with light gridlines, the value
   on every bar, and a tip with the exact figure on hover or focus (one tab stop, arrow keys between bars). Final in
   the chart ink; the settling part as a pale bar with a dotted top (the settling grammar). Inside a date range
   provider, the bars outside the chosen range step back. */
import { useState } from 'react';
import { useDateRangeMaybe } from '@/components/providers/DateRangeProvider';
import { cx } from '@/lib/cx';
import { groups, moneyText } from '@/lib/format';
import { useRovingFocus } from '@/lib/hooks/useFocus';
import type { TableData } from '@/lib/types';

function num(t: string): number {
  const m = t.match(/[\d,]+(?:\.\d+)?/);
  return m ? parseFloat(m[0].replace(/,/g, '')) : 0;
}

/** "$18.4K", "8.2K", "$940" */
export function compact(v: number, money: boolean): string {
  const p = money ? '$' : '';
  if (v >= 1e6) return p + (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (v >= 1e4) return p + Math.round(v / 1e3) + 'K';
  if (v >= 1e3) return p + (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return p + Math.round(v);
}

/** a round step for about four gridlines */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

export function Bars({ data, col, per = 'week' }: { data: TableData; col: string; per?: string }) {
  const { head, rows } = data;
  const ci = head.indexOf(col),
    si = head.indexOf('Style'),
    from = head.indexOf('From'),
    to = head.indexOf('To');
  const money = col !== 'Clicks';
  const vals = rows.map((r) => {
    const cell = r[ci],
      style = r[si].toLowerCase();
    const total = num(cell);
    const m = cell.match(/of it \$([\d,]+(?:\.\d+)?) settling/);
    const settle = m ? parseFloat(m[1].replace(/,/g, '')) : style === 'settling' && money ? total : 0;
    return { label: r[0], total, settle, start: r[from], end: r[to] };
  });
  const ctx = useDateRangeMaybe();
  const ticks = niceTicks(Math.max(...vals.map((v) => v.total)));
  const top = ticks[ticks.length - 1] || 1;
  const [tip, setTip] = useState<number | null>(null);
  const roving = useRovingFocus(vals.length);
  const exact = (v: number) => (money ? moneyText(v) : groups(Math.round(v)));
  const sr = rows.map((r) => r[0] + ': ' + r[ci]).join('; ');
  const inRange = (i: number) =>
    !ctx || !vals[i].start || (vals[i].start <= ctx.range.end && vals[i].end >= ctx.range.start);

  return (
    <figure className={cx('m-bars -axis', vals.length <= 6 && '-few')}>
      <figcaption className="sr-only">{col + ' by ' + per + ': ' + sr}</figcaption>
      <div className="m-bars__plot">
        <div className="m-bars__y" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ bottom: (t / top) * 100 + '%' }}>
              {compact(t, money)}
            </span>
          ))}
        </div>
        <div className="m-bars__area">
          {ticks.map((t) => (
            <i key={t} className="m-bars__grid" style={{ bottom: (t / top) * 100 + '%' }} aria-hidden="true" />
          ))}
          <div className="m-bars__cols" role="group" aria-label={col + ' by ' + per + ', exact figures'}>
            {vals.map((v, i) => {
              const fin = v.total - v.settle;
              const props = roving.itemProps(i);
              return (
                <button
                  key={i}
                  {...props}
                  type="button"
                  className={cx('m-bars__col', tip === i && 'is-on', !inRange(i) && 'is-out')}
                  aria-label={
                    v.label + ': ' + exact(v.total) + (v.settle ? ', ' + exact(v.settle) + ' still settling' : '')
                  }
                  onMouseEnter={() => setTip(i)}
                  onMouseLeave={() => setTip(null)}
                  onFocus={() => setTip(i)}
                  onBlur={() => setTip(null)}
                >
                  <span className="m-bars__stack" style={{ height: (v.total / top) * 100 + '%' }}>
                    <span className="m-bars__val" aria-hidden="true">
                      {compact(v.total, money)}
                    </span>
                    {v.settle > 0 ? (
                      <span className="m-bars__setBar" style={{ flexGrow: v.settle }} aria-hidden="true" />
                    ) : null}
                    {fin > 0 ? <span className="m-bars__finBar" style={{ flexGrow: fin }} aria-hidden="true" /> : null}
                  </span>
                  {tip === i ? (
                    <span className="m-bars__tip" aria-hidden="true">
                      <b>{v.label}</b>
                      <span>{exact(v.total)}</span>
                      {v.settle > 0 ? <small>{exact(v.settle) + ' still settling'}</small> : <small>Final</small>}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="m-bars__axis" aria-hidden="true">
        {vals.map((v, i) => (
          <span key={i}>{v.label.split(' to ')[0]}</span>
        ))}
      </div>
    </figure>
  );
}

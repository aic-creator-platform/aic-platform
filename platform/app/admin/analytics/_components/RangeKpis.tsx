'use client';
/* AIC Creator Platform: admin analytics, the chosen range's totals across all brands (or one): the days of the range
   added up, so they agree with the charts and tables below and with the brand's own screens. Each delta names its
   comparison ("vs Oct 4 to Nov 2"). */
import { useDateRange } from '@/components/providers/DateRangeProvider';
import { InfoTip } from '@/components/ui/InfoTip';
import { cx } from '@/lib/cx';
import { groups, moneyText } from '@/lib/format';
import type { TrendDay } from '@/lib/data';
import { pctChange, type Span } from '@/lib/range';

const METRICS: { col: string; key: 'sales' | 'clicks' | 'earned'; money: boolean; tip: string }[] = [
  {
    col: 'Sales',
    key: 'sales',
    money: true,
    tip: 'Amazon sales attributed to creator links, all brands, in the chosen range. Source: Amazon Attribution. Sales from the last 14 days are still settling and can still rise.',
  },
  {
    col: 'Clicks',
    key: 'clicks',
    money: false,
    tip: 'Clicks on creator tracking links, all brands, in the chosen range. Source: Amazon Attribution. Clicks are final the day after.',
  },
  {
    col: 'Creator earnings',
    key: 'earned',
    money: true,
    tip: 'Commission on those sales, before retainers, at each month’s average rate on the statements. It settles with the sales it comes from.',
  },
];

function totalFor(days: readonly TrendDay[], key: 'sales' | 'clicks' | 'earned', s: Span): number {
  return days.reduce((a, d) => (d.day >= s.start && d.day <= s.end ? a + d[key] : a), 0);
}

export function RangeKpis({ days }: { days: TrendDay[] }) {
  const { range, comparison, vs } = useDateRange();
  return (
    <div className="m-rangeKpis" aria-live="polite">
      {METRICS.map((m) => {
        const now = totalFor(days, m.key, range);
        const before = comparison ? totalFor(days, m.key, comparison) : 0;
        const pct = comparison ? pctChange(now, before) : null;
        const show = (v: number) => (m.money ? moneyText(v) : groups(Math.round(v)));
        return (
          <section className="m-card m-rangeKpi" key={m.col}>
            <h2 className="m-rangeKpi__label">
              {m.col}
              <InfoTip label={m.col}>{m.tip}</InfoTip>
            </h2>
            <p className="m-rangeKpi__value a-amount">{show(now)}</p>
            <p className="m-rangeKpi__meta">
              {comparison ? (
                pct === null ? (
                  <span>{vs + ': no figures yet'}</span>
                ) : (
                  <>
                    <span className={cx('m-rangeKpi__delta', pct > 0 ? '-up' : pct < 0 ? '-down' : '-flat')}>
                      {(pct > 0 ? '+' : pct < 0 ? '−' : '') + Math.abs(pct) + '%'}
                    </span>
                    <span>{vs + ' (' + show(before) + ')'}</span>
                  </>
                )
              ) : (
                <span>{range.dates}</span>
              )}
            </p>
          </section>
        );
      })}
    </div>
  );
}

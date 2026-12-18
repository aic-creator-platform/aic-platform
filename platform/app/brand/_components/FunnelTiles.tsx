'use client';
/* AIC Creator Platform: the funnel tiles, in one segmented strip; each one switches the chart. A change on the
   comparison is only true of final figures, so it counts the range's final days against as many days before; clicks
   (counted at the click) compare every day. A tile with nothing to compare hides its change (is-noDelta). */
import { Icon } from '@/components/ui/Icon';
import { cx } from '@/lib/cx';
import { count, groups, round10 } from '@/lib/format';
import { FUNNEL, type Metric, type Overview, type View } from '@/lib/overview';

function Delta({ pct, vs }: { pct: number; vs: string }) {
  // no change: a plain grey 0%, not a green up arrow
  if (pct === 0) {
    return (
      <span className="m-kpi__delta">
        0%<span className="sr-only">{' change on ' + vs}</span>
      </span>
    );
  }
  const up = pct > 0;
  return (
    <span className={'m-kpi__delta ' + (up ? '-good' : '-bad')} title={'Against ' + vs}>
      <Icon name={up ? 'i-up' : 'i-down'} />
      {Math.abs(pct) + '%'}
      <span className="sr-only">{' ' + (up ? 'up' : 'down') + ' on ' + vs}</span>
    </span>
  );
}

export function FunnelTiles({
  o,
  view,
  metric,
  onMetric,
}: {
  o: Overview;
  view: View;
  metric: Metric;
  onMetric: (m: Metric) => void;
}) {
  return (
    <div className="m-kpiStrip s-kpis" role="group" aria-label="Choose what the chart shows">
      {FUNNEL.map((t) => {
        const tot = o.totals(t.m);
        const v = o.valueFor(t.m, view);
        const cur = t.money ? '$' : '';
        const clicks = t.m === 'clicks';
        const change = o.change(t.m);
        return (
          <button
            key={t.m}
            className={cx('m-kpi s-kpi', (change === null || (!clicks && view !== 'final')) && 'is-noDelta')}
            type="button"
            aria-pressed={t.m === metric ? 'true' : 'false'}
            onClick={() => onMetric(t.m)}
          >
            <span className="m-kpi__top">
              <span className="m-kpi__label s-kpi__label">{t.label}</span>
              {change !== null && <Delta pct={change} vs={o.compareDates} />}
            </span>
            <span className="m-kpi__value s-kpi__value">
              {view === 'projected' && !clicks ? (
                <>
                  <span className="a-amount__est">about </span>
                  {cur + groups(round10(v))}
                </>
              ) : (
                cur + count(v)
              )}
            </span>
            <span className="m-kpi__meta">
              {clicks ? (
                'Counted at the click'
              ) : o.allFinal ? (
                'Final'
              ) : view === 'final' ? (
                <>
                  <span className="a-amount -settling">{'+' + cur + count(tot.set)}</span> settling
                </>
              ) : view === 'settling' ? (
                o.noneFinal ? (
                  'All still settling'
                ) : (
                  <>
                    <span className="a-amount -settling">{cur + count(tot.set)}</span> still settling
                  </>
                )
              ) : (
                cur + count(tot.fin + tot.set) + ' reported so far'
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

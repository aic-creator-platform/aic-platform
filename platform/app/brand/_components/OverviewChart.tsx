'use client';
/* AIC Creator Platform: the overview chart, full column width. The head rewrites to the day under the pointer
   and the crosshair snaps to it; the arrow keys, Home and End read each day, and a live line says it.
   The last 14 days are dotted, the estimate dashed over a faint band. */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { BAND_TIP, LineChart, dayAt } from '@/components/ui/LineChart';
import { InfoTip } from '@/components/ui/InfoTip';
import { Estimate, Money } from '@/components/ui/Money';
import { cx } from '@/lib/cx';
import { count, groups, moneyText, round10 } from '@/lib/format';
import { stepFor } from '@/lib/hooks/useFocus';
import { METRIC, type Metric, type Overview, type View } from '@/lib/overview';

export function OverviewChart({
  o,
  view,
  metric,
  swapping,
}: {
  o: Overview;
  view: View;
  metric: Metric;
  swapping: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const n = o.range;
  const [focusAt, setFocusAt] = useState({ range: n, k: n - 1 });
  const [point, setPoint] = useState<number | null>(null);
  const [live, setLive] = useState('');
  /* a new range starts the keyboard on its last day */
  const k0 = focusAt.range === n ? focusAt.k : n - 1;

  const clicks = metric === 'clicks';
  const meta = METRIC[metric];
  const values = o.series(metric);
  const proj = o.projected(metric);
  const fmt = (v: number) => (meta.money ? moneyText(v) : count(v));

  /** the head for one day, the crosshair's height, and what the live line says */
  function read(k: number): { head: ReactNode; y: number; said: string } {
    const i = k;
    const v = values[k];
    const day = o.days[i];
    const shown = meta.money ? <Money v={v} /> : count(v);
    if (clicks) {
      return {
        head: (
          <>
            <span className="m-chartTile__value a-amount">{shown}</span>
            <span className="u-meta">counted at the click</span>
          </>
        ),
        y: v,
        said: day + ': ' + count(v) + ', counted at the click',
      };
    }
    if (i < o.finalDays) {
      return {
        head: (
          <>
            <span className="m-chartTile__value a-amount">{shown}</span>
            <span className="a-status -final">Final</span>
          </>
        ),
        y: v,
        said: day + ': ' + fmt(v) + ', final',
      };
    }
    const pv = o.estimateAt(metric as Exclude<Metric, 'clicks'>, i);
    const age = o.age(i);
    const est = 'about ' + (meta.money ? '$' : '') + groups(round10(pv));
    /* two meta lines, so the 390 head breaks between the facts; Projected leads with the estimate */
    const head =
      view === 'projected' ? (
        <>
          <span className="m-chartTile__value a-amount -projected">
            {meta.money ? <Estimate v={pv} /> : <Estimate v={pv} currency={false} />}
          </span>
          <span className="m-chartTile__metas">
            <span className="u-meta">{(meta.money ? moneyText(v) : count(v)) + ' so far, day ' + age + ' of 14'}</span>
          </span>
        </>
      ) : (
        <>
          <span className="m-chartTile__value a-amount -settling">{shown}</span>
          <span className="m-chartTile__metas">
            <span className="u-meta">{'so far, day ' + age + ' of 14'}</span>
            <span className="u-meta">{est + ' projected'}</span>
          </span>
        </>
      );
    return {
      head,
      y: view === 'projected' ? pv : v,
      said: day + ': ' + fmt(v) + ' so far, day ' + age + ' of 14, ' + est + ' projected',
    };
  }

  const reading = point !== null ? read(point) : null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = stepFor(e.key, k0, n);
    if (to === null) return;
    e.preventDefault();
    setFocusAt({ range: n, k: to });
    setPoint(to);
    setLive(read(to).said);
  };

  const marks = (n < 5 ? o.days.map((_d, i) => i) : [0, 1, 2, 3, 4].map((q) => Math.round(((n - 1) * q) / 4))).map(
    (i) => o.days[i],
  );
  const settlingLine = clicks
    ? ' Clicks are counted at the click.'
    : o.noneFinal
      ? ' Every day in this range is still settling.'
      : o.allFinal
        ? ' Every day in this range is final.'
        : ' The last ' + o.settleDays + ' days are still settling.';

  return (
    <section className="m-tile m-chartTile" aria-label="Chart by day">
      <div className="m-chartTile__head">
        {reading ? (
          <>
            <span className="m-chartTile__title">{o.days[point!]}</span>
            <span className="m-chartTile__read">{reading.head}</span>
          </>
        ) : (
          <>
            <span className="m-chartTile__title">{meta.chart}</span>
            <span className="m-chartTile__legend" aria-hidden="true">
              {!clicks && (
                <>
                  <span className="m-chartTile__key">
                    <i />
                    Final
                  </span>
                  <span className="m-chartTile__key">
                    <i className="-dot" />
                    Still settling
                  </span>
                  <span className="m-chartTile__key">
                    <i className="-proj" />
                    Projected
                    <InfoTip label="Projected" align="end">
                      {BAND_TIP}
                    </InfoTip>
                  </span>
                </>
              )}
            </span>
            <span className="m-chartTile__read">
              <span className="u-meta">{o.dates + '. Point at a day to read it.'}</span>
            </span>
          </>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {live}
      </p>
      <div
        className={cx('m-chartTile__plot', swapping && 'is-swapping')}
        tabIndex={0}
        role="img"
        aria-label={meta.chart + ', ' + o.dates + '.' + settlingLine + ' Use the arrow keys to read each day.'}
        onPointerMove={(e) => setPoint(dayAt(svg.current, e.clientX, n))}
        onPointerLeave={() => setPoint(null)}
        onKeyDown={onKeyDown}
        onFocus={() => setPoint(k0)}
        onBlur={() => setPoint(null)}
      >
        <LineChart
          ref={svg}
          id="bo"
          className="m-chartTile__svg"
          values={values}
          settleFrom={clicks ? n : o.finalDays}
          band
          top={34}
          proj={proj}
          projMain={view === 'projected'}
          cross={reading ? { i: point!, v: reading.y } : null}
        />
      </div>
      <div className="m-chartTile__axis" aria-hidden="true">
        {marks.map((m, q) => (
          <span key={q}>{m}</span>
        ))}
      </div>
    </section>
  );
}

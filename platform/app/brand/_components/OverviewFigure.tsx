'use client';
/* AIC Creator Platform: the overview's headline figure, the Final / Settling / Projected toggle and
   the 14-day window bar. A range with nothing final yet says so in one line, and every "still settling" line names the range's own days. */
import { HeroSpark } from '@/components/ui/HeroSpark';
import { InfoTip } from '@/components/ui/InfoTip';
import { Estimate, Money } from '@/components/ui/Money';
import { ReadableWindow } from '@/components/ui/WindowBar';
import { cx } from '@/lib/cx';
import { moneyText } from '@/lib/format';
import type { Overview, View } from '@/lib/overview';

const LABEL: Record<View, string> = {
  final: 'Final sales from creators',
  settling: 'Sales from creators, with settling',
  projected: 'Projected sales from creators',
};

export const VIEWS: { value: View; label: string }[] = [
  { value: 'final', label: 'Final' },
  { value: 'settling', label: 'Settling' },
  { value: 'projected', label: 'Projected' },
];

function More({ o, view }: { o: Overview; view: View }) {
  const set = (
    <span className="a-amount -settling">
      <Money v={o.sales.set} />
    </span>
  );
  const nothing = 'Nothing from ' + o.dates + ' is final yet.';
  if (o.allFinal) return <>{'Every sale from ' + o.dates + ' is final.'}</>;
  if (o.noneFinal) {
    if (view === 'final')
      return (
        <>
          {nothing + ' '}
          {set}
          {' is still settling' + o.settling}
        </>
      );
    if (view === 'settling') return <>{nothing + ' Every click in this range is still inside its 14 day window.'}</>;
    return <>{'An estimate. ' + nothing}</>;
  }
  if (view === 'final')
    return (
      <>
        {set}
        {' more is still settling' + o.settling}
      </>
    );
  if (view === 'settling')
    return (
      <>
        {set}
        {' of it is still settling' + o.settling}
      </>
    );
  return (
    <>
      {'An estimate. Final so far: '}
      <span className="a-amount">
        <Money v={o.sales.fin} />
      </span>
      .
    </>
  );
}

export function OverviewFigure({
  o,
  daily,
  shownView,
  swapping,
}: {
  o: Overview;
  /** reported sales by day (the soft area behind the figure) */
  daily: number[];
  /** what the figure shows (after the swap) */
  shownView: View;
  swapping: boolean;
}) {
  const v = o.valueFor('sales', shownView);
  return (
    <section className={cx('m-figure s-hero', swapping && 'is-swapping')} aria-labelledby="fig-label">
      <div className="s-hero__label">
        <h2 className="m-figure__label" id="fig-label">
          {LABEL[shownView]}
        </h2>
        <span aria-hidden="true">·</span>
        <span>{o.dates}</span>
        <InfoTip label="these sales">
          Sales Amazon reports for clicks on your creators&apos; links. A click&apos;s sales can still change for 14
          days (returns and late purchases), so the last 14 days are settling. Final figures stop changing.
        </InfoTip>
      </div>
      <p className={cx('m-figure__value s-hero__value a-amount', shownView === 'projected' && '-projected')}>
        {shownView === 'projected' ? <Estimate v={v} /> : <Money v={v} sym />}
      </p>
      <p className="m-figure__more s-hero__line">
        <span>
          <More o={o} view={shownView} />
        </span>
      </p>
      <HeroSpark values={daily} labels={o.days} split={o.finalDays} name="Sales by day" />
    </section>
  );
}

/** the days still inside their 14 day window, one by one: in the overview's details. Nothing to show once every day
    of the range is final. */
export function SettlingWindow({ o, daily }: { o: Overview; daily: number[] }) {
  const n = o.settleDays;
  if (n === 0) return null;
  const at = Array.from({ length: n }, (_x, k) => o.finalDays + k);
  return (
    <section className="m-tile m-settleWindow" aria-label="Sales still settling, day by day">
      <p className="m-settleWindow__title">Still settling, day by day</p>
      <ReadableWindow
        days={at.map((i) => ({
          label: o.days[i] + ', day ' + o.age(i) + ' of 14, ' + moneyText(daily[i]) + ' reported so far',
          age: o.age(i),
        }))}
        seven={n < 14}
        barLabel={n === 1 ? 'One day of clicks' : n + ' days of clicks, oldest first'}
        rest={
          <>
            <span>{o.days[o.finalDays]}</span>
            {n > 1 && <span>{o.days[o.range - 1]}</span>}
          </>
        }
      />
    </section>
  );
}

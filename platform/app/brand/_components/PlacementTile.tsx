'use client';
/* AIC Creator Platform: sales by placement on the overview: ranked rows with max-relative bars, each
   placement's share, and the sales per click line, redrawn for the view and the date range. */
import type { CSSProperties } from 'react';
import { Estimate, Money } from '@/components/ui/Money';
import { count, moneyText, sum } from '@/lib/format';
import type { Overview, View } from '@/lib/overview';
import { HIDDEN_LINKS_WHY } from '@/lib/placements';
import type { OverviewPlacement } from '@/lib/types';

const ICON = { mc: 'i-chat', mcg: 'i-chart', lib: 'i-bio', fb: 'i-tap', hid: 'i-link' } as const;
const mid = (name: string) => (name === 'Link-in-bio' ? 'link-in-bio' : name);

export function PlacementTile({ places, o, view }: { places: OverviewPlacement[]; o: Overview; view: View }) {
  /* a range with nothing final yet ranks on what is reported so far */
  const rank = (p: OverviewPlacement) => (view === 'final' && o.noneFinal ? p.rep : o.placeValue(p, view));
  const ranks = places.map(rank);
  const max = Math.max(...ranks);
  const total = sum(ranks);
  /* the bar's resting width class is the final view's, in tenths (the server's first paint) */
  const finMax = Math.max(...places.map((p) => p.fin));
  /* a brand with no figures yet: every share, bar and rate reads 0, never NaN */
  const div = (a: number, b: number) => (b ? a / b : 0);
  /* final sales over final days' clicks; with settling sales, over every click */
  const clicksOf = (p: OverviewPlacement) => (view === 'final' && !o.noneFinal ? p.finClicks : p.clicks);
  const each = (p: OverviewPlacement) => div(rank(p), clicksOf(p));
  const per = (p: OverviewPlacement) => moneyText(each(p));
  /* sales per click compares real placements that were used; links under 10 clicks are a mix of them */
  const best = places.filter((p) => p.id !== 'hid' && clicksOf(p) > 0).sort((a, b) => each(b) - each(a));
  const last = best[best.length - 1];
  const foot =
    best.length < 2 || !each(best[0])
      ? 'Sales per click compares here once two placements have clicks and one has sales.'
      : o.noneFinal
        ? best[0].name +
          ' has brought in ' +
          per(best[0]) +
          ' in sales per click so far, against ' +
          per(last) +
          ' for ' +
          mid(last.name) +
          '.'
        : best[0].name +
          ' earns ' +
          per(best[0]) +
          ' in sales per click, against ' +
          per(last) +
          ' for ' +
          mid(last.name) +
          '.';
  return (
    <section className="m-tile m-placements" aria-labelledby="pl-title">
      <div className="m-tile__head">
        <h2 className="m-tile__title" id="pl-title">
          Sales by placement
        </h2>
        <small>Share</small>
      </div>
      {places.map((p, idx) => {
        const v = o.placeValue(p, view);
        return (
          <div className="m-placements__row" key={p.id}>
            <span className="m-placements__name">
              <span className="a-iconTile">
                <svg className="a-svg" aria-hidden="true">
                  <use href={'#' + ICON[p.id]} />
                </svg>
              </span>
              <span className="m-placements__label">
                {p.name}
                <small>{count(p.clicks) + (p.clicks === 1 ? ' click' : ' clicks')}</small>
                <i
                  className={'m-placements__bar -v' + Math.round(div(p.fin, finMax) * 10) * 10}
                  style={{ '--v': div(ranks[idx], max).toFixed(3) } as CSSProperties}
                />
              </span>
            </span>
            <span className="m-placements__value">
              <span className={'a-amount' + (view === 'projected' ? ' -projected' : '')}>
                {view === 'projected' ? <Estimate v={v} /> : <Money v={v} />}
              </span>
              <small>
                {o.allFinal ? (
                  'Final'
                ) : view === 'final' ? (
                  <>
                    <span className="a-amount -settling">{'+$' + count(p.rep)}</span> settling
                  </>
                ) : view === 'settling' ? (
                  o.noneFinal ? (
                    'All still settling'
                  ) : (
                    <>
                      <span className="a-amount -settling">{'$' + count(p.rep)}</span> still settling
                    </>
                  )
                ) : (
                  '$' + count(p.fin + p.rep) + ' reported so far'
                )}
              </small>
            </span>
            <span className="m-placements__share">{Math.round(div(ranks[idx], total) * 100) + '%'}</span>
          </div>
        );
      })}
      <p className="m-placements__foot">{foot + (places.some((p) => p.id === 'hid') ? ' ' + HIDDEN_LINKS_WHY : '')}</p>
    </section>
  );
}

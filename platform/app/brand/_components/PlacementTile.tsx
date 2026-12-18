'use client';
/* AIC Creator Platform: sales by placement on the overview: ranked rows with max-relative bars, each
   placement's share, and the sales per click line, redrawn for the view and the date range. */
import type { CSSProperties } from 'react';
import { Estimate, Money } from '@/components/ui/Money';
import { count, moneyText, sum } from '@/lib/format';
import type { Overview, View } from '@/lib/overview';
import type { OverviewPlacement } from '@/lib/types';

const ICON = { mc: 'i-chat', mcg: 'i-chart', lib: 'i-bio', fb: 'i-tap' } as const;
const mid = (name: string) => (name === 'Link-in-bio' ? 'link-in-bio' : name);

export function PlacementTile({ places, o, view }: { places: OverviewPlacement[]; o: Overview; view: View }) {
  const ranks = places.map((p) => o.placeRank(p, view));
  const max = Math.max(...ranks);
  const total = sum(ranks);
  /* the bar's resting width class is the 30-day final view's, in tenths (the server's first paint) */
  const fin30 = Math.max(...places.map((p) => p.fin));
  /* a brand with no figures yet: every share, bar and rate reads 0, never NaN */
  const div = (a: number, b: number) => (b ? a / b : 0);
  const best = places.slice().sort((a, b) => div(o.placeRank(b, view), b.clicks) - div(o.placeRank(a, view), a.clicks));
  const per = (p: OverviewPlacement) => moneyText(div(o.placeRank(p, view), p.clicks * o.share.clk));
  const foot = o.noneFinal
    ? best[0].name +
      ' has brought in ' +
      per(best[0]) +
      ' in sales per click so far, against ' +
      per(best[2]) +
      ' for ' +
      mid(best[2].name) +
      '.'
    : best[0].name +
      ' earns ' +
      per(best[0]) +
      ' in sales per click, against ' +
      per(best[2]) +
      ' for ' +
      mid(best[2].name) +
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
        const rep = p.rep * o.share.rep;
        const fin = p.fin * o.share.fin;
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
                <small>{count(p.clicks * o.share.clk) + ' clicks'}</small>
                <i
                  className={'m-placements__bar -v' + Math.round(div(p.fin, fin30) * 10) * 10}
                  style={{ '--v': div(ranks[idx], max).toFixed(3) } as CSSProperties}
                />
              </span>
            </span>
            <span className="m-placements__value">
              <span className={'a-amount' + (view === 'projected' ? ' -projected' : '')}>
                {view === 'projected' ? <Estimate v={v} /> : <Money v={v} />}
              </span>
              <small>
                {view === 'final' ? (
                  <>
                    <span className="a-amount -settling">{'+$' + count(rep)}</span> settling
                  </>
                ) : view === 'settling' ? (
                  o.noneFinal ? (
                    'All still settling'
                  ) : (
                    <>
                      <span className="a-amount -settling">{'$' + count(rep)}</span> still settling
                    </>
                  )
                ) : (
                  '$' + count(fin + rep) + ' reported so far'
                )}
              </small>
            </span>
            <span className="m-placements__share">{Math.round(div(ranks[idx], total) * 100) + '%'}</span>
          </div>
        );
      })}
      <p className="m-placements__foot">{foot}</p>
    </section>
  );
}

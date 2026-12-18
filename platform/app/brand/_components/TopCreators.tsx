'use client';
/* AIC Creator Platform: top creators, as a ranked board. The placement chips (a select at 390) re-rank the board, and
   rows that change place slide to it: each row's old position is measured before the change and its move
   is played with the Web Animations API, over the CSS's own --d-sort and --ease-snap. */
import Link from 'next/link';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { FormPills } from '@/components/table/cells';
import { Icon } from '@/components/ui/Icon';
import { Estimate, Money } from '@/components/ui/Money';
import { count, moneyText } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/hooks/useMedia';
import type { Overview, Place, View } from '@/lib/overview';
import type { BrandOverviewData, OverviewCreator } from '@/lib/types';
import { Dropdown } from '@/components/ui/Dropdown';

const PLACES: { value: Place; label: string }[] = [
  { value: 'all', label: 'All placements' },
  { value: 'mc', label: 'ManyChat' },
  { value: 'mcg', label: 'ManyChat growth' },
  { value: 'fb', label: 'Facebook bio button' },
  { value: 'lib', label: 'Link-in-bio' },
];
/** rows on the board */
const SHOWN = 8;
const SALES_HEAD: Record<View, string> = {
  final: 'Final sales',
  settling: 'Sales, with settling',
  projected: 'Projected sales',
};

function Move({ by }: { by: number }) {
  if (by > 0)
    return (
      <span role="cell" className="m-board__move -up">
        <Icon name="i-up" />
        {by}
        <span className="sr-only">{' ' + (by === 1 ? 'place' : 'places') + ' up'}</span>
      </span>
    );
  if (by < 0)
    return (
      <span role="cell" className="m-board__move -down">
        <Icon name="i-down" />
        {Math.abs(by)}
        <span className="sr-only">{' ' + (by === -1 ? 'place' : 'places') + ' down'}</span>
      </span>
    );
  return (
    <span role="cell" className="m-board__move">
      <Icon name="i-flat" />
      <span className="sr-only">No change</span>
    </span>
  );
}

/** slide each row from where it was to where it is now, after a re-rank */
function useFlip(order: string) {
  const rows = useRef(new Map<string, HTMLElement>());
  const tops = useRef(new Map<string, number>());
  const first = useRef(true);
  useLayoutEffect(() => {
    const before = tops.current;
    const now = new Map<string, number>();
    rows.current.forEach((el, id) => now.set(id, el.getBoundingClientRect().top));
    if (!first.current && !prefersReducedMotion()) {
      const cs = window.getComputedStyle(document.documentElement);
      const duration =
        parseFloat(cs.getPropertyValue('--d-sort')) *
          (cs.getPropertyValue('--d-sort').trim().endsWith('ms') ? 1 : 1000) || 400;
      const easing = cs.getPropertyValue('--ease-snap').trim() || 'ease';
      rows.current.forEach((el, id) => {
        const dy = (before.get(id) ?? 0) - (now.get(id) ?? 0);
        if (before.has(id) && dy)
          el.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration, easing });
      });
    }
    first.current = false;
    tops.current = now;
  }, [order]);
  return (id: string) => (el: HTMLElement | null) => {
    if (el) rows.current.set(id, el);
    else rows.current.delete(id);
  };
}

export function TopCreators({
  data,
  o,
  view,
  place,
  onPlace,
  legend,
}: {
  data: BrandOverviewData;
  o: Overview;
  view: View;
  place: Place;
  onPlace: (p: Place) => void;
  legend: ReactNode;
}) {
  const C = data.creators;
  /* a range with nothing final yet ranks on what is reported so far; equal sales go to the one with more clicks */
  const ranked: View = view === 'final' && o.noneFinal ? 'settling' : view;
  const key = (c: OverviewCreator) => o.creator.sales(c, place, ranked);
  const order = C.map((_c, i) => i)
    .filter((i) => key(C[i]) !== 0 || o.creator.clicks(C[i], place) > 0)
    .sort((a, b) => key(C[b]) - key(C[a]) || o.creator.clicks(C[b], place) - o.creator.clicks(C[a], place))
    .slice(0, SHOWN);
  /* each one's place a week ago among the same creators; equal then, they keep today's order, so nobody "moves"
     without a change in sales */
  const before = order
    .map((ci, pos) => ({ ci, pos, was: o.creator.weekAgo(C[ci], place, ranked) }))
    .sort((a, b) => b.was - a.was || a.pos - b.pos)
    .map((x) => x.ci);
  /* the top tenth of all the brand's creators, marked at the row's edge (nobody, under ten creators) */
  const tier = Math.floor(data.creatorCount / 10);
  const rowRef = useFlip(order.join(',') + '|' + view + '|' + place + '|' + o.range);

  return (
    <section className="m-tile o-topCreators" aria-labelledby="tc-title">
      <div className="o-topCreators__head">
        <h2 className="o-topCreators__title" id="tc-title">
          Top creators
        </h2>
        <div className="o-topCreators__chips" role="group" aria-label="Placement">
          {PLACES.map((p) => (
            <button
              key={p.value}
              className="a-chip"
              type="button"
              aria-pressed={p.value === place ? 'true' : 'false'}
              onClick={() => p.value !== place && onPlace(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <Dropdown
          className="-pill o-topCreators__select"
          label="Placement"
          value={place}
          onChange={(v) => onPlace(v as Place)}
          options={PLACES.map((p) => ({ value: p.value, label: p.label }))}
        />
        <Link className="a-link o-topCreators__all" href="/brand/creators">
          {'All ' + data.creatorCount + ' creators'}
        </Link>
      </div>
      <div className="m-board" role="table" aria-label={'Top creators, ' + o.dates}>
        <div role="rowgroup">
          <div className="m-board__row -head" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Creator</span>
            <span className="m-board__form" role="columnheader">
              Form, last 6 weeks
            </span>
            <span className="m-board__move" role="columnheader">
              Move
            </span>
            <span className="m-board__num -clicks" role="columnheader">
              Clicks
            </span>
            <span className="m-board__num -purchases" role="columnheader">
              Purchases
            </span>
            <span className="m-board__num" role="columnheader">
              {SALES_HEAD[view]}
            </span>
          </div>
        </div>
        {order.length === 0 && <p className="m-board__none">No clicks or sales here in these days.</p>}
        <div className="m-board__rows" role="rowgroup">
          {order.map((ci, pos) => {
            const c = C[ci];
            const rank = pos + 1;
            const s = o.creator.sales(c, place, view);
            return (
              <div
                key={'c' + ci}
                ref={rowRef('c' + ci)}
                className={rank <= tier ? 'm-board__row -tier' : 'm-board__row'}
                role="row"
              >
                <span className="m-board__rank" role="cell">
                  {rank}
                </span>
                <span className="m-board__who" role="cell">
                  {c.img ? (
                    /* eslint-disable-next-line @next/next/no-img-element -- a fixed-size mark or avatar with its own srcset; images are unoptimized (next.config.ts) */
                    <img
                      className="a-avatar"
                      src={data.imageBase + c.img}
                      width="96"
                      height="96"
                      alt=""
                      decoding="async"
                    />
                  ) : (
                    <span className="a-initials" aria-hidden="true">
                      {c.n
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((w) => w[0]!.toUpperCase())
                        .join('')}
                    </span>
                  )}
                  <span>
                    <a className="m-board__name" href={data.creatorHref + encodeURIComponent(c.n)}>
                      {c.n}
                    </a>
                    <small>{'@' + c.h}</small>
                  </span>
                </span>
                <span className="m-board__form" role="cell">
                  <FormPills values={c.form[place]} weeks={data.formWeeks} />
                </span>
                <Move by={before.indexOf(ci) - pos} />
                <span className="m-board__num -clicks" role="cell">
                  {count(o.creator.clicks(c, place))}
                </span>
                <span className="m-board__num -purchases" role="cell">
                  {count(o.creator.purchases(c, place, view))}
                </span>
                <span className="m-board__num" role="cell">
                  {view === 'projected' ? (
                    <span className="a-amount -projected">
                      <Estimate v={s} />
                    </span>
                  ) : view === 'settling' && o.noneFinal ? (
                    <span className="a-amount -settling">
                      <Money v={s} />
                    </span>
                  ) : view === 'settling' ? (
                    <>
                      <span className="a-amount">
                        <Money v={s} />
                      </span>
                      <small>
                        <span className="a-amount -settling">{moneyText(o.creator.settling(c, place))}</span> settling
                      </small>
                    </>
                  ) : (
                    <span className="a-amount">
                      <Money v={s} />
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {tier > 0 && order.length > 0 && (
        <p className="m-board__legend">
          <span className="m-board__key">
            <i className="-tier" />
            Top 10% of creators
          </span>
        </p>
      )}
      {legend}
    </section>
  );
}

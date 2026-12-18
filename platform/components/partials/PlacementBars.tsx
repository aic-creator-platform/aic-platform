/* AIC Creator Platform: sales by placement, ranked by final sales with max-relative bars, the share of
   each and the sales per click line: /brand/placements and the pictures of the tile on Home, request access and
   brand onboarding. The overview's own tile redraws for each view and range (app/brand/_components/PlacementTile).
   Figures come from getBrandOverview (lib/data/brand.ts). */
import { Money } from '@/components/ui/Money';
import { count, dollars, moneyText, sum } from '@/lib/format';
import { HIDDEN_LINKS_WHY } from '@/lib/placements';
import type { OverviewPlacement } from '@/lib/types';

const ICON = { mc: 'i-chat', mcg: 'i-chart', lib: 'i-bio', fb: 'i-tap', hid: 'i-link' } as const;

/** last 30 days, final view: share of final sales, bar width in tenths of the best placement, sales per click */
function figures(places: OverviewPlacement[]) {
  const total = sum(places.map((p) => p.fin));
  const max = Math.max(...places.map((p) => p.fin));
  /* a brand with no final sales yet: shares and bars read 0, never NaN */
  const per = (p: OverviewPlacement) => (p.finClicks ? p.fin / p.finClicks : 0);
  /* real placements that were used: links under 10 clicks are a mix of them */
  const perClick = places.filter((p) => p.id !== 'hid' && p.finClicks > 0).sort((a, b) => per(b) - per(a));
  const best = perClick[0],
    worst = perClick[perClick.length - 1];
  const mid = (name: string) => (name === 'Link-in-bio' ? 'link-in-bio' : name);
  return {
    rows: places.map((p) => ({
      ...p,
      share: total ? Math.round((p.fin / total) * 100) : 0,
      bar: '-v' + (max ? Math.round((p.fin / max) * 10) * 10 : 0),
    })),
    foot:
      (!total || perClick.length < 2
        ? 'Sales per click shows here once sales are final.'
        : best.name +
          ' earns ' +
          moneyText(per(best)) +
          ' in sales per click, against ' +
          moneyText(per(worst)) +
          ' for ' +
          mid(worst.name) +
          '.') + (places.some((p) => p.id === 'hid') ? ' ' + HIDDEN_LINKS_WHY : ''),
  };
}

/** `picture`: a picture of the tile inside an aria-hidden crop (Home, request access, brand onboarding), so the
    icons carry no aria-hidden of their own; `foot` adds the sales per click line. */
export function PlacementBars({
  places,
  picture = false,
  foot = !picture,
}: {
  places: OverviewPlacement[];
  picture?: boolean;
  foot?: boolean;
}) {
  const f = figures(places);
  return (
    <>
      {f.rows.map((p) => (
        <div className="m-placements__row" key={p.id}>
          <span className="m-placements__name">
            <span className="a-iconTile">
              <svg className="a-svg" {...(picture ? {} : { 'aria-hidden': 'true' as const })}>
                <use href={'#' + ICON[p.id]} />
              </svg>
            </span>
            <span className="m-placements__label">
              {p.name}
              <small>{count(p.clicks) + ' clicks'}</small>
              <i className={'m-placements__bar ' + p.bar} />
            </span>
          </span>
          <span className="m-placements__value">
            <span className="a-amount">
              <Money v={p.fin} />
            </span>
            <small>
              <span className="a-amount -settling">{'+' + dollars(p.rep)}</span> settling
            </small>
          </span>
          <span className="m-placements__share">{p.share + '%'}</span>
        </div>
      ))}
      {foot && <p className="m-placements__foot">{f.foot}</p>}
    </>
  );
}

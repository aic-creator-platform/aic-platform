/* AIC Creator Platform: the brand overview's figures, from getBrandOverview (lib/data/brand.ts). Pure, so the
   server's first paint (the admin's brand detail, the overview crop) and the overview's own views agree.

   The data holds exactly the days chosen, whatever the range: days before `finalDays` are final; the rest are still
   settling, with a projection of where each settling day will end up. Every placement's and creator's figure is its
   own for those days. Nothing here is scaled from another range or worked back from an average. */
import { sum, withEstimate } from '@/lib/format';
import type { BrandOverviewData, OverviewCreator, OverviewPlacement, PlaceKey } from '@/lib/types';

export type Metric = keyof BrandOverviewData['series'];
export type View = 'final' | 'settling' | 'projected';
/** what the board can be ranked by: all placements, or one ('hid' is no placement of its own) */
export type Place = 'all' | Exclude<PlaceKey, 'hid'>;
/** every placement key, in the order screens list them; 'hid' is the links Amazon still hides (under 10 clicks) */
export const PLACE_KEYS: PlaceKey[] = ['mc', 'mcg', 'lib', 'fb', 'hid'];
/** the days until a click's sales are final */
const WINDOW_DAYS = 14;

/** final (the days whose 14-day window has closed) and settling totals for a metric */
export function totals(d: BrandOverviewData, m: Metric): { fin: number; set: number } {
  return { fin: sum(d.series[m], 0, d.finalDays), set: sum(d.series[m], d.finalDays) };
}

export const FUNNEL: { m: Metric; label: string; money: boolean; chart: string }[] = [
  { m: 'clicks', label: 'Clicks', money: false, chart: 'Clicks by day' },
  { m: 'dpv', label: 'Detail page views', money: false, chart: 'Detail page views by day' },
  { m: 'atc', label: 'Add to carts', money: false, chart: 'Add to carts by day' },
  { m: 'purchases', label: 'Purchases', money: false, chart: 'Purchases by day' },
  { m: 'units', label: 'Units sold', money: false, chart: 'Units sold by day' },
  { m: 'sales', label: 'Sales', money: true, chart: 'Sales by day' },
];

export const METRIC = Object.fromEntries(FUNNEL.map((f) => [f.m, f])) as Record<Metric, (typeof FUNNEL)[number]>;

/** everything the overview shows for the days in the data */
export function overviewFor(d: BrandOverviewData) {
  const n = d.days.length;
  const FIN = d.finalDays;
  const proj = (m: Exclude<Metric, 'clicks'>) => d.projected[m];

  function rangeTotals(m: Metric) {
    const { fin, set } = totals(d, m);
    return { fin, set, proj: m === 'clicks' ? set : sum(proj(m)) };
  }
  const sales = rangeTotals('sales');

  function valueFor(m: Metric, view: View): number {
    const t = rangeTotals(m);
    if (m === 'clicks') return t.fin + t.set;
    if (view === 'final') return t.fin;
    if (view === 'settling') return t.fin + t.set;
    return t.fin + t.proj;
  }

  const pick = (view: View, fin: number, rep: number, projected: number) =>
    view === 'final' ? fin : view === 'settling' ? fin + rep : fin + projected;

  const keysFor = (place: Place): PlaceKey[] => (place === 'all' ? PLACE_KEYS : [place]);
  const over = (place: Place, f: (k: PlaceKey) => number) => keysFor(place).reduce((s, k) => s + f(k), 0);
  const creator = {
    sales: (c: OverviewCreator, place: Place, view: View) =>
      over(place, (k) => pick(view, c.fin[k], c.rep[k], c.proj[k])),
    /** what Amazon has reported: no estimate, so Projected counts the purchases so far */
    purchases: (c: OverviewCreator, place: Place, view: View) =>
      over(place, (k) => c.buyFin[k] + (view === 'final' ? 0 : c.buyRep[k])),
    settling: (c: OverviewCreator, place: Place) => over(place, (k) => c.rep[k]),
    clicks: (c: OverviewCreator, place: Place) => over(place, (k) => c.clk[k]),
    /** sales in the same number of days, ending a week earlier, as they stood by the view */
    weekAgo: (c: OverviewCreator, place: Place, view: View) =>
      over(place, (k) => (view === 'final' ? c.thenFin[k] : c.thenAll[k])),
  };

  return {
    range: n,
    days: d.days,
    finalDays: FIN,
    /** "Nov 3 to Dec 2" */
    dates: n > 1 ? d.days[0] + ' to ' + d.days[n - 1] : d.days[0],
    /** how many of the days are still settling, and which: "in the last 14 days", or "from Dec 1 to Dec 5" */
    settleDays: n - FIN,
    settling:
      n === FIN
        ? ''
        : d.sinceEnd === 1
          ? n - FIN === 1
            ? ' from yesterday’s clicks.'
            : ' from clicks in the last ' + (n - FIN) + ' days.'
          : ' from clicks ' + (n - FIN === 1 ? 'on ' : d.days[FIN] + ' to ') + d.days[n - 1] + '.',
    /** every day of the range is still inside its window (Last 7 and Last 14 days) */
    noneFinal: FIN === 0,
    /** every day is final (last month, once it has closed) */
    allFinal: FIN === n,
    sales,
    totals: rangeTotals,
    valueFor,
    /** the percent change on the comparison, or null when there is none (or nothing to compare with) */
    change: (m: Metric): number | null => d.change[m],
    compareDates: d.compareDates,
    /** how far into its 14 days day i is */
    age: (i: number) => Math.min(WINDOW_DAYS, d.sinceEnd + n - 1 - i),
    series: (m: Metric) => d.series[m],
    /** the series with its settling days replaced by the estimate (null for clicks) */
    projected: (m: Metric) => (m === 'clicks' ? null : withEstimate(d.series[m], proj(m), FIN)),
    /** the estimate for one settling day */
    estimateAt: (m: Exclude<Metric, 'clicks'>, i: number) => proj(m)[i - FIN],
    placeValue: (pl: OverviewPlacement, view: View) => pick(view, pl.fin, pl.rep, pl.proj),
    creator,
  };
}

export type Overview = ReturnType<typeof overviewFor>;

/* AIC Creator Platform: the brand overview's figures, from getBrandOverview's series. Pure, so the server's first
   paint (the admin's brand detail, the overview crop) and the overview's own views and date ranges agree.

   A range is the last N days (7, 14 or 30). Days before `finalDays` are final; the rest are still settling, with
   a projection of where each settling day will end up. Placements and creators have no daily split in the
   stand-in data, so a shorter range scales their 30-day figures by the range's share of each total. */
import { sum, withEstimate } from '@/lib/format';
import type { BrandOverviewData, OverviewCreator, OverviewPlacement, PlaceKey } from '@/lib/types';

export type Metric = keyof BrandOverviewData['series'];
export type View = 'final' | 'settling' | 'projected';
export type Place = 'all' | PlaceKey;
/** every placement key, in the order screens list them */
export const PLACE_KEYS: PlaceKey[] = ['mc', 'mcg', 'lib', 'fb'];

/** final (the days whose 14-day window has closed) and settling totals for a metric, last 30 days */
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

/** everything the overview shows for one date range */
export function overviewFor(d: BrandOverviewData, days: number) {
  /* a range longer than the 30-day series (Last quarter) reads as its last 30 days */
  const range = Math.max(1, Math.min(30, Math.round(days) || 30));
  const FIN = d.finalDays;
  const from = 30 - range;
  const proj = (m: Exclude<Metric, 'clicks'>) => d.projected[m];

  function rangeTotals(m: Metric, days = range) {
    const all = d.series[m];
    const a = 30 - days;
    const s0 = Math.max(a, FIN);
    const fin = a < FIN ? sum(all, a, FIN) : 0;
    const set = sum(all, s0);
    const pr = m === 'clicks' ? set : sum(proj(m), s0 - FIN);
    return { fin, set, proj: pr };
  }

  const sales = rangeTotals('sales');
  const sales30 = rangeTotals('sales', 30);
  const clicks = rangeTotals('clicks');
  const clicks30 = rangeTotals('clicks', 30);
  /* a brand with no figures yet divides nothing by nothing: its shares are 0, never NaN */
  const ratio = (a: number, b: number) => (b ? a / b : 0);
  const share = {
    fin: ratio(sales.fin, sales30.fin),
    rep: ratio(sales.set, sales30.set),
    proj: ratio(sales.proj, sales30.proj),
    clk: ratio(clicks.fin + clicks.set, clicks30.fin + clicks30.set),
  };
  /* Last 7 and Last 14 days have nothing final yet */
  const noneFinal = sales.fin === 0;

  function valueFor(m: Metric, view: View): number {
    const t = rangeTotals(m);
    if (m === 'clicks') return t.fin + t.set;
    if (view === 'final') return t.fin;
    if (view === 'settling') return t.fin + t.set;
    return t.fin + t.proj;
  }

  /** the percent change on the previous period of the same length (a shorter range compares its own days) */
  function change(m: Metric): number {
    if (range === 30) return d.change30[m];
    const now = sum(d.series[m], from);
    const before = sum(d.series[m], Math.max(0, from - range), from);
    return before ? Math.round(((now - before) / before) * 100) : 0;
  }

  /* placements: inside the 14 days nothing is final yet, so bars, shares and sales per click rank on what is
     reported so far */
  function placeValue(pl: OverviewPlacement, view: View): number {
    return view === 'final'
      ? pl.fin * share.fin
      : view === 'settling'
        ? pl.fin * share.fin + pl.rep * share.rep
        : pl.fin * share.fin + pl.proj * share.proj;
  }
  function placeRank(pl: OverviewPlacement, view: View): number {
    return share.fin ? placeValue(pl, view) : pl.rep * share.rep;
  }

  const keysFor = (place: Place): PlaceKey[] => (place === 'all' ? PLACE_KEYS : [place]);
  const part = (c: OverviewCreator, k: PlaceKey, view: View) =>
    c.fin[k] * share.fin +
    (view === 'settling' ? c.rep[k] * share.rep : view === 'projected' ? c.proj[k] * share.proj : 0);
  const creator = {
    sales: (c: OverviewCreator, place: Place, view: View) => keysFor(place).reduce((s, k) => s + part(c, k, view), 0),
    purchases: (c: OverviewCreator, place: Place, view: View) =>
      keysFor(place).reduce((s, k) => s + Math.round(part(c, k, view) / d.aov), 0),
    settling: (c: OverviewCreator, place: Place) => keysFor(place).reduce((s, k) => s + c.rep[k] * share.rep, 0),
    clicks: (c: OverviewCreator, place: Place) => keysFor(place).reduce((s, k) => s + c.clk[k] * share.clk, 0),
  };

  return {
    range,
    from,
    days: d.days,
    finalDays: FIN,
    /** "Nov 3 to Dec 2" */
    dates: d.days[from] + ' to ' + d.days[29],
    /** "in the last N days": the range or 14, whichever is smaller */
    settleDays: Math.min(range, 14),
    noneFinal,
    sales,
    totals: rangeTotals,
    share,
    valueFor,
    change,
    /** the series the chart draws, from the range's first day */
    series: (m: Metric) => d.series[m].slice(from),
    /** the full series with its settling days replaced by the estimate (null for clicks) */
    projected: (m: Metric) => (m === 'clicks' ? null : withEstimate(d.series[m], proj(m), FIN).slice(from)),
    /** the estimate for one settling day (i counts from Nov 3) */
    estimateAt: (m: Exclude<Metric, 'clicks'>, i: number) => proj(m)[i - FIN],
    placeValue,
    placeRank,
    creator,
  };
}

export type Overview = ReturnType<typeof overviewFor>;

'use client';
/* AIC Creator Platform: the brand overview. Final, Settling and Projected views (?view=), the date range from the
   top bar, the funnel tiles that switch the chart, the chart you can scrub, sales by placement and the top
   creators board; Export CSV and Share report.

   The toggle, the tiles and the URL answer at once. The figures fade out, change and fade back (180ms), so
   during a swap the sections keep showing the view they had (`swap` holds it).

   The days chosen are in the address (?from=, ?to=, ?vs=): the server reads the figures for exactly those days, and
   the old ones stay, faded, with their own dates on them until the new ones arrive. */
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { PanelTrigger } from '@/components/chrome/Panels';
import { useDateRange, useOfferDateRange } from '@/components/providers/DateRangeProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/ui/Icon';
import { Seg } from '@/components/ui/Seg';
import { Dropdown } from '@/components/ui/Dropdown';
import { useRouter } from 'next/navigation';
import { copyText, downloadText, toCsv } from '@/lib/client/files';
import { prefersReducedMotion } from '@/lib/hooks/useMedia';
import { addDays, presetSpan, rangeOf } from '@/lib/range';
import { replaceSearch, useSearchParam } from '@/lib/hooks/useUrl';
import { overviewFor, type Metric, type Place, type View } from '@/lib/overview';
import type { BrandOverviewData } from '@/lib/types';
import { FunnelTiles } from './FunnelTiles';
import { OverviewChart } from './OverviewChart';
import { OverviewFigure, SettlingWindow, VIEWS } from './OverviewFigure';
import { PlacementTile } from './PlacementTile';
import { TopCreators } from './TopCreators';

const SWAP_MS = 180;
const isView = (v: string | null): v is View => v === 'final' || v === 'settling' || v === 'projected';

export function BrandOverview({ data, legend }: { data: BrandOverviewData; legend: ReactNode }) {
  const toast = useToast();
  const router = useRouter();
  const range = useOfferDateRange();
  const { compare, setRange, setCompare } = useDateRange();
  const [loading, startLoading] = useTransition();
  const param = useSearchParam('view');
  const [picked, setPicked] = useState<View | null>(null);
  const view: View = picked ?? (isView(param) ? param : 'final');
  const [metric, setMetric] = useState<Metric>('sales');
  const [place, setPlace] = useState<Place>('all');

  /* what the figure, tiles, chart, placements and board show while a swap is under way */
  const [swap, setSwap] = useState<View | null>(null);
  const [chartSwap, setChartSwap] = useState<Metric | null>(null);
  const timers = useRef({ swap: 0, chart: 0 });
  const shownView = swap ?? view;
  const o = overviewFor(data);
  const fading = swap !== null || loading;

  function startSwap(from: View) {
    if (prefersReducedMotion()) return;
    setSwap((s) => s ?? from);
    window.clearTimeout(timers.current.swap);
    timers.current.swap = window.setTimeout(() => setSwap(null), SWAP_MS);
  }

  function chooseView(v: View) {
    startSwap(view);
    setPicked(v);
    replaceSearch({ view: v === 'final' ? null : v });
  }

  function chooseMetric(m: Metric) {
    if (m === metric) return;
    if (!prefersReducedMotion()) {
      setChartSwap((s) => s ?? metric);
      window.clearTimeout(timers.current.chart);
      timers.current.chart = window.setTimeout(() => setChartSwap(null), SWAP_MS);
    }
    setMetric(m);
  }

  /* The address and the date picker say the same thing. When the figures change (the first paint, Back), the picker
     takes their days; when the picker changes, the address asks for its days. Last 7 and Last 14 days have nothing
     final, so they open on Settling. */
  const had = [data.span.start, data.span.end, data.compare].join('|');
  const wants = [range.start, range.end, compare].join('|');
  const seen = useRef({ had: '', wants: '' });
  useEffect(() => {
    if (had !== seen.current.had) {
      seen.current = { had, wants: had };
      if (wants !== had) {
        setRange(rangeOf(data.span));
        setCompare(data.compare);
      }
      return;
    }
    if (wants === seen.current.wants) return;
    seen.current.wants = wants;
    if (wants === had) return;
    const u = new URL(window.location.href);
    const usual = presetSpan('last30');
    if (range.start === usual.start && range.end === usual.end) {
      u.searchParams.delete('from');
      u.searchParams.delete('to');
    } else {
      u.searchParams.set('from', range.start);
      u.searchParams.set('to', range.end);
    }
    if (compare === 'previous') u.searchParams.delete('vs');
    else u.searchParams.set('vs', compare);
    /* a day is final 14 full days after it: nothing in the range is when its first day isn't */
    const settling = view === 'final' && range.start > addDays(usual.end, -14);
    if (settling) u.searchParams.set('view', 'settling');
    startLoading(() => {
      if (settling) setPicked('settling');
      router.push(u.pathname + u.search + u.hash, { scroll: false });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the figures' days or the picker's change
  }, [had, wants]);

  useEffect(() => {
    const t = timers.current;
    return () => {
      window.clearTimeout(t.swap);
      window.clearTimeout(t.chart);
    };
  }, []);

  function exportCsv() {
    const rows: (string | number)[][] = [];
    for (let i = 0; i < o.range; i++) {
      const s = data.series;
      rows.push([
        addDays(data.span.start, i),
        s.clicks[i],
        s.dpv[i],
        s.atc[i],
        s.purchases[i],
        s.units[i],
        s.sales[i].toFixed(2),
        i < data.finalDays ? 'Final' : 'Settling, day ' + o.age(i) + ' of 14',
      ]);
    }
    const head = 'Date,Clicks,Detail page views,Add to carts,Purchases,Units sold,Sales,Status';
    downloadText(head + '\r\n' + toCsv(rows), data.csvName + o.dates.toLowerCase().replace(/ /g, '-') + '.csv');
    toast('Your CSV is downloading.');
  }

  /** this report's address with its days written out, so it shows the same figures whenever it is opened */
  function shareUrl(): string {
    const u = new URL(window.location.href);
    u.searchParams.delete('as');
    u.searchParams.set('from', data.span.start);
    u.searchParams.set('to', data.span.end);
    return u.href;
  }

  async function share() {
    toast(
      (await copyText(shareUrl()))
        ? 'Report link copied.'
        : "The link didn't copy. Copy it from your browser's address bar.",
    );
  }

  return (
    <div className="o-appCol">
      {/* simpler screens: a quiet toolbar, the hero, one row of figures and the chart they switch; the
         settling window, placements and top creators wait under Show details */}
      <div className="o-overviewHead">
        <h1 className="u-title sr-only">Overview</h1>
        <div className="o-overviewHead__seg">
          <Seg options={VIEWS} value={view} onChange={chooseView} label="Show sales as" />
        </div>
        {data.campaigns && data.campaigns.length > 1 && (
          <Dropdown
            className="-pill o-overviewHead__campaign"
            label="Campaign"
            value={data.campaign ?? 'all'}
            onChange={(v) => {
              // the server reads the campaign's figures: a navigation, keeping the rest of the address
              const u = new URL(window.location.href);
              if (v === 'all') u.searchParams.delete('campaign');
              else u.searchParams.set('campaign', v);
              router.push(u.pathname + u.search + u.hash);
            }}
            options={[
              { value: 'all', label: 'All campaigns' },
              ...data.campaigns.map((c) => ({ value: c.slug, label: c.name })),
            ]}
          />
        )}
        <PanelTrigger
          panel="panel-range"
          className="o-overviewHead__range"
          aria-label={'Date range, ' + range.label.toLowerCase()}
        >
          <span>{o.dates}</span>
          <Icon name="i-chev" />
        </PanelTrigger>
        <div className="o-overviewHead__actions">
          <button
            className="a-button -secondary o-overviewHead__export"
            type="button"
            aria-label="Export CSV"
            onClick={exportCsv}
          >
            <Icon name="i-download" />
            <span className="a-button__text" aria-hidden="true">
              Export CSV
            </span>
          </button>
          <button className="a-button -primary o-overviewHead__share" type="button" onClick={share}>
            <Icon name="i-link" />
            Share report
          </button>
        </div>
      </div>
      <OverviewFigure o={o} daily={data.series.sales} shownView={shownView} swapping={fading} />
      <FunnelTiles o={o} view={shownView} metric={metric} onMetric={chooseMetric} />
      <OverviewChart o={o} view={shownView} metric={chartSwap ?? metric} swapping={fading || chartSwap !== null} />
      <details className="s-details">
        <summary>
          <span className="s-details__btn">
            <span className="s-details__more">Show details</span>
            <span className="s-details__less">Hide details</span>
            <Icon name="i-chev" />
          </span>
        </summary>
        <div className="s-details__body">
          <div className="o-overviewMore">
            <PlacementTile places={data.placements} o={o} view={shownView} />
            <SettlingWindow o={o} daily={data.series.sales} />
          </div>
          <TopCreators data={data} o={o} view={shownView} place={place} onPlace={setPlace} legend={legend} />
        </div>
      </details>
    </div>
  );
}

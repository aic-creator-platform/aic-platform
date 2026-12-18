import type { Metadata } from 'next';
import { DateRangeProvider } from '@/components/providers/DateRangeProvider';
import { Bars } from '@/components/table/Bars';
import { QuietTable } from '@/components/table/QuietTable';
import { DateRangeButton } from '@/components/ui/DateRange';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import type { TableData } from '@/lib/types';
import { RangeKpis } from './_components/RangeKpis';
import { TrendPeriods } from './_components/TrendPeriods';
import { getTrendDays, getTrends, listCohorts } from '@/lib/data';
import { requireArea } from '@/lib/server/viewer';
import { db } from '@/lib/server/db';
import { brands as brandsTable } from '@/db/schema';
import { asc, isNull } from 'drizzle-orm';
import { BrandFilter } from './_components/BrandFilter';

export const metadata: Metadata = {
  title: 'Analytics: AIC Creator Platform',
  description: 'Trends and creator cohorts across all brands.',
  robots: { index: false },
};

function Trends({ data, per, label, lead }: { data: TableData; per?: string; label: string; lead: string }) {
  return (
    <>
      <div className="m-trends">
        {['Sales', 'Clicks', 'Creator earnings'].map((col) => (
          <section className="m-card m-trend" key={col}>
            <h2 className="m-trend__title">{col}</h2>
            <Bars data={data} col={col} per={per} />
          </section>
        ))}
      </div>
      <p className="m-trends__legend" aria-hidden="true">
        <span className="m-chartTile__key">
          <i className="-bar" />
          Final
        </span>
        <span className="m-chartTile__key">
          <i className="-barSet" />
          Still settling
        </span>
        <span className="m-chartTile__key">
          <i className="-barOut" />
          Outside the chosen range
        </span>
      </p>
      <QuietTable
        data={data}
        label={label}
        settlerow="Style"
        cols={lead + ':lead|Sales:money|Clicks:num|Creator earnings:money|Style:pill'}
      />
    </>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string | string[] }> }) {
  await requireArea('admin');
  const all = await db()
    .select({ id: brandsTable.id, slug: brandsTable.slug, name: brandsTable.name })
    .from(brandsTable)
    .where(isNull(brandsTable.archivedAt))
    .orderBy(asc(brandsTable.name));
  const asked = (await searchParams).brand;
  const brand = all.find((b) => b.slug === (Array.isArray(asked) ? asked[0] : asked)) ?? null;
  const [days, weekly, monthly, cohorts] = await Promise.all([
    getTrendDays(brand?.id ?? null),
    getTrends('weekly', brand?.id ?? null),
    getTrends('monthly', brand?.id ?? null),
    listCohorts(),
  ]);
  const who = brand ? brand.name : 'all brands';
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <DateRangeProvider>
        <div className="t-app t-adminAnalytics">
          <div className="o-appCol">
            <div className="o-pageHead m-headRange">
              <h1 className="u-title">Analytics</h1>
              <DateRangeButton />
            </div>
            <Tabs ids={['trends', 'cohorts']}>
              <div className="m-tabs" role="tablist" aria-label="Analytics">
                <Tab id="trends" panel="p-tr" className="m-tabs__tab">
                  Trends
                </Tab>
                <Tab id="cohorts" panel="p-co" className="m-tabs__tab">
                  Cohorts
                </Tab>
              </div>
              <TabPanel className="m-tabPanel" id="p-tr" tab="trends">
                <p className="o-pageHead__intro -flush">
                  Sales, clicks and creator earnings by week, across all brands or for one.
                </p>
                <RangeKpis days={days} />
                <TrendPeriods
                  brandSelect={<BrandFilter brands={all} value={brand?.slug ?? 'all'} />}
                  weekly={<Trends data={weekly} label={'Weekly trends, ' + who} lead="Week" />}
                  monthly={<Trends data={monthly} per="month" label={'Monthly trends, ' + who} lead="Month" />}
                />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-co" tab="cohorts">
                <p className="o-pageHead__intro -flush">
                  Creators grouped by the month they joined. Each row follows that group&apos;s sales in the months
                  after.
                </p>
                <QuietTable
                  data={cohorts}
                  label="Cohorts"
                  cols="Joined:lead|Creators:num|Month 1:money|Month 2:money|Month 3:money|Month 4:money|Month 5:money|Month 6:money"
                  heat="Month 1|Month 2|Month 3|Month 4|Month 5|Month 6"
                />
                <p className="m-heatKey" aria-hidden="true">
                  <span>Less</span>
                  <i style={{ opacity: 0.15 }} />
                  <i style={{ opacity: 0.35 }} />
                  <i style={{ opacity: 0.6 }} />
                  <i style={{ opacity: 0.85 }} />
                  <span>More sales</span>
                </p>
              </TabPanel>
            </Tabs>
          </div>
        </div>
      </DateRangeProvider>
    </main>
  );
}

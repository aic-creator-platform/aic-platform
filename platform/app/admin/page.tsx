import type { Metadata } from 'next';
import { HeroSpark } from '@/components/ui/HeroSpark';
import { Icon } from '@/components/ui/Icon';
import { InfoTip } from '@/components/ui/InfoTip';
import { Money } from '@/components/ui/Money';
import { ReadableWindow } from '@/components/ui/WindowBar';
import { windowDayLabel } from '@/lib/tones';
import { getAdminOverview, getReportingPeriod } from '@/lib/data';
import { countDidntPost } from '@/lib/data/media';
import { count, dollars, moneyText, rangeLabel } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';
import { SyncRetry } from './_components/SyncRetry';

export const metadata: Metadata = {
  title: 'Overview, all brands: AIC Creator Platform',
  description: 'Creator earnings owed, sales and clicks across every brand, sync health and what needs action.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const [o, period, didntPost] = await Promise.all([getAdminOverview(), getReportingPeriod(), countDidntPost()]);
  const win = period.days.slice(period.finalDays);
  const a = o.action;
  const lists = [a.applications, a.toLock, a.notConnected, a.failedSyncs, didntPost];
  const needing = lists.reduce((x, y) => x + y, 0);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-adminOverview">
        <div className="o-appCol">
          <div className="o-pageHead">
            <h1 className="u-title">Overview</h1>
            <span className="o-pageHead__meta">{rangeLabel(period.days)}</span>
          </div>
          {/* Sync error: still an alert, now one slim line */}
          {o.failed && (
            <div className="m-banner -fail s-adminAlert">
              <Icon name="i-info" />
              <p className="m-banner__text">
                {o.failed.brand +
                  "'s Amazon sync failed at " +
                  o.failed.failedAt +
                  '. Figures are from the last good sync.'}
              </p>
              <SyncRetry brandId={o.failed.brandId} className="a-button -secondary -sm">
                Retry now
              </SyncRetry>
            </div>
          )}
          {/* Hero: November's creator earnings, the last 14 days as a soft area behind it */}
          <section className="s-hero s-adminHero" aria-labelledby="fig-label">
            <div className="s-hero__label">
              <h2 id="fig-label">{'Creator earnings · ' + o.month}</h2>
              <InfoTip label="Creator earnings">
                {'What creators earned across every brand in ' +
                  o.month +
                  '. Amazon attribution uses a 14 day window, so sales keep updating for two weeks after each click. ' +
                  'The settling part is ready to lock after ' +
                  o.lockAfter +
                  '.'}
              </InfoTip>
            </div>
            <p className="s-hero__value a-amount">
              <Money v={o.earnings} sym />
            </p>
            <p className="s-hero__line">
              <span>
                <span className="a-amount -settling">
                  <Money v={o.settling} />
                </span>
                {' still settling'}
              </span>
              <span>{'ready to lock after ' + o.lockAfter}</span>
            </p>
            <HeroSpark values={o.windowValues} labels={win} name="Creator earnings by day" />
          </section>
          {/* One slim row of figures: the context lives in each label's tip */}
          <ul className="s-kpis s-adminKpis">
            <li className="s-kpi">
              <span className="s-kpi__label">
                {'Final sales, last 30 '}
                <span className="s-adminKpis__end">
                  days
                  <InfoTip label="Final sales, last 30 days">
                    {'Sales past their 14 day window, across every brand. Another ' +
                      dollars(o.salesSettling) +
                      ' is still settling, ' +
                      dollars(o.sales + o.salesSettling) +
                      ' in all.'}
                  </InfoTip>
                </span>
              </span>
              <span className="s-kpi__value a-amount">{dollars(o.sales)}</span>
            </li>
            <li className="s-kpi">
              <span className="s-kpi__label">
                Clicks
                <InfoTip label="Clicks" align="end">
                  Counted at the click, last 30 days.
                </InfoTip>
              </span>
              <span className="s-kpi__value">{count(o.clicks)}</span>
            </li>
            <li className="s-kpi">
              <span className="s-kpi__label">
                Creators active
                <InfoTip label="Creators active">{'Of ' + o.creatorsAll + ' creators.'}</InfoTip>
              </span>
              <span className="s-kpi__value">
                {o.creatorsActive}
                <small className="s-adminKpis__of">{' / ' + o.creatorsAll}</small>
              </span>
            </li>
            <li className="s-kpi">
              <span className="s-kpi__label">
                {'Items needing '}
                <span className="s-adminKpis__end">
                  action
                  <InfoTip label="Items needing action" align="end">
                    {'Across ' + lists.filter(Boolean).length + ' lists, listed below.'}
                  </InfoTip>
                </span>
              </span>
              <span className="s-kpi__value">{needing}</span>
            </li>
          </ul>
          {/* Needs action: one quiet list */}
          <section className="s-list s-adminAct" aria-labelledby="act-title">
            <div className="s-list__head">
              <h2 id="act-title" className="s-list__title">
                Needs action
              </h2>
            </div>
            <ul className="s-adminAct__rows">
              <li className="s-list__row">
                <span className="s-adminAct__what">
                  <b className="s-adminAct__n">{a.applications}</b>
                  {' creator applications to review'}
                </span>
                <a className="a-button -secondary -sm" href={ROUTES.adminApplications}>
                  Review<span className="sr-only"> applications</span>
                </a>
              </li>
              <li className="s-list__row">
                <span className="s-adminAct__what">
                  <b className="s-adminAct__n">{a.toLock}</b>
                  {' ' + a.toLockMonth + ' statements ready to lock'}
                </span>
                <a
                  className="a-button -secondary -sm"
                  href={ROUTES.adminStatements + '?status=Approved&month=' + a.toLockKey}
                >
                  Open<span className="sr-only">{' ' + a.toLockMonth + ' statements'}</span>
                </a>
              </li>
              {didntPost > 0 && (
                <li className="s-list__row">
                  <span className="s-adminAct__what">
                    <b className="s-adminAct__n">{didntPost}</b>
                    {(didntPost === 1 ? " creator didn't post" : " creators didn't post") + ' in the last 7 days'}
                  </span>
                  <a className="a-button -secondary -sm" href={ROUTES.adminMedia + '#posting'}>
                    See who<span className="sr-only"> didn&apos;t post</span>
                  </a>
                </li>
              )}
              <li className="s-list__row">
                <span className="s-adminAct__what">
                  <b className="s-adminAct__n">{a.notConnected}</b>
                  {" brands haven't connected Amazon Ads"}
                </span>
                <a className="a-button -secondary -sm" href={ROUTES.adminBrands}>
                  View<span className="sr-only"> brands</span>
                </a>
              </li>
              <li className="s-list__row">
                <span className="s-adminAct__what">
                  <b className="s-adminAct__n -fail">{a.failedSyncs}</b>
                  {a.failedSyncs === 1 ? ' brand sync failed' : ' brand syncs failed'}
                </span>
                {o.failed && (
                  <SyncRetry brandId={o.failed.brandId} className="a-button -secondary -sm">
                    Retry<span className="sr-only"> the failed sync</span>
                  </SyncRetry>
                )}
              </li>
            </ul>
          </section>
          {/* Everything else: Amazon sync per brand and the 14 day window */}
          <details className="s-details s-adminDetails">
            <summary>
              <span className="s-details__btn">
                <span className="s-details__more">Show details</span>
                <span className="s-details__less">Hide details</span>
                <Icon name="i-chev" />
              </span>
            </summary>
            <div className="s-details__body s-adminDetails__body">
              <section className="s-list s-adminSync" aria-labelledby="sync-title">
                <div className="s-list__head">
                  <h2 id="sync-title" className="s-list__title">
                    Amazon sync
                  </h2>
                  <a className="a-link" href={ROUTES.adminSync}>
                    Sync monitoring
                  </a>
                </div>
                <ul className="s-adminAct__rows">
                  {o.failed && (
                    <li className="s-list__row">
                      <span>
                        {o.failed.brand}
                        <small>{'Failed at ' + o.failed.failedAt + ', last good sync ' + o.failed.lastGood}</small>
                      </span>
                      <span className="a-status -fail">Failed</span>
                      <SyncRetry brandId={o.failed.brandId} className="a-button -secondary -sm">
                        Retry<span className="sr-only">{' ' + o.failed.brand}</span>
                      </SyncRetry>
                    </li>
                  )}
                  {o.synced.map((b) => (
                    <li className="s-list__row" key={b.brand}>
                      <span>
                        {b.brand}
                        <small>{'Synced ' + b.ago}</small>
                      </span>
                      <i className="a-live" aria-hidden="true" />
                    </li>
                  ))}
                  {o.syncedMore > 0 && (
                    <li className="s-list__row s-adminSync__foot">
                      <span>{o.syncedMore + ' more brands, all synced'}</span>
                    </li>
                  )}
                </ul>
              </section>
              <section className="s-list s-adminWindow" aria-labelledby="win-title">
                <div className="s-list__head">
                  <h2 id="win-title" className="s-list__title">
                    The 14 day window
                  </h2>
                </div>
                <div className="s-adminWindow__body">
                  <ReadableWindow
                    days={win.map((d, k) => ({
                      label: windowDayLabel(d, k, win.length, moneyText(o.windowValues[k])),
                      age: win.length - k,
                    }))}
                    barLabel="The last 14 days of clicks, oldest first"
                    rest={
                      <>
                        <span>{win[0]}</span>
                        <span>Today</span>
                      </>
                    }
                  />
                  <p className="s-adminWindow__note">Sales figures keep updating for two weeks after each click.</p>
                </div>
              </section>
            </div>
          </details>
        </div>
      </div>
    </main>
  );
}

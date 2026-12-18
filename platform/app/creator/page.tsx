import type { Metadata } from 'next';
import { CopyLinkSheet } from '@/components/partials/CopyLinkSheet';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { HeroSpark } from '@/components/ui/HeroSpark';
import { InfoTip } from '@/components/ui/InfoTip';
import { Img } from '@/components/media/Img';
import { EarnTile } from '@/components/partials/EarnTile';
import { StatementSummary } from '@/components/partials/Statement';
import { Money } from '@/components/ui/Money';
import {
  getCreator,
  getCreatorEarnings,
  getCreatorEarningsSummary,
  getCreatorKpis,
  getCreatorSetup,
  getNextPayout,
  listCreatorInvites,
  listCreatorLinkGroups,
  listCreatorPlacementEarnings,
  listCreatorStatementDocs,
} from '@/lib/data';
import { count, dayNames, moneyText, monthOnly } from '@/lib/format';
import { PLACEMENT_ICON, placementName } from '@/lib/placements';
import { ROUTES, creatorCampaignRoute } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';

export async function generateMetadata(): Promise<Metadata> {
  const v = await requireArea('creator');
  const me = await getCreator(v.creatorId ?? '');
  return {
    title: 'Home, ' + me.name + ': AIC Creator Platform',
    description: "Your links, what you've earned, what is still settling, and your statements.",
    robots: { index: false },
  };
}

/* Creator Home, the simpler version: one hero figure with the period's shape behind it, one
   slim row of figures, the setup step as one line, and everything else under Show details. */
export default async function Page() {
  const id = (await requireArea('creator')).creatorId ?? '';
  const [me, places, statements, invites, groups, kpis, payout, setup, earnings, sum] = await Promise.all([
    getCreator(id),
    listCreatorPlacementEarnings(id),
    listCreatorStatementDocs(id),
    listCreatorInvites(id),
    listCreatorLinkGroups(id),
    getCreatorKpis(id),
    getNextPayout(id),
    getCreatorSetup(id),
    getCreatorEarnings(id),
    getCreatorEarningsSummary(id),
  ]);
  // the figure's day labels follow the creator's own earnings window
  const days = dayNames(earnings.commission.length, new Date(earnings.start + 'T12:00:00'));
  const doneSteps = setup.filter((s) => s.done).length;
  const live = groups.find((g) => !g.ended && g.links.length > 0);
  const invite = invites[0];
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs>
        <div className="t-app t-creator c-home">
          <div className="o-appCol">
            {/* Greeting, and the setup step as one slim line while a step is open */}
            <div className="c-home__head">
              <h1 className="c-home__hi">{'Hi ' + me.firstName}</h1>
              {doneSteps < setup.length && (
                <section className="m-setup c-home__setup" aria-labelledby="setup-title">
                  <p className="m-setup__head">
                    <span id="setup-title">Finish setting up</span>
                    <small>{doneSteps + ' of ' + setup.length + ' done'}</small>
                  </p>
                  <ol className="m-setup__steps">
                    {setup.map((s) => (
                      <li key={s.key} className={s.done ? 'is-done' : s.fix ? 'is-fix' : ''}>
                        <span className="m-setup__dot" aria-hidden="true">
                          {s.done && <Icon name="i-check" className="a-svg" />}
                        </span>
                        {s.done ? (
                          <span>
                            {s.label}
                            <span className="sr-only">, done</span>
                          </span>
                        ) : (
                          <a className="a-link" href={s.href}>
                            {s.fix ?? s.label}
                          </a>
                        )}
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>
            {/* Hero: one figure with the period's shape behind it, and the one primary action beside it */}
            <section className="s-hero c-home__hero" aria-labelledby="hero-label">
              <div className="s-hero__tools o-creatorHead__acts">
                <DialogOpen dialog="copy-link" className="a-button -primary" aria-haspopup="dialog">
                  <Icon name="i-copy" />
                  Copy a link
                </DialogOpen>
                <a className="a-button -secondary" href={ROUTES.creatorLinks}>
                  All links
                </a>
              </div>
              <p className="s-hero__label c-home__label">
                <span id="hero-label">Earned · last 30 days</span>
                <InfoTip label="Earned, last 30 days">
                  {'Commission plus your ' +
                    sum.retainerMonth +
                    ' retainer, ' +
                    kpis.range +
                    '. Sales settle for 14 days after each click, so the settling part can still change.'}
                </InfoTip>
              </p>
              <p className="s-hero__value a-amount">
                <Money v={sum.total} sym />
              </p>
              <p className="s-hero__line">
                <span>
                  <span className="a-amount -settling">{moneyText(sum.settling)}</span> still settling
                </span>
                {payout && (
                  <>
                    <span className="m-payout">
                      {'Next payout ' + moneyText(payout.amount) + ', ' + payout.expectedOn + ' via ' + payout.method}
                    </span>
                    <a href={ROUTES.creatorStatements + '#' + payout.month}>{monthOnly(payout.month) + ' statement'}</a>
                  </>
                )}
              </p>
              {/* final days, then the projected days (dashed), so the settling days don't read as a fall */}
              <HeroSpark
                values={[...earnings.commission.slice(0, earnings.finalDays), ...earnings.commissionProjected]}
                labels={days}
                split={earnings.finalDays}
                splitLabel="Projected"
                name="Commission by day"
              />
            </section>
            {/* One slim row of figures, no sub-lines: the settling parts are in the details */}
            <section className="m-kpiRow c-home__kpis" aria-labelledby="kpi-title">
              <h2 className="sr-only" id="kpi-title">
                {kpis.period + ', ' + kpis.range}
              </h2>
              {kpis.waiting && (
                <p className="c-home__waiting">
                  Your links are being used. Amazon shows figures from 10 clicks, so they read 0 until then.
                </p>
              )}
              <dl className="s-kpis">
                <div className="s-kpi">
                  <dt className="s-kpi__label">Clicks</dt>
                  <dd className="s-kpi__value">{count(kpis.clicks)}</dd>
                </div>
                <div className="s-kpi">
                  <dt className="s-kpi__label">Orders</dt>
                  <dd className="s-kpi__value">{count(kpis.orders)}</dd>
                </div>
                <div className="s-kpi">
                  <dt className="s-kpi__label">Attributed sales</dt>
                  <dd className="s-kpi__value a-amount">
                    <Money v={kpis.sales} />
                  </dd>
                </div>
                <div className="s-kpi">
                  <dt className="s-kpi__label">Commission</dt>
                  <dd className="s-kpi__value a-amount">
                    <Money v={kpis.commission} />
                  </dd>
                </div>
              </dl>
            </section>
            <details className="s-details c-home__details">
              <summary>
                <span className="s-details__btn">
                  <span className="s-details__more">Show details</span>
                  <span className="s-details__less">Hide details</span>
                  <Icon name="i-chev" className="a-svg" />
                </span>
              </summary>
              <div className="s-details__body">
                {/* Still settling: the parts of the row above that can still change */}
                <section className="s-list c-home__settle" aria-labelledby="settle-title">
                  <div className="s-list__head">
                    <h2 className="s-list__title" id="settle-title">
                      Still settling
                    </h2>
                    <small className="u-meta">{kpis.range}</small>
                  </div>
                  <dl className="c-home__settleGrid">
                    <div>
                      <dt>Orders</dt>
                      <dd>{count(kpis.ordersSettling)}</dd>
                    </div>
                    <div>
                      <dt>Attributed sales</dt>
                      <dd>
                        <span className="a-amount -settling">{moneyText(kpis.salesSettling)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Commission</dt>
                      <dd>
                        <span className="a-amount -settling">{moneyText(kpis.commissionSettling)}</span>
                      </dd>
                    </div>
                    {payout && (
                      <div>
                        <dt>Next payout</dt>
                        <dd>
                          <span className={'a-status ' + (payout.status === 'settling' ? '-settling' : '-final')}>
                            {payout.status === 'settling'
                              ? 'Settling'
                              : payout.status === 'paid'
                                ? 'Paid'
                                : 'Scheduled'}
                          </span>
                        </dd>
                      </div>
                    )}
                  </dl>
                  {payout && <p className="c-home__settleNote">{payout.note}</p>}
                </section>
                <div className="o-creatorGrid">
                  <EarnTile />
                  {/* By placement: amounts right-aligned, the settling part under each */}
                  <section className="m-tile m-placeRows" aria-labelledby="pr-title">
                    <div className="m-tile__head">
                      <h2 className="m-tile__title" id="pr-title">
                        By placement
                      </h2>
                      <small>Commission</small>
                    </div>
                    {places.map((p) => (
                      <div className="m-placeRows__row" key={p.placement ?? 'hidden'}>
                        <span className="a-iconTile">
                          <Icon name={p.placement ? PLACEMENT_ICON[p.placement] : 'i-link'} />
                        </span>
                        <p className="m-placeRows__what">
                          {placementName(p.placement)}
                          <small>
                            {count(p.clicks) +
                              (p.clicks === 1 ? ' click' : ' clicks') +
                              (p.rate === null ? '' : ', ' + p.rate + '% commission')}
                          </small>
                        </p>
                        <p className="m-placeRows__amt">
                          <span className="a-amount">
                            <Money v={p.commission} />
                          </span>
                          <small>
                            <span className="a-amount -settling">{moneyText(p.settling)}</span> settling
                          </small>
                        </p>
                      </div>
                    ))}
                    <p className="m-placeRows__foot">
                      {places.some((p) => !p.placement)
                        ? 'Each placement has its own commission rate. Amazon shows a link’s own figures from 10 clicks; until then they are on the last row, at the lowest rate of the links they could be from.'
                        : 'Each placement has its own commission rate.'}
                    </p>
                  </section>
                  {/* Statements: settling, then locked with its refund adjustment */}
                  <section className="m-tile m-statements" aria-labelledby="st-title">
                    <div className="m-tile__head">
                      <h2 className="m-tile__title" id="st-title">
                        Statements
                      </h2>
                      <a className="a-link" href={ROUTES.creatorStatements}>
                        All statements
                      </a>
                    </div>
                    {statements.length === 0 && (
                      <p className="m-campNote">Your first statement shows here after your first month with sales.</p>
                    )}
                    {statements.slice(0, 2).map((doc) => (
                      <a key={doc.id} className="m-statements__row" href={ROUTES.creatorStatements + '#' + doc.month}>
                        <StatementSummary doc={doc} />
                        <Icon name="i-chev-right" className="a-svg m-statements__chev" />
                      </a>
                    ))}
                  </section>
                  {/* Campaign invite */}
                  {invite && (
                    <section className="m-tile m-invite" aria-labelledby="inv-title">
                      <Img src={invite.product} alt="" className="a-thumb" sizes="52px" />
                      <p className="m-invite__what">
                        <span id="inv-title">{invite.brand + ' invited you'}</span>
                        <small>{invite.campaign + ', ' + invite.rates.manychat + '% on ManyChat'}</small>
                      </p>
                      <a className="a-button -secondary" href={creatorCampaignRoute(invite.campaignId)}>
                        View<span className="sr-only">{' the ' + invite.brand + ' invite'}</span>
                      </a>
                    </section>
                  )}
                </div>
              </div>
            </details>
          </div>
          {/* the Copy a link sheet sits inside the page wrapper so it keeps the app's button density */}
          <CopyLinkSheet
            sub={
              live
                ? live.brand +
                  ', ' +
                  live.campaign +
                  ' campaign. Each placement has its own link, so sales are counted where they came from.'
                : 'Your links show here once you join a campaign and they are made.'
            }
            links={live?.links ?? []}
          />
        </div>
      </Dialogs>
    </main>
  );
}

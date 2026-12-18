import type { Metadata } from 'next';
import { Img } from '@/components/media/Img';
import { LinkRow } from '@/components/partials/LinkRow';
import { Icon } from '@/components/ui/Icon';
import { Money } from '@/components/ui/Money';
import { notFound } from 'next/navigation';
import { getCreatorCampaign } from '@/lib/data';
import { campaignDatesLine } from '@/lib/data/journey';
import { count, moneyText } from '@/lib/format';
import { PLACEMENT_ICON, PLACEMENT_NAME } from '@/lib/placements';
import { ROUTES } from '@/lib/routes';
import type { PlacementKind } from '@/lib/types';
import { requireArea } from '@/lib/server/viewer';
import { AnswerInvite } from './_components/AnswerInvite';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const v = await requireArea('creator');
  const c = await getCreatorCampaign(v.creatorId ?? '', (await params).id);
  return {
    title: (c ? c.name + ', ' + c.brand : 'Campaign') + ': AIC Creator Platform',
    description: 'The brief, dates, commission, your links and how the campaign is doing for you.',
    robots: { index: false },
  };
}

const ORDER: PlacementKind[] = ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button'];
const STATUS = { live: ['Live', '-final'], invited: ['Invite', '-confirmed'], ended: ['Ended', '-neutral'] } as const;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const v = await requireArea('creator');
  const c = await getCreatorCampaign(v.creatorId ?? '', (await params).id);
  if (!c) notFound();
  const [label, tone] = STATUS[c.status];
  const p = c.perf;
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-creator">
        <div className="o-appCol">
          <a className="o-pageHead__back" href={ROUTES.creatorCampaigns}>
            <Icon name="i-back" />
            Campaigns
          </a>
          <header className="o-campHead">
            <Img src={c.product.src} alt={c.product.alt} className="o-campHead__img" sizes="96px" />
            <div className="o-campHead__what">
              <p className="o-campHead__brand">
                {c.brand}
                <span className={'a-status ' + tone}>{label}</span>
              </p>
              <h1 className="u-title">{c.name}</h1>
              <p className="o-campHead__meta">
                {c.product.name}
                <span aria-hidden="true"> · </span>
                {campaignDatesLine(c)}
              </p>
            </div>
          </header>

          <div className="o-campPage">
            <div className="o-campPage__main">
              {/* Links first: the job most visits come for */}
              <section className="m-tile m-linkGroup" aria-labelledby="cp-links">
                <div className="m-linkGroup__head">
                  <h2 id="cp-links">{c.status === 'invited' ? 'Your links, once you accept' : 'Your links'}</h2>
                  <p>
                    {c.status === 'ended'
                      ? (c.endsOn ? 'Ended ' + c.endsOn + '. ' : '') + 'These links no longer earn.'
                      : 'Put each one only where it is named.'}
                  </p>
                </div>
                {c.waiting && <p className="m-campNote">{c.waiting}</p>}
                {c.status === 'invited' ? (
                  <>
                    <p className="m-campNote">Accept the invite and a link for each placement is made for you.</p>
                    {c.campaignId && <AnswerInvite campaignId={c.campaignId} campaign={c.name} />}
                  </>
                ) : (
                  <ul className="m-linkSheet__list -page">
                    {c.links.map((l) => (
                      <LinkRow
                        key={l.placement}
                        placement={l.placement}
                        url={l.url}
                        meta={
                          l.masked
                            ? 'Under 10 clicks: Amazon shows figures from 10 clicks, ' + l.rate + '%'
                            : l.rate + '% commission'
                        }
                        srSuffix={', ' + c.name}
                        share={c.status === 'live'}
                        full
                      />
                    ))}
                  </ul>
                )}
              </section>

              <section className="m-tile m-campBrief" aria-labelledby="cp-brief">
                <h2 className="m-campBrief__title" id="cp-brief">
                  Brief
                </h2>
                <p className="m-campBrief__text">{c.brief}</p>
                <div className="m-campBrief__rules">
                  <div>
                    <h3 className="m-campBrief__sub">Do</h3>
                    <ul className="m-campRules -do">
                      {c.dos.map((d) => (
                        <li key={d}>
                          <Icon name="i-check" className="a-svg" />
                          {d}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="m-campBrief__sub">Don&apos;t</h3>
                    <ul className="m-campRules -dont">
                      {c.donts.map((d) => (
                        <li key={d}>
                          <Icon name="i-close" className="a-svg" />
                          {d.replace(/^Don['’]t /, '').replace(/^./, (x) => x.toUpperCase())}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <h3 className="m-campBrief__sub">What to post</h3>
                <ul className="m-campList">
                  {c.deliverables.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <h3 className="m-campBrief__sub">Files</h3>
                <ul className="m-campFiles">
                  {c.assets.map((a) => (
                    <li key={a.name}>
                      <a className="m-campFiles__row" href={a.href} download>
                        <span className="a-iconTile -sm">
                          <Icon name="i-download" />
                        </span>
                        <span className="m-campFiles__name">
                          {a.name}
                          <small>{a.kind + ', ' + a.size}</small>
                        </span>
                        <span className="a-link">Download</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="o-campPage__side">
              <section className="m-tile m-campPay" aria-labelledby="cp-pay">
                <div className="m-tile__head">
                  <h2 className="m-tile__title" id="cp-pay">
                    Your commission
                  </h2>
                  <small>Of final sales</small>
                </div>
                <dl className="m-campPay__rates">
                  {ORDER.map((k) => (
                    <div key={k}>
                      <dt>
                        <span className="a-iconTile -sm">
                          <Icon name={PLACEMENT_ICON[k]} />
                        </span>
                        {PLACEMENT_NAME[k]}
                      </dt>
                      <dd>{c.rates[k] + '%'}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>Monthly retainer</dt>
                    <dd className="a-amount">{c.retainer ? <Money v={c.retainer} /> : 'None'}</dd>
                  </div>
                </dl>
              </section>

              <section className="m-tile m-campPerf" aria-labelledby="cp-perf">
                <div className="m-tile__head">
                  <h2 className="m-tile__title" id="cp-perf">
                    How it&apos;s doing
                  </h2>
                </div>
                {p ? (
                  <>
                    <p className="m-campPerf__period">{p.period}</p>
                    <dl className="m-campPerf__grid">
                      <div>
                        <dt>Clicks</dt>
                        <dd>{count(p.clicks)}</dd>
                      </div>
                      <div>
                        <dt>Orders</dt>
                        <dd>{count(p.orders)}</dd>
                        {p.ordersSettling > 0 && <small>{count(p.ordersSettling) + ' settling'}</small>}
                      </div>
                      <div>
                        <dt>Sales</dt>
                        <dd className="a-amount">
                          <Money v={p.sales} />
                        </dd>
                        {p.salesSettling > 0 && (
                          <small>
                            <span className="a-amount -settling">{moneyText(p.salesSettling)}</span> settling
                          </small>
                        )}
                      </div>
                      <div>
                        <dt>Commission</dt>
                        <dd className="a-amount">
                          <Money v={p.commission} />
                        </dd>
                        {p.commissionSettling > 0 ? (
                          <small>
                            <span className="a-amount -settling">{moneyText(p.commissionSettling)}</span> settling
                          </small>
                        ) : p.salesNoLink > 0 ? null : (
                          <small>All final</small>
                        )}
                      </div>
                    </dl>
                    {p.salesNoLink > 0 && (
                      <p className="m-campNote">
                        {'Commission on ' +
                          moneyText(p.salesNoLink) +
                          ' of sales is waiting for Amazon to show which link made them. It shows a link’s own figures from 10 clicks.'}
                      </p>
                    )}
                    <a className="a-link m-campPerf__more" href={ROUTES.creatorStatements}>
                      Your statements
                    </a>
                  </>
                ) : (
                  <p className="m-campNote">
                    {'Figures start once you accept and the campaign starts on ' + c.startsOn + '.'}
                  </p>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

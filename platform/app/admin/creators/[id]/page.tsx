import type { Metadata } from 'next';
import { Img } from '@/components/media/Img';
import { DialogInviteCreators } from '@/components/partials/DialogInviteCreators';
import { SocialConnections } from '@/components/partials/SocialConnections';
import { QuietTable } from '@/components/table/QuietTable';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { Money } from '@/components/ui/Money';
import { notFound } from 'next/navigation';
import { getAdminCreator, listCreatorLinks, listCreatorStatements, listCreatorConnections } from '@/lib/data';
import { count } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { initialsOf } from '@/lib/server/me';
import { requireArea } from '@/lib/server/viewer';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  await requireArea('admin');
  const me = await getAdminCreator((await params).id);
  if (!me) return { title: 'Creator not found: AIC Creator Platform', robots: { index: false } };
  return {
    title: me.name + ': AIC Creator Platform',
    description: me.name + ' on AIC: social accounts, links, commission rules and statements.',
    robots: { index: false },
  };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireArea('admin');
  /* the URL holds the creator's slug; the record is looked up for an admin only */
  const me = await getAdminCreator((await params).id);
  if (!me) notFound();
  const [creatorLinks, creatorStatements, connections] = await Promise.all([
    listCreatorLinks(me.id),
    listCreatorStatements(me.id),
    listCreatorConnections(me.id),
  ]);
  const { stats } = me;
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['invite-creators']}>
        <div className="t-app t-adminCreator">
          <div className="o-appCol">
            <a className="o-pageHead__back" href={ROUTES.adminCreators}>
              <Icon name="i-back" />
              Creators
            </a>
            <div className="o-pageHead">
              <h1 className="u-title">{me.name}</h1>
              <div className="o-pageHead__actions">
                <a className="a-button -secondary" href={ROUTES.adminCommissions}>
                  Edit commission rules
                </a>
                <DialogOpen dialog="invite-creators" className="a-button -primary">
                  Invite to campaign
                </DialogOpen>
              </div>
            </div>
            <div className="o-creatorDetail">
              {/* Kit card, live HTML */}
              <section className="m-creatorCard" aria-label="Profile">
                <div className="m-creatorCard__top">
                  {me.photo ? (
                    <Img src={me.photo} alt="" className="m-creatorCard__photo" sizes="88px" />
                  ) : (
                    <span className="a-initials -xl" aria-hidden="true">
                      {initialsOf(me.name)}
                    </span>
                  )}
                  <div>
                    <p className="m-creatorCard__name">{me.name}</p>
                    {me.handle && <p className="m-creatorCard__handle">{'@' + me.handle}</p>}
                    <span className={me.status === 'Active' ? 'a-status -final' : 'a-status -settling'}>
                      {me.status}
                    </span>
                  </div>
                </div>
                <div className="m-creatorCard__conn">
                  <SocialConnections connections={connections} admin name={me.firstName} creatorId={me.id} />
                </div>
                <div className="m-statStrip">
                  <div className="m-statStrip__tile">
                    <p className="m-statStrip__label">Clicks, 30 days</p>
                    <p className="m-statStrip__value">{count(stats.clicks)}</p>
                  </div>
                  <div className="m-statStrip__tile">
                    <p className="m-statStrip__label">Final sales, 30 days</p>
                    <p className="m-statStrip__value a-amount">
                      <Money v={stats.finalSales} />
                    </p>
                  </div>
                  <div className="m-statStrip__tile">
                    <p className="m-statStrip__label">{'Earned, ' + stats.earnedMonth}</p>
                    <p className="m-statStrip__value a-amount -settling">
                      <Money v={stats.earned} />
                    </p>
                  </div>
                </div>
              </section>
              <div className="o-creatorDetail__main">
                <section aria-labelledby="links-title">
                  <div className="u-sectionHead -first">
                    <h2 id="links-title">Links</h2>
                  </div>
                  <QuietTable
                    data={creatorLinks}
                    label={me.name + "'s links"}
                    cols="Campaign:lead|Placement:text|Rate:num|Clicks:num|Link:link"
                  />
                </section>
                <section aria-labelledby="rules-title">
                  <div className="u-sectionHead">
                    <h2 id="rules-title">Commission rules</h2>
                    <a className="a-link" href={ROUTES.adminCommissions + '?creator=' + encodeURIComponent(me.name)}>
                      Edit rates and retainer
                    </a>
                  </div>
                  {me.rules.length === 0 && (
                    <div className="m-card">
                      <p className="u-note">No rates of their own: each campaign&apos;s default applies.</p>
                    </div>
                  )}
                  {me.rules.map((rule) => (
                    <div className="m-card" key={rule.scope}>
                      <p className="u-note">{rule.scope}</p>
                      <dl className="m-kv -compact">
                        {(
                          [
                            ['ManyChat', rule.rates.mc],
                            ['ManyChat growth', rule.rates.mcg],
                            ['Link-in-bio', rule.rates.lib],
                            ['Facebook bio button', rule.rates.fb],
                          ] as const
                        ).map(([label, rate]) => (
                          <div className="m-kv__row" key={label}>
                            <dt>{label}</dt>
                            <dd>{rate + '%'}</dd>
                          </div>
                        ))}
                        <div className="m-kv__row">
                          <dt>Monthly retainer</dt>
                          <dd className="a-amount">
                            <Money v={rule.retainer} />
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ))}
                </section>
                <section aria-labelledby="pay-title">
                  <div className="u-sectionHead">
                    <h2 id="pay-title">Payout details</h2>
                  </div>
                  <div className="m-card">
                    {me.payout.method && me.payout.email ? (
                      <dl className="m-kv -compact">
                        <div className="m-kv__row">
                          <dt>Paid by</dt>
                          <dd>{me.payout.method}</dd>
                        </div>
                        <div className="m-kv__row">
                          <dt>{me.payout.method === 'Bank transfer' ? 'Ask for the account at' : 'Sent to'}</dt>
                          <dd>{me.payout.email}</dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="u-note">
                        {me.firstName + ' hasn’t said how they’re paid yet. They add it on their Profile.'}
                      </p>
                    )}
                  </div>
                </section>
                <section aria-labelledby="st-title">
                  <div className="u-sectionHead">
                    <h2 id="st-title">Statements</h2>
                  </div>
                  <QuietTable
                    data={creatorStatements}
                    label={me.name + "'s statements"}
                    rowlinks={'Month>' + ROUTES.adminStatements + '/>Id'}
                    settlerow="Status"
                    cols="Month:lead|Brand:text|Total:money|Status:pill|Status line:meta"
                  />
                </section>
              </div>
            </div>
          </div>
          <DialogInviteCreators />
        </div>
      </Dialogs>
    </main>
  );
}

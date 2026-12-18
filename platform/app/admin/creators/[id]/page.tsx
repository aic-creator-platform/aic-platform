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
  const { stats, rule } = me;
  const pct = (v: number | undefined) => (v === undefined ? 'Brand default' : v + '%');
  const mi = creatorStatements.head.indexOf('Month');
  const ii = creatorStatements.head.indexOf('Id');
  const statementLinks = creatorStatements.rows
    .map((r) => r[mi] + '>' + ROUTES.adminStatements + '/' + r[ii])
    .reverse()
    .join(';');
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
                  <Img src={me.photo} alt="" className="m-creatorCard__photo" sizes="88px" />
                  <div>
                    <p className="m-creatorCard__name">{me.name}</p>
                    <p className="m-creatorCard__handle">{'@' + me.handle}</p>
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
                  <div className="m-card">
                    <dl className="m-kv -compact">
                      <div className="m-kv__row">
                        <dt>ManyChat</dt>
                        <dd>{pct(rule?.rates.mc)}</dd>
                      </div>
                      <div className="m-kv__row">
                        <dt>ManyChat growth</dt>
                        <dd>{pct(rule?.rates.mcg)}</dd>
                      </div>
                      <div className="m-kv__row">
                        <dt>Link-in-bio</dt>
                        <dd>{pct(rule?.rates.lib)}</dd>
                      </div>
                      <div className="m-kv__row">
                        <dt>Facebook bio button</dt>
                        <dd>{pct(rule?.rates.fb)}</dd>
                      </div>
                      <div className="m-kv__row">
                        <dt>Monthly retainer</dt>
                        <dd className="a-amount">
                          <Money v={rule?.retainer ?? 0} />
                        </dd>
                      </div>
                    </dl>
                  </div>
                </section>
                <section aria-labelledby="st-title">
                  <div className="u-sectionHead">
                    <h2 id="st-title">Statements</h2>
                  </div>
                  <QuietTable
                    data={creatorStatements}
                    label={me.name + "'s statements"}
                    links={statementLinks}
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

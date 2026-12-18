import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DialogInviteCreators } from '@/components/partials/DialogInviteCreators';
import { QuietTable } from '@/components/table/QuietTable';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import {
  getAdminCampaign,
  listCampaignCreators,
  listCampaignInvites,
  listCampaignLinks,
  listMissingLinks,
} from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';
import { CampaignEditor } from './_components/CampaignEditor';
import { removeFromCampaign, withdrawInvite } from '@/lib/actions/forms';

/* AIC Creator Platform: one campaign, for the AIC team: its details and brief (editable), its state (end, archive,
   reopen), inviting creators to it, and its creators and links. */

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  await requireArea('admin');
  const c = await getAdminCampaign((await params).id);
  return {
    title: (c ? c.name : 'Campaign not found') + ': AIC Creator Platform',
    robots: { index: false },
  };
}

const TONE: Record<string, string> = {
  Live: 'final',
  Scheduled: 'neutral',
  Draft: 'neutral',
  Ended: 'neutral',
  Archived: 'neutral',
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireArea('admin');
  const c = await getAdminCampaign((await params).id);
  if (!c) notFound();
  const [creators, links, invites, missing] = await Promise.all([
    listCampaignCreators(c.id),
    listCampaignLinks(c.id),
    listCampaignInvites(c.id),
    listMissingLinks(c.id),
  ]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['invite-creators']}>
        <div className="t-app t-adminCampaign">
          <div className="o-appCol">
            <a className="o-pageHead__back" href={ROUTES.adminCampaigns}>
              <Icon name="i-back" />
              Campaigns
            </a>
            <div className="o-pageHead">
              <h1 className="u-title">{c.name}</h1>
              <span className={'a-status -' + (TONE[c.state] ?? 'neutral')}>{c.state}</span>
              <span className="o-pageHead__meta">
                <a className="a-link" href={ROUTES.adminBrands + '/' + c.brandSlug}>
                  {c.brand}
                </a>
                {', ' + c.creators + (c.creators === 1 ? ' creator' : ' creators')}
                {c.invited ? ', ' + c.invited + ' invited' : ''}
              </span>
              {c.status !== 'archived' && (
                <div className="o-pageHead__actions">
                  <DialogOpen dialog="invite-creators" className="a-button -primary">
                    Invite creators
                  </DialogOpen>
                </div>
              )}
            </div>
            <Tabs ids={['details', 'creators', 'links']}>
              <div className="m-tabs" role="tablist" aria-label={c.name}>
                <Tab id="details" panel="p-de" className="m-tabs__tab">
                  Details
                </Tab>
                <Tab id="creators" panel="p-cr" className="m-tabs__tab">
                  Creators
                </Tab>
                <Tab id="links" panel="p-li" className="m-tabs__tab">
                  Links
                </Tab>
              </div>
              <TabPanel className="m-tabPanel" id="p-de" tab="details" tabIndex={0}>
                <CampaignEditor c={c} />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-cr" tab="creators" tabIndex={0}>
                {missing.length > 0 && (
                  <section className="m-card" aria-labelledby="ml-title">
                    <h2 className="o-settings__title" id="ml-title">
                      {missing.length === 1
                        ? '1 creator is missing links'
                        : missing.length + ' creators are missing links'}
                    </h2>
                    <ul className="u-note">
                      {missing.slice(0, 20).map((m) => (
                        <li key={m.slug}>
                          <a className="a-link" href={ROUTES.adminCreators + '/' + m.slug}>
                            {m.name}
                          </a>
                          {': ' + m.why + '.'}
                        </li>
                      ))}
                    </ul>
                    {missing.length > 20 && <p className="u-note">{'And ' + (missing.length - 20) + ' more.'}</p>}
                  </section>
                )}
                {creators.rows.length === 0 ? (
                  <p className="u-note">
                    {c.invited
                      ? 'No creators have joined yet: ' +
                        c.invited +
                        (c.invited === 1 ? ' invite is' : ' invites are') +
                        ' waiting for an answer.'
                      : 'No creators on this campaign yet. Use Invite creators to add some.'}
                  </p>
                ) : (
                  <QuietTable
                    data={creators}
                    label={c.name + ' creators'}
                    sub="Handle"
                    avatar="initials"
                    empty="No creators on this campaign yet."
                    caption={creators.note}
                    cols="Creator:person|Placements:text|Clicks:num|Purchases:num|Final sales:money|Settling:settle|Form:form|Status:pill"
                    pageSize={20}
                    rowActions={[
                      {
                        label: 'Remove',
                        when: { col: 'Status', values: ['On it'] },
                        action: removeFromCampaign,
                        fields: { campaign: 'Campaign id', creator: 'Id' },
                        confirm: 'Their links on this campaign end, and no retainer from it from now.',
                        done: 'Taken off the campaign.',
                        danger: true,
                      },
                    ]}
                  />
                )}
                {invites.rows.length > 0 && (
                  <section aria-labelledby="ci-title">
                    <div className="u-sectionHead">
                      <h2 id="ci-title">Waiting for an answer</h2>
                    </div>
                    <QuietTable
                      data={invites}
                      label={c.name + ' invites'}
                      avatar="initials"
                      cols="Creator:person|Email:meta|Invited:meta|Account:meta|Status:pill"
                      pageSize={20}
                      rowActions={[
                        {
                          label: 'Withdraw',
                          action: withdrawInvite,
                          fields: { id: 'Id' },
                          confirm: 'Their invite stops working, in the email and in the app.',
                          done: 'Invite withdrawn.',
                          danger: true,
                        },
                      ]}
                    />
                  </section>
                )}
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-li" tab="links" tabIndex={0}>
                {links.rows.length === 0 ? (
                  <p className="u-note">No links yet: they&apos;re made when creators join.</p>
                ) : (
                  <QuietTable
                    data={links}
                    label={c.name + ' links'}
                    empty="No links yet: they're made when creators join."
                    cols="Creator:lead|Placement:text|Link:link|Clicks:num|Purchases:num|Final sales:money"
                    pageSize={20}
                  />
                )}
              </TabPanel>
            </Tabs>
          </div>
        </div>
        {c.status !== 'archived' && <DialogInviteCreators campaignId={c.id} />}
      </Dialogs>
    </main>
  );
}

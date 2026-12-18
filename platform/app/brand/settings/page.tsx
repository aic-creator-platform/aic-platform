import { removeTeammate } from '@/lib/actions/forms';
import type { Metadata } from 'next';
import { DialogRevoke } from '@/components/partials/DialogRevoke';
import { ApiKeys } from '@/components/partials/ApiKeys';
import { QuietTable } from '@/components/table/QuietTable';
import { DialogClose, DialogX } from '@/components/ui/Dialog';
import { DialogConfirm, DialogOpen, Dialogs, ModalDialog } from '@/components/ui/Dialogs';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import { disconnectAmazonAds } from '@/lib/actions/forms';
import { AmazonConnection, type ProfileOption } from './_components/AmazonConnection';
import { TeamInvite } from './_components/TeamInvite';
import { CreateKeyDialog } from '@/components/partials/CreateKeyDialog';
import { Icon } from '@/components/ui/Icon';
import { listProfilesFor } from '@/lib/server/amazon/connect';
import { syncPending } from '@/lib/server/amazon/jobs';
import { requireArea } from '@/lib/server/viewer';
import { getAmazonConnection, getBrand, listBrandActivity, listBrandTeam } from '@/lib/data';
import { AuditTable } from '@/components/partials/AuditTable';
import { pageBrand } from '../_components/pageBrand';
import { ROUTES } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Settings, ' + brand.name + ': AIC Creator Platform',
    description: 'Amazon Ads connection, API keys and team for ' + brand.name + '.',
    robots: { index: false },
  };
}

/** the ?amazon= answers the Amazon callback sends back (amazon.md); anything else is ignored */
const AMAZON_RESULTS = [
  'connected',
  'choose-profile',
  'no-profile',
  'advertiser-taken',
  'denied',
  'expired',
  'failed',
  'error',
  'busy',
];

export default async function Page({ searchParams }: { searchParams: Promise<{ amazon?: string | string[] }> }) {
  const brandId = await pageBrand('/brand/settings');
  const v = await requireArea('brand');
  const sp = await searchParams;
  const result = typeof sp.amazon === 'string' && AMAZON_RESULTS.includes(sp.amazon) ? sp.amazon : null;
  const [team, brand, activity, conn, queued] = await Promise.all([
    listBrandTeam(brandId),
    getBrand(brandId),
    listBrandActivity(brandId),
    getAmazonConnection(brandId),
    syncPending(brandId),
  ]);
  /* the profile picker: Amazon's live list, only while a connected brand has none chosen */
  let profiles: ProfileOption[] | null = null;
  // Amazon not answering isn't "no profile": the brand is told to try again, not to reconnect another account
  let profilesFailed = false;
  if (conn.needsProfile) {
    try {
      profiles = (await listProfilesFor(v, brandId)).map((p) => ({
        id: p.profileId,
        name: p.name,
        countryCode: p.countryCode,
        advertisers: p.advertisers,
      }));
    } catch (err) {
      const line =
        err && typeof (err as { logLine?: unknown }).logLine === 'function'
          ? (err as { logLine(): string }).logLine()
          : err instanceof Error
            ? err.name
            : 'unknown';
      console.warn(`[amazon] listing profiles for brand ${brandId} on Settings failed: ${line}`);
      profilesFailed = true;
    }
  }
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['disconnect', 'revoke-key', 'create-key', 'invite-teammate']}>
        <div className="t-app t-brandSettings">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Settings</h1>
            </div>
            <Tabs ids={['amazon', 'api-keys', 'team', 'activity']} vertical>
              <div className="o-settings">
                <div className="o-settings__tabs" role="tablist" aria-label="Settings" aria-orientation="vertical">
                  <Tab id="amazon" panel="sp-amz" className="o-settings__tab">
                    Amazon connection
                  </Tab>
                  <Tab id="api-keys" panel="sp-key" className="o-settings__tab">
                    API keys
                  </Tab>
                  <Tab id="team" panel="sp-team" className="o-settings__tab">
                    Team
                  </Tab>
                  <Tab id="activity" panel="sp-act" className="o-settings__tab">
                    Activity
                  </Tab>
                </div>
                <TabPanel className="o-settings__panel" id="sp-amz" tab="amazon" tabIndex={0}>
                  <AmazonConnection
                    status={conn.status}
                    needsProfile={conn.needsProfile}
                    account={[brand.name, brand.accountType, brand.marketplaceLabel].join(', ')}
                    lastSync={conn.lastSyncAgo}
                    lastError={conn.lastError}
                    result={result}
                    profiles={profiles}
                    profilesFailed={profilesFailed}
                    syncQueued={queued}
                    brand={brand.name}
                    brandId={brandId}
                  />
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-key" tab="api-keys" tabIndex={0}>
                  <div className="o-settings__head">
                    <p className="o-settings__body -first">
                      {'Keys for ' + brand.name + ' only. '}
                      <a className="a-link" href={ROUTES.brandApiDocs}>
                        How to use the API
                      </a>
                    </p>
                    <DialogOpen dialog="create-key" className="a-button -primary">
                      <Icon name="i-plus" />
                      Create key
                    </DialogOpen>
                  </div>
                  <div className="m-card o-settings__section">
                    <ApiKeys brandId={brandId} />
                  </div>
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-team" tab="team" tabIndex={0}>
                  <p className="o-settings__body -first">{'People who can see ' + brand.name + ' in AIC.'}</p>
                  <div className="o-settings__section">
                    <QuietTable
                      data={team}
                      label={brand.name + ' team'}
                      avatar="initials"
                      cols="Name:person|Email:meta|Last active:meta"
                      rowActions={[
                        {
                          label: 'Remove',
                          when: { col: 'Role', values: ['Member'] },
                          action: removeTeammate,
                          fields: { user: 'Id', brand_id: 'Brand id' },
                          confirm: 'They lose access to this brand.',
                          done: 'Removed from the team.',
                          danger: true,
                        },
                      ]}
                    />
                  </div>
                  <div className="m-card__actions">
                    <DialogOpen dialog="invite-teammate" className="a-button -secondary">
                      <Icon name="i-plus" />
                      Invite a teammate
                    </DialogOpen>
                  </div>
                  <p className="u-note m-team__foot">
                    The brand&apos;s owner can remove a teammate. Anyone else: ask the owner or the AIC team.
                  </p>
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-act" tab="activity" tabIndex={0}>
                  <p className="o-settings__body -first">
                    {'Changes to ' + brand.name + "'s links, rates, statements, reports and connections."}
                  </p>
                  <p className="m-audit__count -brand">{activity.length + ' events, newest first'}</p>
                  <AuditTable events={activity} label={brand.name + ' activity, newest first'} showBrand={false} />
                </TabPanel>
              </div>
            </Tabs>
          </div>
          <DialogRevoke />
          <CreateKeyDialog brands={[{ value: brand.id, label: brand.name }]} brand={brand.id} />
          <TeamInvite brand={brand.name} brandId={brand.id} />
          <ModalDialog className="m-dialog" id="disconnect" aria-labelledby="dc-title">
            <div className="m-dialog__head">
              <h2 className="m-dialog__title" id="dc-title">
                Disconnect Amazon Ads?
              </h2>
              <DialogX />
            </div>
            <div className="m-dialog__body">
              <p>Sales stop syncing until you connect again.</p>
            </div>
            <div className="m-dialog__foot">
              <DialogClose className="a-button -secondary">Cancel</DialogClose>
              <DialogConfirm
                className="a-button -danger"
                dialog="disconnect"
                action={disconnectAmazonAds}
                fields={{ brand_id: brandId }}
              >
                Disconnect
              </DialogConfirm>
            </div>
          </ModalDialog>
        </div>
      </Dialogs>
    </main>
  );
}

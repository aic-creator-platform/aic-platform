import type { Metadata } from 'next';
import { ApiKeys } from '@/components/partials/ApiKeys';
import { DialogRevoke } from '@/components/partials/DialogRevoke';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { Money } from '@/components/ui/Money';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import {
  getAmazonPublisherSettings,
  getBrand,
  getBrandOverview,
  getDiscordPreview,
  firstBrandRef,
  getPlatformSettings,
  listBrands,
} from '@/lib/data';
import { totals } from '@/lib/overview';
import { ROUTES } from '@/lib/routes';
import { choices } from '@/lib/tables';
import { SubscriptionHook } from './_components/SubscriptionHook';
import { CreateKeyDialog } from '@/components/partials/CreateKeyDialog';
import { AmazonPublishers } from './_components/AmazonPublishers';
import { DiscordSettings } from './_components/DiscordSettings';
import { WhiteLabel } from './_components/WhiteLabel';
import { MoneySettings } from './_components/MoneySettings';
import { getMoneySettings } from '@/lib/server/money/config';
import { requireArea } from '@/lib/server/viewer';
import { env } from '@/lib/server/env';
import { ThemedMark } from '@/components/chrome/ChromeParts';

export const metadata: Metadata = {
  title: 'Settings: AIC Creator Platform',
  description: 'Amazon Ads API access, Discord, brand API keys, white-label and subscription hooks.',
  robots: { index: false },
};

const TABS: [string, string, string][] = [
  ['amazon', 'sp-amz', 'Amazon Ads API'],
  ['discord', 'sp-dis', 'Discord'],
  ['api-keys', 'sp-key', 'API keys'],
  ['white-label', 'sp-wl', 'White-label'],
  ['subscriptions', 'sp-sub', 'Subscriptions'],
  ['money', 'sp-mon', 'Money'],
];

function DiscordWho() {
  return (
    <p className="m-discord__who">
      <ThemedMark />
      AIC
    </p>
  );
}

export default async function Page() {
  const money = await getMoneySettings();
  const amazonLive = env().AMAZON_MODE === 'live';
  await requireArea('admin');
  // the screens that show one brand take the first one; a platform with none yet shows them empty
  const first = await firstBrandRef();
  const [ps, dp, brand, ov, brands, amazonPublishers] = await Promise.all([
    getPlatformSettings(),
    getDiscordPreview(),
    first ? getBrand(first) : null,
    first ? getBrandOverview(first) : null,
    listBrands(),
    getAmazonPublisherSettings(),
  ]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['create-key', 'revoke-key', 'rotate-secret']}>
        <div className="t-app t-adminSettings">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Settings</h1>
            </div>
            <Tabs ids={TABS.map((t) => t[0])} vertical>
              <div className="o-settings">
                <div className="o-settings__tabs" role="tablist" aria-label="Settings" aria-orientation="vertical">
                  {TABS.map(([tab, panel, label]) => (
                    <Tab key={tab} id={tab} panel={panel} className="o-settings__tab">
                      {label}
                    </Tab>
                  ))}
                </div>
                <TabPanel className="o-settings__panel" id="sp-amz" tab="amazon" tabIndex={0}>
                  <div className="o-settings__head">
                    <h2 className="o-settings__title">Amazon Ads API access</h2>
                    {/* the server's real Amazon mode: live once AIC's own API access is in use */}
                    {amazonLive ? (
                      <span className="a-status -final">Live</span>
                    ) : (
                      <span className="a-status -neutral">Test mode</span>
                    )}
                  </div>
                  <p className="o-settings__body">
                    AIC needs its own Amazon Ads API access as a tool provider. Each brand then connects its own Amazon
                    Ads account.
                  </p>
                  <div className="o-settings__section">
                    <h3 className="o-settings__title">Publisher for each placement</h3>
                    <p className="o-settings__body">
                      Amazon Attribution tags every creator link to a publisher. Choose one for each placement: links
                      for a placement are made only once it has one.
                    </p>
                    <AmazonPublishers chosen={amazonPublishers.chosen} publishers={amazonPublishers.publishers} />
                  </div>
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-dis" tab="discord" tabIndex={0}>
                  <h2 className="o-settings__title">Discord notifications</h2>
                  <p className="o-settings__body">
                    Post to a Discord channel when a creator applies and when a creator finishes an onboarding step.
                  </p>
                  <div className="o-settings__section">
                    <DiscordSettings
                      webhookUrl={ps.discord.webhookUrl}
                      onApplication={ps.discord.onApplication}
                      onStep={ps.discord.onStep}
                      onSyncFail={ps.discord.onSyncFail}
                    />
                  </div>
                  <div className="o-settings__section" aria-hidden="true">
                    <div className="m-discord">
                      <DiscordWho />
                      <div className="m-discord__embed">
                        <p className="m-discord__title">New creator application</p>
                        <p>{dp.application.name + ', @' + dp.application.handle}</p>
                        <p>{dp.application.accounts.join(', ')}</p>
                        <p>{'Shares links in: ' + dp.application.placements.join(', ')}</p>
                        <span className="m-discord__link">Review in AIC</span>
                      </div>
                    </div>
                    <div className="m-discord">
                      <DiscordWho />
                      <div className="m-discord__embed">
                        <p>
                          {dp.step.creator +
                            ' chose placements for ' +
                            dp.step.campaign +
                            ', ' +
                            dp.step.brand +
                            ': ' +
                            dp.step.placements.join(', ') +
                            '.'}
                        </p>
                        <span className="m-discord__link">Open creator</span>
                      </div>
                    </div>
                  </div>
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-key" tab="api-keys" tabIndex={0}>
                  <div className="o-settings__head">
                    <h2 className="o-settings__title">Brand API keys</h2>
                    <DialogOpen dialog="create-key" className="a-button -primary">
                      <Icon name="i-plus" />
                      Create key
                    </DialogOpen>
                  </div>
                  <p className="o-settings__body">
                    Each key belongs to one brand.{' '}
                    <a className="a-link" href={ROUTES.adminApiDocs}>
                      How to use the API
                    </a>
                  </p>
                  <div className="m-card o-settings__section">
                    {first ? (
                      <>
                        <ApiKeys brandId={first} />
                        <ApiKeys brandId={first} others />
                      </>
                    ) : (
                      <p className="c-empty">Add a brand first, then create its keys here.</p>
                    )}
                  </div>
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-wl" tab="white-label" tabIndex={0}>
                  <h2 className="o-settings__title">White-label</h2>
                  <p className="o-settings__body">
                    Change the name, logo and colours people see when AIC runs under another brand or agency.
                  </p>
                  <WhiteLabel wl={ps.whiteLabel} figure={<Money v={ov ? totals(ov, 'sales').fin : 0} />} />
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-sub" tab="subscriptions" tabIndex={0}>
                  <h2 className="o-settings__title">Subscription hooks</h2>
                  <p className="o-settings__body">
                    Send subscription events to your billing system when AIC is sold to other brands and agencies.{' '}
                    <a className="a-link" href={ROUTES.adminApiDocs + '#events'}>
                      Events and signatures
                    </a>
                  </p>
                  <SubscriptionHook url={ps.subscriptions.endpointUrl} />
                </TabPanel>
                <TabPanel className="o-settings__panel" id="sp-mon" tab="money" tabIndex={0}>
                  <div className="o-settings__head">
                    <h2 className="o-settings__title">Money</h2>
                  </div>
                  <p className="o-settings__body">
                    The rules every statement is worked out by. Changing them works out the open statements again;
                    locked and paid statements never change.
                  </p>
                  <MoneySettings base={money.base} lockAfterDays={money.lockAfterDays} timezone={money.timezone} />
                </TabPanel>
              </div>
            </Tabs>
          </div>
          <DialogRevoke />
          <CreateKeyDialog
            brands={choices(brands, 'Brand', 'Slug')}
            brand={choices(brands, 'Brand', 'Slug')[0]?.value ?? ''}
          />
        </div>
      </Dialogs>
    </main>
  );
}

import type { Metadata } from 'next';
import { DialogInviteUser } from '@/components/partials/DialogInviteUser';
import { DialogRevoke } from '@/components/partials/DialogRevoke';
import { ApiKeys } from '@/components/partials/ApiKeys';
import { QuietTable } from '@/components/table/QuietTable';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { Money } from '@/components/ui/Money';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import { ReadableWindow } from '@/components/ui/WindowBar';
import { windowDayLabel } from '@/lib/tones';
import { notFound } from 'next/navigation';
import {
  findBrandRef,
  getBrandConnection,
  getBrand,
  getBrandOverview,
  getCsvImportChoices,
  listBrandCreators,
  listBrandTeam,
  listCampaigns,
} from '@/lib/data';
import { count, moneyText } from '@/lib/format';
import { FUNNEL, totals } from '@/lib/overview';
import { ROUTES } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';
import { BrandControls } from './_components/BrandControls';
import { CsvImport } from './_components/CsvImport';
import { removeTeammate, withdrawInvite } from '@/lib/actions/forms';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  await requireArea('admin');
  const ref = await findBrandRef((await params).id);
  if (!ref) return { title: 'Brand not found: AIC Creator Platform', robots: { index: false } };
  return {
    title: ref.name + ': AIC Creator Platform',
    description: ref.name + ' on AIC: overview, campaigns, creators, team, Amazon connection and API keys.',
    robots: { index: false },
  };
}

const TABS: [string, string, string][] = [
  ['overview', 'p-ov', 'Overview'],
  ['campaigns', 'p-ca', 'Campaigns'],
  ['creators', 'p-cr', 'Creators'],
  ['team', 'p-te', 'Team'],
  ['amazon', 'p-am', 'Amazon connection'],
  ['api-keys', 'p-ke', 'API keys'],
];

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireArea('admin');
  /* the URL holds the brand's slug; the record is looked up for an admin only */
  const ref = await findBrandRef((await params).id);
  if (!ref) notFound();
  const id = ref.id;
  const [campaigns, brandCreators, brandTeam, brand, ov, conn, importChoices] = await Promise.all([
    listCampaigns(id),
    listBrandCreators(id),
    listBrandTeam(id),
    getBrand(id),
    getBrandOverview(id),
    getBrandConnection(id),
    getCsvImportChoices(id),
  ]);
  const sales = totals(ov, 'sales');
  // the settling days of the brand's own 30 days (the overview's figures)
  const win = ov.days.slice(ov.finalDays);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['invite-user', 'revoke-key']}>
        <div className="t-app t-adminBrand">
          <div className="o-appCol">
            <a className="o-pageHead__back" href={ROUTES.adminBrands}>
              <Icon name="i-back" />
              Brands
            </a>
            <div className="o-pageHead">
              <h1 className="u-title">{ref.name}</h1>
              {ref.archived ? (
                <span className="a-status -neutral">Archived</span>
              ) : (
                <span className={'a-status -' + conn.tone}>{conn.status}</span>
              )}
              <span className="o-pageHead__meta">{brand.marketplaceLabel}</span>
              <div className="o-pageHead__actions">
                <a className="a-button -secondary" href={'/view-brand?brand=' + encodeURIComponent(ref.slug)}>
                  View as brand
                </a>
                <DialogOpen dialog="invite-user" className="a-button -primary">
                  Invite a brand user
                </DialogOpen>
              </div>
            </div>
            <BrandControls id={ref.id} name={ref.name} initials={ref.initials} archived={ref.archived} />
            <Tabs ids={TABS.map((t) => t[0])}>
              <div className="m-tabs" role="tablist" aria-label={ref.name}>
                {TABS.map(([tab, panel, label]) => (
                  <Tab key={tab} id={tab} panel={panel} className="m-tabs__tab">
                    {label}
                  </Tab>
                ))}
              </div>
              {/* Overview: the brand overview's figures as built */}
              <TabPanel className="m-tabPanel" id="p-ov" tab="overview" tabIndex={0}>
                <div className="m-figure -tight">
                  <div className="m-figure__main">
                    <p className="m-figure__label">Final sales from creators</p>
                    <p className="m-figure__value a-amount">
                      <Money v={sales.fin} />
                    </p>
                    <p className="m-figure__more">
                      <span className="a-amount -settling">
                        <Money v={sales.set} />
                      </span>
                      {' more is still settling from clicks in the last 14 days.'}
                    </p>
                    <ReadableWindow
                      days={win.map((d, k) => ({
                        label: windowDayLabel(d, k, win.length, moneyText(ov.series.sales[ov.finalDays + k] ?? 0)),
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
                    <p className="m-figure__note u-note">
                      Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each
                      click.
                    </p>
                  </div>
                </div>
                <div className="m-statStrip o-brandStrip">
                  {FUNNEL.map(({ m, label, money }) => {
                    const t = totals(ov, m);
                    const cur = money ? '$' : '';
                    return (
                      <div className="m-statStrip__tile" key={m}>
                        <p className="m-statStrip__label">{label}</p>
                        <p className={money ? 'm-statStrip__value a-amount' : 'm-statStrip__value'}>
                          {m === 'clicks' ? count(t.fin + t.set) : cur + count(t.fin)}
                        </p>
                        {m === 'clicks' ? (
                          <p className="m-statStrip__meta">Counted at the click</p>
                        ) : (
                          <p className="m-statStrip__meta">
                            <span className="a-amount -settling">{'+' + cur + count(t.set)}</span> settling
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-ca" tab="campaigns" tabIndex={0}>
                <QuietTable
                  data={campaigns}
                  label={ref.name + ' campaigns'}
                  cols="Campaign:lead|Creators:num|Dates:meta|Final sales:money|Settling:settle|Status:pill"
                />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-cr" tab="creators" tabIndex={0}>
                <QuietTable
                  data={brandCreators}
                  label={ref.name + ' creators'}
                  sub="Handle"
                  avatar="portrait"
                  rowlinks={'Creator>' + ROUTES.adminCreators + '/>Slug'}
                  caption={brandCreators.note}
                  cols="Creator:person|Campaigns:meta|Clicks:num|Purchases:num|Final sales:money|Settling:settle|Form:form"
                  pageSize={20}
                />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-te" tab="team" tabIndex={0}>
                <QuietTable
                  data={brandTeam}
                  label={ref.name + ' team'}
                  avatar="initials"
                  cols="Name:person|Email:meta|Last active:meta|Role:text"
                  rowActions={[
                    {
                      label: 'Remove',
                      when: { col: 'Role', values: ['Member', 'Owner'] },
                      action: removeTeammate,
                      fields: { user: 'Id', brand_id: 'Brand id' },
                      confirm: 'They lose access to this brand.',
                      done: 'Removed from the team.',
                      danger: true,
                    },
                    {
                      label: 'Withdraw',
                      when: { col: 'Role', values: ['Invited'] },
                      action: withdrawInvite,
                      fields: { id: 'Id' },
                      confirm: 'Their invite link stops working.',
                      done: 'Invite withdrawn.',
                      danger: true,
                    },
                  ]}
                />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-am" tab="amazon" tabIndex={0}>
                <div className="m-card o-connCard">
                  <dl className="m-kv">
                    <div className="m-kv__row">
                      <dt>Amazon Ads</dt>
                      <dd>
                        <span className={'a-status -' + conn.tone}>{conn.status}</span>
                      </dd>
                    </div>
                    <div className="m-kv__row">
                      <dt>{ref.name + ', ' + conn.accountType + ', ' + brand.marketplaceLabel}</dt>
                      <dd className="u-meta">{'Last sync ' + conn.lastSync}</dd>
                    </div>
                  </dl>
                </div>
                <CsvImport brandId={id} campaigns={importChoices} />
              </TabPanel>
              <TabPanel className="m-tabPanel" id="p-ke" tab="api-keys" tabIndex={0}>
                <div className="m-card">
                  <ApiKeys brandId={id} />
                </div>
              </TabPanel>
            </Tabs>
          </div>
          <DialogInviteUser brandId={id} />
          <DialogRevoke />
        </div>
      </Dialogs>
    </main>
  );
}

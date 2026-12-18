import { setCreatorActive } from '@/lib/actions/forms';
import type { Metadata } from 'next';
import { DialogInviteCreators } from '@/components/partials/DialogInviteCreators';
import { QuietTable } from '@/components/table/QuietTable';
import { adminCreatorSheet } from '@/components/table/sheets';
import { ExportCsvButton, TableBox, TableSearch, TableSelect } from '@/components/table/TableBox';
import { ViewChip, ViewPanel, Views } from '@/components/table/Views';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { CreatorsBulk } from './_components/CreatorsBulk';
import {
  getCreatorCounts,
  listApplications,
  listBrands,
  listCampaignNamesWithCreators,
  listCreators,
  listExpiredConnectionHandles,
} from '@/lib/data';
import { pageLabel } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { options } from '@/lib/tables';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Creators: AIC Creator Platform',
  description: 'Every creator across all brands, with links, sales, earnings and status.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const [creators, invited, counts, brands, campaignNames, applications, activeSheet, invitedSheet, appliedSheet] =
    await Promise.all([
      listCreators('all'),
      listCreators('invited'),
      getCreatorCounts(),
      listBrands(),
      listCampaignNamesWithCreators(),
      listApplications(),
      adminCreatorSheet('active'),
      adminCreatorSheet('invited', 'Invited'),
      adminCreatorSheet('applied'),
    ]);
  /* a Connection value on each row (not a shown column) for the "Connection expired" filter */
  const expired = await listExpiredConnectionHandles();
  const hi = creators.head.indexOf('Handle');
  /* each creator's name links to their page, by slug; the earned column is named for the month it reports */
  const ni = creators.head.indexOf('Creator');
  const si = creators.head.indexOf('Slug');
  const links = creators.rows.map((r) => r[ni] + '>' + ROUTES.adminCreators + '/' + r[si]).join(';');
  const earned = creators.head.find((h) => h.startsWith('Earned, ')) ?? 'Earned, November';
  const ai = applications.head.indexOf('Creator');
  const appLinks = applications.rows.map((r) => r[ai] + '>' + ROUTES.adminApplications).join(';');
  const creatorsConn = {
    head: [...creators.head, 'Connection'],
    rows: creators.rows.map((r) => [...r, expired.includes(r[hi]) ? 'Connection expired' : 'Connected']),
  };
  // Active: the signed-up creators who are active (All also holds the inactive ones)
  const sti = creatorsConn.head.indexOf('Status');
  const activeConn = { ...creatorsConn, rows: creatorsConn.rows.filter((r) => r[sti] === 'Active') };
  const views: [string, string, number][] = [
    ['All', 'cr-all', creators.rows.length],
    ['Active', 'cr-active', activeConn.rows.length],
    ['Invited', 'cr-invited', counts.invited],
    ['Applied', 'cr-applied', counts.applied],
  ];
  const creatorActions = [
    {
      label: 'Deactivate',
      when: { col: 'Status', values: ['Active'] },
      action: setCreatorActive,
      fields: { creator: 'Id', active: '=false' },
      confirm: 'They can’t sign in; their figures and statements stay.',
      done: 'Marked inactive.',
      danger: true,
    },
    {
      label: 'Reactivate',
      when: { col: 'Status', values: ['Inactive'] },
      action: setCreatorActive,
      fields: { creator: 'Id', active: '=true' },
      done: 'Active again.',
    },
  ];
  const creatorCols =
    'Creator:person|Brands:text|Campaigns:text|Placements:places|Clicks:num|Final sales:money|' +
    earned +
    ':settle|Status:pill';
  const selects: [string, string[]][] = [
    ['Brand', options(brands, 'Brand')],
    ['Campaign', campaignNames],
    ['Placement', ['ManyChat', 'Facebook bio button', 'Link-in-bio']],
    ['Connection', ['Connection expired']],
  ];
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['invite-creators']}>
        <div className="t-app t-adminCreators">
          <TableBox creatorParam="search">
            <Views chip="All" table="cr-all" pager={pageLabel(creators.rows.length)}>
              <div className="o-appCol">
                <div className="o-pageHead">
                  <h1 className="u-title">Creators</h1>
                  <div className="o-pageHead__actions">
                    <ExportCsvButton name="aic-creators" className="a-button -secondary">
                      <Icon name="i-download" />
                      Export CSV
                    </ExportCsvButton>
                    <DialogOpen dialog="invite-creators" className="a-button -primary">
                      Invite to campaign
                    </DialogOpen>
                  </div>
                </div>
                <div className="m-toolbar">
                  <div className="m-chips" role="group" aria-label="Status">
                    {views.map(([label, table, n]) => (
                      <ViewChip key={label} label={label} table={table} pager={pageLabel(n)}>
                        {label}
                        <span className="a-chip__count">{n}</span>
                      </ViewChip>
                    ))}
                  </div>
                </div>
                <div className="m-toolbar -tight">
                  <label className="a-field -search">
                    <span className="sr-only">Search by name, handle or email</span>
                    <Icon name="i-search" />
                    <TableSearch className="a-input" placeholder="Search by name, handle or email" />
                  </label>
                  {selects.map(([name, values]) => (
                    <TableSelect key={name} name={name} label={name}>
                      <option value="">{name}</option>
                      {values.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </TableSelect>
                  ))}
                </div>
                <ViewPanel id="cr-all">
                  <QuietTable
                    data={creatorsConn}
                    label="Creators"
                    rowid="Handle"
                    select
                    sheet={activeSheet}
                    sub="Handle"
                    avatar="portrait"
                    empty="No creators match that search."
                    links={links}
                    cols={creatorCols}
                    pageSize={20}
                    rowActions={creatorActions}
                  />
                </ViewPanel>
                <ViewPanel id="cr-active">
                  <QuietTable
                    data={activeConn}
                    label="Active creators"
                    rowid="Handle"
                    select
                    sheet={activeSheet}
                    sub="Handle"
                    avatar="portrait"
                    empty="No active creators match that search."
                    links={links}
                    cols={creatorCols}
                    pageSize={20}
                    rowActions={creatorActions}
                  />
                </ViewPanel>
                <ViewPanel id="cr-invited">
                  <QuietTable
                    data={invited}
                    label="Invited creators"
                    sheet={invitedSheet}
                    sub="Handle"
                    avatar="portrait"
                    empty="No creators match that search."
                    cols="Creator:person|Email:meta|Brands:text|Campaigns:text"
                    pageSize={20}
                  />
                </ViewPanel>
                <ViewPanel id="cr-applied">
                  <QuietTable
                    data={applications}
                    label="Applied creators"
                    sheet={appliedSheet}
                    sub="Handle"
                    avatar="portrait"
                    empty="No creators match that search."
                    links={appLinks}
                    cols="Creator:person|Social accounts:text|Placements:places|Applied:meta"
                    pageSize={20}
                  />
                </ViewPanel>
                <CreatorsBulk />
              </div>
            </Views>
            {/* inside the table box, so creators ticked in the table come pre-picked */}
            <DialogInviteCreators />
          </TableBox>
        </div>
      </Dialogs>
    </main>
  );
}

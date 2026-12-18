import type { Metadata } from 'next';
import { Icon } from '@/components/ui/Icon';
import { QuietTable } from '@/components/table/QuietTable';
import { brandCreatorSheet } from '@/components/table/sheets';
import { ExportCsvButton, TableBox, TableSearch, TableSelect } from '@/components/table/TableBox';
import { getBrand, getBrandPeriod, listBrandCreators, listCampaignDetails } from '@/lib/data';
import { rangeLabel } from '@/lib/format';
import { pageBrand } from '../_components/pageBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Creators, ' + brand.name + ': AIC Creator Platform',
    description: 'Every creator working with ' + brand.name + ', ranked by sales.',
    robots: { index: false },
  };
}

export default async function Page() {
  const brandId = await pageBrand('/brand/creators');
  const [creators, period, sheet, campaigns, brand] = await Promise.all([
    listBrandCreators(brandId),
    getBrandPeriod(),
    brandCreatorSheet(),
    listCampaignDetails(brandId),
    getBrand(brandId),
  ]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-brandCreators">
        <TableBox creatorParam="search">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Creators</h1>
              <span className="o-pageHead__meta">{rangeLabel(period.days)}</span>
              <div className="o-pageHead__actions">
                <ExportCsvButton
                  name={brand.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-creators'}
                  className="a-button -secondary"
                >
                  <Icon name="i-download" />
                  Export CSV
                </ExportCsvButton>
              </div>
            </div>
            <div className="m-toolbar">
              <label className="a-field -search">
                <span className="sr-only">Search creators</span>
                <Icon name="i-search" />
                <TableSearch className="a-input" placeholder="Search creators" />
              </label>
              <TableSelect name="campaign" label="Campaign">
                <option value="">All campaigns</option>
                {campaigns.map((c) => (
                  <option key={c.id}>{c.name}</option>
                ))}
              </TableSelect>
              <TableSelect name="placement" label="Placement">
                <option value="">All placements</option>
                <option>ManyChat</option>
                <option>ManyChat growth</option>
                <option>Link-in-bio</option>
                <option>Facebook bio button</option>
              </TableSelect>
            </div>
            <QuietTable
              rowid="Handle"
              sheet={sheet}
              cards="Creator|Final sales|Settling"
              sub="Handle"
              avatar="portrait"
              pageSize={20}
              data={creators}
              label="Creators"
              cols="Creator:person|Campaigns:text|Placements:places|Clicks:num|Purchases:num|Final sales:money|Settling:settle|Form:form"
              caption={
                creators.rows.length ? creators.note : 'Creators show here once they join one of your campaigns.'
              }
            />
          </div>
        </TableBox>
      </div>
    </main>
  );
}

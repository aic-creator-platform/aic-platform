import type { Metadata } from 'next';
import { QuietTable } from '@/components/table/QuietTable';
import { TableBox, TableSelect } from '@/components/table/TableBox';
import { getBrand, listBrandTrackingLinks, listCampaignDetails } from '@/lib/data';
import { pageBrand } from '../_components/pageBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Tracking links, ' + brand.name + ': AIC Creator Platform',
    description: 'Every tracking link for ' + brand.name + "'s creators.",
    robots: { index: false },
  };
}

export default async function Page() {
  const brandId = await pageBrand('/brand/links');
  const [links, campaigns] = await Promise.all([listBrandTrackingLinks(brandId), listCampaignDetails(brandId)]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-brandLinks">
        <TableBox creatorParam="filter">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Tracking links</h1>
            </div>
            <p className="o-pageHead__intro">
              Each link is a unique Amazon Attribution tag for one creator, campaign and placement.
            </p>
            <div className="m-toolbar">
              <TableSelect name="creator" label="Creator">
                <option value="">All creators</option>
                {[...new Set(links.rows.map((r) => r[links.head.indexOf('Creator')]))].sort().map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </TableSelect>
              <TableSelect name="campaign" label="Campaign">
                <option value="">Campaign</option>
                {campaigns.map((c) => (
                  <option key={c.id}>{c.name}</option>
                ))}
              </TableSelect>
              <TableSelect name="placement" label="Placement">
                <option value="">Placement</option>
                <option>ManyChat</option>
                <option>ManyChat growth</option>
                <option>Facebook bio button</option>
                <option>Link-in-bio</option>
              </TableSelect>
            </div>
            <QuietTable
              data={links}
              label="Tracking links"
              pageSize={20}
              cols="Creator:lead|Campaign:text|Placement:text|Link:link|Clicks:num|Purchases:num|Final sales:money"
              caption={
                links.rows.length
                  ? undefined
                  : 'Tracking links are made when creators join a campaign and Amazon Ads is connected.'
              }
            />
          </div>
        </TableBox>
      </div>
    </main>
  );
}

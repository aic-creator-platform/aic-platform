import type { Metadata } from 'next';
import { QuietTable } from '@/components/table/QuietTable';
import { TableBox, TableSelect } from '@/components/table/TableBox';
import { listAllTrackingLinks, listBrands } from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { options } from '@/lib/tables';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Tracking links: AIC Creator Platform',
  description: 'Every tracking link by creator, brand, campaign and placement.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const [links, brands] = await Promise.all([listAllTrackingLinks(), listBrands()]);
  /* each creator's name links to their page, by slug */
  const creatorLinks = links.rows
    .map(
      (r) =>
        r[links.head.indexOf('Creator')] + '>' + ROUTES.adminCreators + '/' + r[links.head.indexOf('Creator slug')],
    )
    .join(';');
  const selects: [string, string[]][] = [
    ['Brand', options(brands, 'Brand')],
    ['Campaign', options(links, 'Campaign')],
    ['Placement', ['ManyChat', 'Facebook bio button', 'Link-in-bio']],
    ['Creator', options(links, 'Creator')],
  ];
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-adminLinks">
        <TableBox creatorParam="filter">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Tracking links</h1>
            </div>
            <p className="o-pageHead__intro">
              Each link is a unique Amazon Attribution tag for one creator, brand, campaign and placement.
            </p>
            <div className="m-toolbar">
              {selects.map(([name, values]) => (
                <TableSelect key={name} name={name} label={name}>
                  <option value="">{name}</option>
                  {values.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </TableSelect>
              ))}
            </div>
            <QuietTable
              data={links}
              label="Tracking links"
              links={creatorLinks}
              cols="Link:link|Creator:lead|Brand:text|Campaign:text|Placement:text|Clicks:num|Purchases:num|Final sales:money|Created:meta"
              pageSize={20}
            />
          </div>
        </TableBox>
      </div>
    </main>
  );
}

import type { Metadata } from 'next';
import { QuietTable } from '@/components/table/QuietTable';
import { TableBox, TableSearch } from '@/components/table/TableBox';
import { DialogX } from '@/components/ui/Dialog';
import { DialogOpen, Dialogs, ModalDialog } from '@/components/ui/Dialogs';
import { CheckedForm, CheckedInput, FieldError, FormConfirm } from '@/components/ui/Form';
import { Icon } from '@/components/ui/Icon';
import { addBrand } from '@/lib/actions/forms';
import { countArchivedBrands, getAccessRequest, listBrands } from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';
import { Dropdown } from '@/components/ui/Dropdown';

export const metadata: Metadata = {
  title: 'Brands: AIC Creator Platform',
  description: 'Every brand on AIC, its Amazon Ads connection, campaigns, creators and sales.',
  robots: { index: false },
};

const RULES = { brand_user_email: { error: 'Enter an email we can reply to.' } };

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; archived?: string }> }) {
  await requireArea('admin');
  // ?from=<request id>: Add a brand filled in from that access request (Access requests, Add brand);
  // ?archived=1: the archived brands instead
  const { from, archived } = await searchParams;
  const showArchived = archived === '1';
  const [brands, request, archivedCount] = await Promise.all([
    listBrands(showArchived),
    from ? getAccessRequest(from) : null,
    countArchivedBrands(),
  ]);
  /* each brand's name links to its page, by slug */
  const links = brands.rows
    .map((r) => r[brands.head.indexOf('Brand')] + '>' + ROUTES.adminBrands + '/' + r[brands.head.indexOf('Slug')])
    .join(';');
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['add-brand']}>
        <div className="t-app t-adminBrands">
          <TableBox>
            <div className="o-appCol">
              <div className="o-pageHead">
                <h1 className="u-title">{showArchived ? 'Archived brands' : 'Brands'}</h1>
                <div className="o-pageHead__actions">
                  <DialogOpen dialog="add-brand" className="a-button -primary">
                    <Icon name="i-plus" />
                    Add brand
                  </DialogOpen>
                </div>
              </div>
              <div className="m-toolbar">
                <label className="a-field -search">
                  <span className="sr-only">Search brands</span>
                  <Icon name="i-search" />
                  <TableSearch className="a-input" placeholder="Search brands" />
                </label>
              </div>
              <QuietTable
                data={brands}
                label="Brands"
                rowid="1"
                links={links}
                cols="Brand:lead|Marketplace:meta|Amazon Ads:pill|Campaigns:num|Creators:num|Final sales, 30 days:money|Last sync:meta"
                empty={showArchived ? 'No archived brands.' : 'No brands match that search.'}
              />
              {showArchived ? (
                <p className="u-note">
                  <a className="a-link" href={ROUTES.adminBrands}>
                    Back to brands
                  </a>
                </p>
              ) : archivedCount > 0 ? (
                <p className="u-note">
                  <a className="a-link" href={ROUTES.adminBrands + '?archived=1'}>
                    {'Archived brands (' + archivedCount + ')'}
                  </a>
                </p>
              ) : null}
            </div>
          </TableBox>
          <ModalDialog className="m-dialog" id="add-brand" aria-labelledby="add-brand-title">
            <CheckedForm rules={RULES} method="dialog">
              <div className="m-dialog__head">
                <h2 className="m-dialog__title" id="add-brand-title">
                  Add a brand
                </h2>
                <DialogX />
              </div>
              <div className="m-dialog__body">
                <p>
                  Create the brand, then invite the person who manages its Amazon Ads. They set a password and connect
                  Amazon Ads themselves.
                </p>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="ab-name">
                    Brand name
                  </label>
                  <input
                    className="a-input"
                    id="ab-name"
                    name="brand_name"
                    type="text"
                    autoComplete="organization"
                    defaultValue={request?.company ?? ''}
                  />
                  {request ? <input type="hidden" name="request_id" value={request.id} /> : null}
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="ab-market">
                    Marketplace
                  </label>
                  <Dropdown
                    id="ab-market"
                    name="marketplace"
                    options={[{ value: 'Amazon.com', label: 'Amazon.com' }]}
                  />
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="ab-user">
                    Brand user&apos;s name
                  </label>
                  <input
                    className="a-input"
                    id="ab-user"
                    name="brand_user_name"
                    type="text"
                    autoComplete="name"
                    defaultValue={request?.name ?? ''}
                  />
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="ab-email">
                    Brand user&apos;s email
                  </label>
                  <CheckedInput
                    className="a-input"
                    id="ab-email"
                    name="brand_user_email"
                    type="email"
                    autoComplete="email"
                    defaultValue={request?.email ?? ''}
                    aria-describedby="ab-email-err"
                  />
                  <FieldError name="brand_user_email" id="ab-email-err" />
                </div>
                <div className="m-banner">
                  <Icon name="i-info" />
                  <p className="m-banner__text">
                    Amazon Attribution is only available to sellers enrolled in Brand Registry and to vendors, in
                    supported marketplaces, so each brand must qualify.
                  </p>
                </div>
              </div>
              <div className="m-dialog__foot">
                <FormConfirm
                  className="a-button -primary"
                  dialog="add-brand"
                  action={addBrand}
                  toast="Brand added. Invite sent."
                >
                  Add brand and send invite
                </FormConfirm>
              </div>
            </CheckedForm>
          </ModalDialog>
        </div>
      </Dialogs>
    </main>
  );
}

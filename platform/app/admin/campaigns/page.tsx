import type { Metadata } from 'next';
import { DialogInviteCreators } from '@/components/partials/DialogInviteCreators';
import { QuietTable } from '@/components/table/QuietTable';
import { TableBox, TableChip } from '@/components/table/TableBox';
import { DialogX } from '@/components/ui/Dialog';
import { DialogOpen, Dialogs, ModalDialog } from '@/components/ui/Dialogs';
import { CheckedForm, FormConfirm } from '@/components/ui/Form';
import { Icon } from '@/components/ui/Icon';
import { createCampaign } from '@/lib/actions/forms';
import { listAllCampaigns, listBrands } from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { countBy, options } from '@/lib/tables';
import { requireArea } from '@/lib/server/viewer';
import { Dropdown } from '@/components/ui/Dropdown';
import { DatePicker } from '@/components/ui/DatePicker';
import { calendarToday } from '@/lib/range';

const NO_RULES = {};

export const metadata: Metadata = {
  title: 'Campaigns: AIC Creator Platform',
  description: 'Every campaign across all brands, with creators, dates and sales.',
  robots: { index: false },
};

const STATUSES = ['Live', 'Scheduled', 'Ended', 'Draft'];

export default async function Page() {
  await requireArea('admin');
  const [all, brands] = await Promise.all([listAllCampaigns(), listBrands()]);
  const counts = countBy(all, 'Status');
  /* each campaign links to its own page: details, brief, state, creators and links */
  const ci = all.head.indexOf('Campaign');
  const ii = all.head.indexOf('Id');
  const links = all.rows.map((r) => r[ci] + '>' + ROUTES.adminCampaigns + '/' + r[ii]).join(';');
  const firstBrand = options(brands, 'Brand')[0] ?? '';
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['create-campaign', 'invite-creators']}>
        <div className="t-app t-adminCampaigns">
          <TableBox chips={STATUSES}>
            <div className="o-appCol">
              <div className="o-pageHead">
                <h1 className="u-title">Campaigns</h1>
                <div className="o-pageHead__actions">
                  <DialogOpen dialog="create-campaign" className="a-button -primary">
                    <Icon name="i-plus" />
                    Create campaign
                  </DialogOpen>
                </div>
              </div>
              <div className="m-toolbar">
                <div className="m-chips" role="group" aria-label="Status">
                  {STATUSES.map((st) => (
                    <TableChip key={st} value={st}>
                      {st}
                      <span className="a-chip__count">{counts[st] || 0}</span>
                    </TableChip>
                  ))}
                </div>
              </div>
              <QuietTable
                data={all}
                label="Campaigns"
                filter="Status"
                rowid="1"
                links={links}
                cols="Campaign:lead|Brand:text|Creators:num|Starts:meta|Ends:meta|Final sales:money|Settling:settle|Status:pill"
              />
            </div>
          </TableBox>
          {/* Create a campaign; Create campaign opens Invite creators next */}
          <ModalDialog className="m-dialog" id="create-campaign" aria-labelledby="cc-title">
            <CheckedForm rules={NO_RULES} method="dialog">
              <div className="m-dialog__head">
                <h2 className="m-dialog__title" id="cc-title">
                  Create a campaign
                </h2>
                <DialogX />
              </div>
              <div className="m-dialog__body">
                <div className="a-field">
                  <label className="a-field__label" htmlFor="cc-brand">
                    Brand
                  </label>
                  <Dropdown
                    id="cc-brand"
                    name="brand"
                    defaultValue={firstBrand}
                    placeholder="Add a brand first"
                    options={options(brands, 'Brand').map((b) => ({ value: b, label: b }))}
                  />
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="cc-name">
                    Campaign name
                  </label>
                  <input className="a-input" id="cc-name" name="campaign_name" type="text" />
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="cc-asin">
                    Amazon product
                  </label>
                  <input
                    className="a-input"
                    id="cc-asin"
                    name="amazon_product"
                    type="text"
                    aria-describedby="cc-asin-help"
                  />
                  <p className="a-field__help" id="cc-asin-help">
                    Paste the product page link or its ASIN. Every tracking link in this campaign points here.
                  </p>
                </div>
                <div className="m-fieldRow">
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="cc-start">
                      Starts
                    </label>
                    <DatePicker id="cc-start" name="starts" defaultValue={calendarToday()} />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="cc-end">
                      Ends <span className="a-field__tag">Optional</span>
                    </label>
                    <DatePicker id="cc-end" name="ends" optional placeholder="No end date" />
                  </div>
                </div>
              </div>
              <div className="m-dialog__foot">
                <FormConfirm
                  className="a-button -primary"
                  dialog="create-campaign"
                  action={createCampaign}
                  toast="Campaign created. Use Invite creators on it to add creators."
                >
                  Create campaign
                </FormConfirm>
              </div>
            </CheckedForm>
          </ModalDialog>
          <DialogInviteCreators />
        </div>
      </Dialogs>
    </main>
  );
}

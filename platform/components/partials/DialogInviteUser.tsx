/* AIC Creator Platform: Invite a user (users and roles, a brand's detail). The brand list and the preselected
   brand come from lib/data. */
import { DialogX } from '@/components/ui/Dialog';
import { ModalDialog } from '@/components/ui/Dialogs';
import { CheckedForm, CheckedInput, FieldError, FormConfirm } from '@/components/ui/Form';
import { inviteUser } from '@/lib/actions/forms';
import { findBrandRef, firstBrandRef, listBrands } from '@/lib/data';
import { choices } from '@/lib/tables';
import { RoleFields } from './RoleFields';
import { Dropdown } from '@/components/ui/Dropdown';

const RULES = { email: { error: 'Enter an email we can reply to.' } };

export async function DialogInviteUser({ brandId }: { brandId?: string }) {
  const brandChoices = choices(await listBrands(), 'Brand', 'Slug');
  const ref = brandId ?? (await firstBrandRef());
  const brand = ref ? await findBrandRef(ref) : null;
  return (
    <ModalDialog className="m-dialog" id="invite-user" aria-labelledby="invite-user-title">
      <CheckedForm rules={RULES} method="dialog">
        <div className="m-dialog__head">
          <h2 className="m-dialog__title" id="invite-user-title">
            Invite a user
          </h2>
          <DialogX />
        </div>
        <div className="m-dialog__body">
          <div className="a-field">
            <label className="a-field__label" htmlFor="iu-name">
              Name
            </label>
            <input className="a-input" id="iu-name" name="name" type="text" autoComplete="name" />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor="iu-email">
              Email
            </label>
            <CheckedInput
              className="a-input"
              id="iu-email"
              name="email"
              type="email"
              autoComplete="email"
              aria-describedby="iu-email-err"
            />
            <FieldError name="email" id="iu-email-err" />
          </div>
          <RoleFields
            brandSelect={
              <Dropdown
                id="iu-brand"
                name="brand"
                defaultValue={brand?.slug}
                placeholder="Add a brand first"
                options={brandChoices}
              />
            }
          />
        </div>
        <div className="m-dialog__foot">
          <FormConfirm className="a-button -primary" dialog="invite-user" action={inviteUser}>
            Send invite
          </FormConfirm>
        </div>
      </CheckedForm>
    </ModalDialog>
  );
}

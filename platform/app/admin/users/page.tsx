import { setUserActive, withdrawInvite } from '@/lib/actions/forms';
import type { Metadata } from 'next';
import { DialogInviteUser } from '@/components/partials/DialogInviteUser';
import { QuietTable } from '@/components/table/QuietTable';
import { TableBox, TableChip } from '@/components/table/TableBox';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { listUsers } from '@/lib/data';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Users and roles: AIC Creator Platform',
  description: 'Who can sign in to AIC, and what each role can see.',
  robots: { index: false },
};

const ROLES = ['Admin', 'Brand', 'Creator'];

export default async function Page() {
  await requireArea('admin');
  const users = await listUsers();
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['invite-user']}>
        <div className="t-app t-adminUsers">
          <TableBox chips={ROLES}>
            <div className="o-appCol">
              <div className="o-pageHead">
                <h1 className="u-title">Users and roles</h1>
                <div className="o-pageHead__actions">
                  <DialogOpen dialog="invite-user" className="a-button -primary">
                    <Icon name="i-plus" />
                    Invite user
                  </DialogOpen>
                </div>
              </div>
              {/* Roles: one card per role, laid out so a fourth fits */}
              <ul className="m-roles">
                <li className="m-roles__card">
                  <span className="a-status -neutral">Admin</span>
                  <p>Manages brands, creators, campaigns, commission rules and user access.</p>
                </li>
                <li className="m-roles__card">
                  <span className="a-status -neutral">Brand</span>
                  <p>Sees one brand&apos;s campaigns, creators and reports, and never another brand&apos;s.</p>
                </li>
                <li className="m-roles__card">
                  <span className="a-status -neutral">Creator</span>
                  <p>Sees their own links, clicks, sales and earnings.</p>
                </li>
              </ul>
              <div className="m-toolbar">
                <div className="m-chips" role="group" aria-label="Role">
                  {ROLES.map((r) => (
                    <TableChip key={r} value={r}>
                      {r}
                    </TableChip>
                  ))}
                </div>
              </div>
              <QuietTable
                data={users}
                label="Users"
                avatar="initials"
                filter="Role"
                copyInvite="Invited"
                copyInviteKind="invite"
                cols="Name:person|Email:meta|Role:text|Brand:text|Last active:meta|Status:pill"
                pageSize={20}
                rowActions={[
                  {
                    label: 'Deactivate',
                    when: { col: 'Status', values: ['Active'] },
                    action: setUserActive,
                    fields: { user: 'Id', active: '=false' },
                    confirm: 'They’re signed out and can’t sign in.',
                    done: 'Deactivated.',
                    danger: true,
                  },
                  {
                    label: 'Reactivate',
                    when: { col: 'Status', values: ['Deactivated'] },
                    action: setUserActive,
                    fields: { user: 'Id', active: '=true' },
                    done: 'Reactivated. They can sign in again.',
                  },
                  {
                    label: 'Withdraw',
                    when: { col: 'Status', values: ['Invited'] },
                    action: withdrawInvite,
                    fields: { id: 'Id' },
                    confirm: 'Their invite link stops working.',
                    done: 'Invite withdrawn.',
                    danger: true,
                  },
                ]}
              />
            </div>
          </TableBox>
          <DialogInviteUser />
        </div>
      </Dialogs>
    </main>
  );
}

'use client';
/* AIC Creator Platform: Invite a teammate (brand settings, Team). Name and email; the invite email links to the
   brand's setup page. Done closes the dialog and reads the team again, so the invite shows in the list. */
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { InviteLinkDialog } from '@/components/partials/InviteLinkDialog';
import { useToast } from '@/components/providers/ToastProvider';
import { DialogX } from '@/components/ui/Dialog';
import { ModalDialog, useDialogs } from '@/components/ui/Dialogs';
import { fieldsOf, send } from '@/lib/actions';
import { inviteTeammate } from '@/lib/actions/forms';

export function TeamInvite({ brand, brandId }: { brand: string; brandId: string }) {
  const router = useRouter();
  const toast = useToast();
  const { close } = useDialogs();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    const a = await send(inviteTeammate, { ...fieldsOf(form), brand_id: brandId });
    setBusy(false);
    if (!a.ok) return setError(a.error);
    setError('');
    form.reset();
    close();
    toast(a.added ? a.name + ' is back on the team' : 'Invite sent');
    if (a.url) setLink({ name: a.name, url: a.url });
    router.refresh();
  }

  return (
    <>
      <InviteLinkDialog name={link?.name ?? ''} url={link?.url ?? null} onClose={() => setLink(null)} />
      <ModalDialog className="m-dialog" id="invite-teammate" aria-labelledby="it-title">
        <form noValidate onSubmit={invite}>
          <div className="m-dialog__head">
            <h2 className="m-dialog__title" id="it-title">
              Invite a teammate
            </h2>
            <DialogX />
          </div>
          <div className="m-dialog__body">
            <p>{'They’ll get an email to set a password and see ' + brand + ' in AIC.'}</p>
            <div className="a-field">
              <label className="a-field__label" htmlFor="it-name">
                Name
              </label>
              <input className="a-input" id="it-name" name="name" type="text" autoComplete="name" maxLength={120} />
            </div>
            <div className="a-field">
              <label className="a-field__label" htmlFor="it-email">
                Email
              </label>
              <input className="a-input" id="it-email" name="email" type="email" autoComplete="email" required />
            </div>
            <p className="m-formStatus -fail" role="alert">
              {error}
            </p>
          </div>
          <div className="m-dialog__foot">
            <button type="submit" className="a-button -primary" disabled={busy}>
              Send invite
            </button>
          </div>
        </form>
      </ModalDialog>
    </>
  );
}

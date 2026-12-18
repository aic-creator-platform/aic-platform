'use client';
/* AIC Creator Platform: Create key. Picks the brand and a name, then shows the new key once, with Copy: only its
   hash is kept, so it can't be shown again. Done closes the dialog and refreshes the list. */
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { DialogX } from '@/components/ui/Dialog';
import { ModalDialog, useDialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { fieldsOf, send } from '@/lib/actions';
import { createApiKey } from '@/lib/actions/forms';
import { copyText } from '@/lib/client/files';
import { Dropdown } from '@/components/ui/Dropdown';

export function CreateKeyDialog({
  brands,
  brand,
}: {
  /** each brand's id (or slug) and name */
  brands: { value: string; label: string }[];
  brand: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const { close } = useDialogs();
  const [made, setMade] = useState<{ key: string; name: string; brand: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const a = await send(createApiKey, fieldsOf(e.currentTarget));
    setBusy(false);
    if (!a.ok) return setError(a.error);
    setError('');
    setMade({ key: a.key, name: a.name, brand: a.brand });
  }

  function done() {
    setMade(null);
    close();
    router.refresh();
  }

  return (
    <ModalDialog className="m-dialog" id="create-key" aria-labelledby="ck-title">
      <div className="m-dialog__head">
        <h2 className="m-dialog__title" id="ck-title">
          {made ? 'Copy your new key' : 'Create key'}
        </h2>
        <DialogX />
      </div>
      {made ? (
        <>
          <div className="m-dialog__body">
            <p>
              {made.brand +
                ', ' +
                made.name +
                '. This is the only time the full key is shown. Copy it now and keep it somewhere safe.'}
            </p>
            <p>
              <code className="m-keyRow__val">{made.key}</code>
            </p>
          </div>
          <div className="m-dialog__foot">
            <button
              type="button"
              className="a-button -secondary"
              onClick={async () =>
                toast((await copyText(made.key)) ? 'Copied' : 'Couldn’t copy. Select the key and copy it.')
              }
            >
              <Icon name="i-copy" />
              Copy key
            </button>
            <button type="button" className="a-button -primary" onClick={done}>
              I&apos;ve copied it
            </button>
          </div>
        </>
      ) : (
        <form noValidate onSubmit={create}>
          <div className="m-dialog__body">
            <div className="a-field">
              <label className="a-field__label" htmlFor="ck-brand">
                Brand
              </label>
              <Dropdown
                id="ck-brand"
                name="brand"
                defaultValue={brand || undefined}
                placeholder="Add a brand first"
                options={brands}
              />
            </div>
            <div className="a-field">
              <label className="a-field__label" htmlFor="ck-name">
                Key name
              </label>
              <input
                className="a-input"
                id="ck-name"
                name="name"
                type="text"
                maxLength={60}
                placeholder="Reporting, spreadsheet sync…"
              />
            </div>
            <p className="m-formStatus -fail" role="alert">
              {error}
            </p>
          </div>
          <div className="m-dialog__foot">
            <button type="submit" className="a-button -primary" disabled={busy}>
              Create key
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}

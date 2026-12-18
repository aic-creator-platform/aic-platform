'use client';
/* AIC Creator Platform: the subscription hook's endpoint, saved through saveSubscriptionEndpoint, and its signing
   secret. The receiver checks each event's X-AIC-Signature with the secret, so an admin can show it (masked until
   asked, each look audited on the server) and copy it, or rotate it after a confirm: the old one stops working at
   once, for events still waiting to go out too. */
import { useRef, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { DialogClose, DialogX } from '@/components/ui/Dialog';
import { DialogOpen, ModalDialog, useDialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { SaveButton } from '@/components/ui/SaveButton';
import { send } from '@/lib/actions';
import { saveSubscriptionEndpoint, sendWebhookTest } from '@/lib/actions/forms';
import { rotateWebhookSecret, showWebhookSecret } from '@/lib/actions/webhooks';
import { copyText } from '@/lib/client/files';

export function SubscriptionHook({ url }: { url: string }) {
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  async function show() {
    setBusy(true);
    const a = await send(showWebhookSecret);
    setBusy(false);
    if (!a.ok) return toast(a.error);
    setSecret(a.secret);
  }

  async function copy() {
    if (secret) toast((await copyText(secret)) ? 'Copied' : 'Couldn’t copy. Select the secret and copy it.');
  }

  return (
    <>
      <div className="o-settings__section">
        <div className="a-field">
          <label className="a-field__label" htmlFor="sub-url">
            Endpoint URL
          </label>
          <input
            ref={input}
            className="a-input"
            id="sub-url"
            name="subscription_endpoint_url"
            type="url"
            defaultValue={url}
          />
        </div>
        <div className="m-card__actions">
          <button
            type="button"
            className="a-button -secondary"
            disabled={testing}
            onClick={async () => {
              setTesting(true);
              const a = await send(sendWebhookTest, {});
              setTesting(false);
              toast(a.ok ? a.message : a.error);
            }}
          >
            {testing ? 'Sending…' : 'Send a test event'}
          </button>
          <SaveButton
            className="a-button -primary"
            action={saveSubscriptionEndpoint}
            fields={() => ({ subscription_endpoint_url: input.current?.value ?? '' })}
          >
            Save
          </SaveButton>
        </div>
      </div>
      <div className="m-card o-settings__section">
        <div className="m-keyRow">
          <p className="m-keyRow__name">
            Signing secret
            <small>Your billing system uses it to check that each event came from AIC.</small>
          </p>
          <p>
            <code className="m-keyRow__val" aria-live="polite">
              {secret ?? 'whsec_••••••••'}
            </code>
          </p>
          <div className="m-keyRow__acts">
            {secret ? (
              <button type="button" className="a-button -secondary -sm" onClick={copy}>
                <Icon name="i-copy" />
                Copy
              </button>
            ) : (
              <button type="button" className="a-button -secondary -sm" onClick={show} disabled={busy}>
                Show
              </button>
            )}
            <DialogOpen dialog="rotate-secret" className="a-button -secondary -sm">
              Rotate
            </DialogOpen>
          </div>
        </div>
      </div>
      <RotateSecretDialog onRotated={setSecret} />
    </>
  );
}

function RotateSecretDialog({ onRotated }: { onRotated: (secret: string) => void }) {
  const { close } = useDialogs();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function rotate() {
    setBusy(true);
    const a = await send(rotateWebhookSecret);
    setBusy(false);
    if (!a.ok) return toast(a.error);
    onRotated(a.secret);
    close();
    toast('New signing secret made. Copy it into your billing system.');
  }

  return (
    <ModalDialog className="m-dialog" id="rotate-secret" aria-labelledby="rs-title">
      <div className="m-dialog__head">
        <h2 className="m-dialog__title" id="rs-title">
          Rotate the signing secret?
        </h2>
        <DialogX />
      </div>
      <div className="m-dialog__body">
        <p>
          The current secret stops working straight away, for events still waiting to go out too. Your billing system
          will refuse events until it has the new one.
        </p>
      </div>
      <div className="m-dialog__foot">
        <DialogClose className="a-button -secondary">Cancel</DialogClose>
        <button type="button" className="a-button -danger" onClick={rotate} disabled={busy}>
          Rotate secret
        </button>
      </div>
    </ModalDialog>
  );
}

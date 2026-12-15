'use client';
/* AIC Creator Platform: the Amazon Ads connection card in brand settings. Connect and Reconnect ask the server for
   Amazon's consent address and send the browser there (connectAmazonAds); Amazon's answer comes back as ?amazon=,
   shown in the banner (lib/amazon-result.ts). Once connected with several profiles (or a vendor profile with several advertisers) the
   person picks the one that runs the brand. Retry sync queues a sync now; Disconnect is confirmed in its dialog. */
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { AmazonProfileFields, type ProfileOption } from '@/components/partials/AmazonProfileFields';
import { DialogOpen, useDialogDone } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { fieldsOf, send } from '@/lib/actions';
import { amazonResultText } from '@/lib/amazon-result';
import { connectAmazonAds, retrySync, saveAdvertiserProfile } from '@/lib/actions/forms';

export type { ProfileOption };

type Status = 'connected' | 'failed' | 'expired' | 'disconnected' | 'none';

const PILL: Record<Status, { cls: string; text: string }> = {
  connected: { cls: '-final', text: 'Connected' },
  failed: { cls: '-settling', text: 'Sync failed' },
  expired: { cls: '-settling', text: 'Reconnect needed' },
  disconnected: { cls: '-settling', text: 'Not connected' },
  none: { cls: '-settling', text: 'Not connected' },
};

const fail = (error: string) => window.dispatchEvent(new CustomEvent('aic:action-error', { detail: error }));

export function AmazonConnection({
  status,
  needsProfile,
  account,
  lastSync,
  lastError,
  result,
  profiles,
  profilesFailed = false,
  syncQueued,
  brand,
  brandId,
}: {
  status: Status;
  needsProfile: boolean;
  /** "Haverly Skin, seller, Amazon.com" */
  account: string;
  lastSync: string;
  lastError: string | null;
  result: string | null;
  profiles: ProfileOption[] | null;
  /** Amazon didn't answer when asked for the profiles (not the same as having none) */
  profilesFailed?: boolean;
  syncQueued: boolean;
  brand: string;
  brandId: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const disconnected = useDialogDone('disconnect');
  const [busy, setBusy] = useState<'' | 'connect' | 'retry' | 'profile'>('');
  const [queued, setQueued] = useState(syncQueued);

  // after Disconnect is confirmed, read the connection again
  useEffect(() => {
    if (disconnected) router.refresh();
  }, [disconnected, router]);

  const live = !disconnected && (status === 'connected' || status === 'failed');
  const shown: Status = disconnected ? 'disconnected' : status;
  const note = result ? amazonResultText(result, brand) : null;

  async function connect() {
    setBusy('connect');
    const a = await send(connectAmazonAds, { return_to: 'settings', brand_id: brandId });
    if (a.ok) {
      window.location.assign(a.url);
      return;
    }
    setBusy('');
    fail(a.error);
  }

  async function retry() {
    setBusy('retry');
    const a = await send(retrySync, { brand_id: brandId });
    setBusy('');
    if (!a.ok) return fail(a.error);
    setQueued(true);
    toast('Sync queued. Figures update within a few minutes.');
  }

  async function saveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy('profile');
    const a = await send(saveAdvertiserProfile, { ...fieldsOf(e.currentTarget), brand_id: brandId });
    setBusy('');
    if (!a.ok) return fail(a.error);
    toast('Saved');
    router.replace('/brand/settings');
    router.refresh();
  }

  return (
    <div className="m-card o-connCard">
      {note && (
        <div className="m-banner" role="status">
          <Icon name="i-info" />
          <p className="m-banner__text">{note}</p>
        </div>
      )}
      <dl className="m-kv">
        <div className="m-kv__row">
          <dt>Amazon Ads</dt>
          <dd>
            <span className={'a-status ' + PILL[shown].cls}>{PILL[shown].text}</span>
          </dd>
        </div>
        <div className="m-kv__row">
          <dt>{account}</dt>
          <dd className="u-meta">{queued ? 'Sync queued' : 'Last sync ' + lastSync}</dd>
        </div>
        {live && lastError && status === 'failed' && (
          <div className="m-kv__row">
            <dt>Last error</dt>
            <dd className="u-meta">{lastError}</dd>
          </div>
        )}
      </dl>
      {live && needsProfile && profiles && profiles.length > 0 && (
        <form className="o-auth__fields" noValidate onSubmit={saveProfile}>
          <AmazonProfileFields profiles={profiles} idPrefix="sa" />
          <button className="a-button -primary" type="submit" disabled={busy !== ''}>
            Save profile
          </button>
        </form>
      )}
      {live && needsProfile && profilesFailed && (
        <p className="u-note">
          Amazon didn’t answer when AIC asked for your advertiser profiles. Reload this page in a moment to choose one.
          If it keeps happening, let the AIC team know.
        </p>
      )}
      {live && needsProfile && profiles && profiles.length === 0 && (
        <p className="u-note">
          Amazon didn’t list an advertiser profile AIC can use for this account. Reconnect with the account that runs{' '}
          {brand + '’s ads.'}
        </p>
      )}
      <div className="m-card__actions">
        {live ? (
          <>
            <button className="a-button -secondary" type="button" disabled={busy !== '' || queued} onClick={retry}>
              Retry sync
            </button>
            <button className="a-button -secondary" type="button" disabled={busy !== ''} onClick={connect}>
              Reconnect
            </button>
            <DialogOpen dialog="disconnect" className="a-button -secondary">
              Disconnect
            </DialogOpen>
          </>
        ) : (
          <button className="a-button -primary" type="button" disabled={busy !== ''} onClick={connect}>
            {shown === 'expired' ? 'Reconnect Amazon Ads' : 'Connect Amazon Ads'}
          </button>
        )}
      </div>
    </div>
  );
}

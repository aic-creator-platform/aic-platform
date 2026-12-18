'use client';
/* AIC Creator Platform: Discord notifications. The webhook URL is saved with its own button (a saved one shows
   masked, and leaving it as is keeps it); the three switches (applications, onboarding steps, failed Amazon syncs)
   save as soon as they change; "Send a test message" posts to the channel straight away, so a wrong URL shows at
   once. */
import { useRef, useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/ui/Icon';
import { submit } from '@/lib/actions';
import { saveDiscordSettings, sendDiscordTest } from '@/lib/actions/forms';

export function DiscordSettings({
  webhookUrl,
  onApplication,
  onStep,
  onSyncFail = true,
}: {
  webhookUrl: string;
  onApplication: boolean;
  onStep: boolean;
  onSyncFail?: boolean;
}) {
  const toast = useToast();
  const url = useRef<HTMLInputElement>(null);
  const [app, setApp] = useState(onApplication);
  const [step, setStep] = useState(onStep);
  const [sync, setSync] = useState(onSyncFail);
  const [busy, setBusy] = useState(false);
  const flags = (a = app, s = step, y = sync) => ({
    on_application: a ? 'on' : '',
    on_step: s ? 'on' : '',
    on_sync_fail: y ? 'on' : '',
  });

  async function saveFlag(next: { a?: boolean; s?: boolean; y?: boolean }) {
    const a = next.a ?? app;
    const s = next.s ?? step;
    const y = next.y ?? sync;
    setApp(a);
    setStep(s);
    setSync(y);
    if (await submit(saveDiscordSettings, flags(a, s, y))) toast('Saved');
    else {
      setApp(app);
      setStep(step);
      setSync(sync);
    }
  }

  return (
    <>
      <div className="a-field">
        <label className="a-field__label" htmlFor="dc-hook">
          Webhook URL
        </label>
        <input
          ref={url}
          className="a-input"
          id="dc-hook"
          name="discord_webhook_url"
          type="url"
          defaultValue={webhookUrl}
          placeholder="https://discord.com/api/webhooks/..."
          aria-describedby="dc-hook-help"
        />
        <p className="a-field__help" id="dc-hook-help">
          Create a webhook in your Discord channel&apos;s Integrations settings and paste its URL here.
        </p>
      </div>
      <div className="m-switches">
        <label className="a-switch">
          <input type="checkbox" role="switch" checked={app} onChange={(e) => saveFlag({ a: e.target.checked })} />
          <span className="a-switch__label">New creator application</span>
        </label>
        <label className="a-switch">
          <input type="checkbox" role="switch" checked={step} onChange={(e) => saveFlag({ s: e.target.checked })} />
          <span className="a-switch__label">Onboarding step finished</span>
        </label>
        <label className="a-switch">
          <input type="checkbox" role="switch" checked={sync} onChange={(e) => saveFlag({ y: e.target.checked })} />
          <span className="a-switch__label">Amazon sync failed</span>
        </label>
      </div>
      <div className="m-card__actions">
        <button
          type="button"
          className="a-button -primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await submit(saveDiscordSettings, { discord_webhook_url: url.current?.value ?? '', ...flags() });
            setBusy(false);
            if (ok) toast('Saved');
          }}
        >
          Save
        </button>
        <button
          type="button"
          className="a-button -secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await submit(sendDiscordTest);
            setBusy(false);
            if (ok) toast('Test message sent to Discord');
          }}
        >
          <Icon name="i-discord" />
          Send a test message
        </button>
      </div>
    </>
  );
}

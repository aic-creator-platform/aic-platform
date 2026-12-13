'use client';
/* AIC Creator Platform: sync alerts: email someone when a brand's sync fails. The switch and the recipients are saved
   together by Save. */
import { useRef, useState } from 'react';
import { SaveButton } from '@/components/ui/SaveButton';
import { saveSyncAlerts } from '@/lib/actions/forms';

export function SyncAlerts({ enabled, recipients }: { enabled: boolean; recipients: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [on, setOn] = useState(enabled);
  return (
    <section className="m-card o-alerts" aria-labelledby="al-title">
      <h2 className="o-settings__title" id="al-title">
        Alerts
      </h2>
      <label className="a-switch">
        <input type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.currentTarget.checked)} />
        <span className="a-switch__label">Email me when a brand&apos;s sync fails</span>
      </label>
      <div className="a-field">
        <label className="a-field__label" htmlFor="al-to">
          Recipients
        </label>
        <input
          ref={input}
          className="a-input"
          id="al-to"
          name="alert_recipients"
          type="text"
          defaultValue={recipients}
        />
      </div>
      <div className="m-card__actions">
        <SaveButton
          className="a-button -primary"
          action={saveSyncAlerts}
          fields={() => ({ alert_recipients: input.current?.value ?? '', alert_enabled: String(on) })}
        >
          Save
        </SaveButton>
      </div>
    </section>
  );
}

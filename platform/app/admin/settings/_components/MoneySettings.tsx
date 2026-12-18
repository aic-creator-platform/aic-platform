'use client';
/* AIC Creator Platform: the money rules (Settings, Money): which sales commission is paid on, how long after a
   month is final its statements lock, and the timezone days are counted in. Saving works out the open statements
   again; locked and paid ones never change. */
import { useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { Dropdown } from '@/components/ui/Dropdown';
import { fieldsOf, submit } from '@/lib/actions';
import { saveMoneySettings } from '@/lib/actions/forms';

const ZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Toronto',
  'America/Mexico_City',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
];

export function MoneySettings({
  base,
  lockAfterDays,
  timezone,
}: {
  base: 'promoted' | 'total';
  lockAfterDays: number;
  timezone: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const ok = await submit(saveMoneySettings, fieldsOf(e.currentTarget));
    setBusy(false);
    if (ok) toast('Saved. Open statements are being worked out again.');
  }

  return (
    <form className="o-auth__fields" noValidate onSubmit={save}>
      <fieldset className="a-field">
        <legend className="a-field__label">Commission is paid on</legend>
        <div className="m-choices">
          <label className="m-choice">
            <input type="radio" name="base" value="promoted" defaultChecked={base === 'promoted'} />
            Sales of the campaign&apos;s product
          </label>
          <label className="m-choice">
            <input type="radio" name="base" value="total" defaultChecked={base === 'total'} />
            Sales of any of the brand&apos;s products after the click (brand halo included)
          </label>
        </div>
      </fieldset>
      <div className="a-field">
        <label className="a-field__label" htmlFor="ms-lock">
          Lock statements, days after a month is final
        </label>
        <input
          className="a-input"
          id="ms-lock"
          name="lock_after_days"
          type="text"
          inputMode="numeric"
          defaultValue={String(lockAfterDays)}
          aria-describedby="ms-lock-help"
        />
        <p className="a-field__help" id="ms-lock-help">
          A month is final 14 days after it ends (Amazon&apos;s attribution window). Its statements can be locked this
          many days later. 0 to 60.
        </p>
      </div>
      <div className="a-field">
        <label className="a-field__label" htmlFor="ms-tz">
          Timezone for days and months
        </label>
        <Dropdown
          id="ms-tz"
          name="timezone"
          defaultValue={timezone}
          options={zones.map((z) => ({ value: z, label: z }))}
        />
      </div>
      <div className="m-card__actions">
        <button type="submit" className="a-button -primary" disabled={busy}>
          Save money settings
        </button>
      </div>
    </form>
  );
}

'use client';
/* AIC Creator Platform: the creator's profile: about you, social accounts, placements and the payout email. Save
   checks the email and that at least one placement stays on, then saves. */
import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { ROUTES } from '@/lib/routes';
import { useToast } from '@/components/providers/ToastProvider';
import type { SocialConnection } from '@/lib/types';
import { useSession } from '@/components/session/useSession';
import { fieldsOf, submit } from '@/lib/actions';
import { saveProfile } from '@/lib/actions/forms';
import { useFormCheck } from '@/lib/hooks/useFormCheck';

const RULES = {
  email: { error: 'Enter an email we can reply to.' },
  placements: { error: 'Choose at least one.', group: true },
};

export function ProfileForm({
  me,
  placeTiles,
  connections,
}: {
  me: { name: string; email: string; payoutEmail?: string; payoutMethod?: 'paypal' | 'wise' | 'bank' };
  placeTiles: ReactNode;
  connections: SocialConnection[];
}) {
  const toast = useToast();
  const check = useFormCheck(RULES);
  /* the signed-in account's name and email; the creator record's until the session is read */
  const session = useSession('creator');
  const save = async (e: FormEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form!;
    if (check.check(form) && (await submit(saveProfile, fieldsOf(form)))) toast('Saved');
  };
  return (
    <form className="o-profile" noValidate onInput={check.onInput} onSubmit={(e) => e.preventDefault()}>
      <section className="m-card o-profile__sec" aria-labelledby="pf-about">
        <h2 className="o-settings__title" id="pf-about">
          About you
        </h2>
        <div className="m-fieldRow o-profile__fields">
          <div className="a-field">
            <label className="a-field__label" htmlFor="pf-name">
              Name
            </label>
            <input
              className="a-input"
              id="pf-name"
              name="name"
              type="text"
              autoComplete="name"
              key={session.name}
              defaultValue={session.name}
            />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor="pf-email">
              Email
            </label>
            <input
              className="a-input"
              id="pf-email"
              name="email"
              type="email"
              autoComplete="email"
              key={session.email}
              defaultValue={session.email}
              readOnly
              aria-invalid={check.invalid('email')}
              aria-describedby="pf-email-err"
            />
            <p className="a-field__error" id="pf-email-err">
              {check.error('email')}
            </p>
          </div>
        </div>
      </section>
      <section className="m-card o-profile__sec" id="accounts" aria-labelledby="pf-social">
        <h2 className="o-settings__title" id="pf-social">
          Accounts
        </h2>
        <p className="o-profile__acc">
          {connections
            .map(
              (c) =>
                c.platform +
                (c.status === 'connected' ? ' connected' : c.status === 'expired' ? ' expired' : ' not connected'),
            )
            .join(', ')}
          <Link className="a-button -secondary -sm" href={ROUTES.creatorAccounts}>
            Manage accounts
          </Link>
        </p>
      </section>
      <section className="m-card o-profile__sec" aria-labelledby="pf-place">
        <h2 className="o-settings__title" id="pf-place">
          Placements you use
        </h2>
        <fieldset className="a-field o-profile__fields" aria-describedby="pf-place-err">
          <legend className="sr-only">Placements you use</legend>
          {placeTiles}
          <p className="a-field__error" id="pf-place-err">
            {check.error('placements')}
          </p>
        </fieldset>
      </section>
      <section className="m-card o-profile__sec" id="payout" aria-labelledby="pf-pay">
        <h2 className="o-settings__title" id="pf-pay">
          Payout details
        </h2>
        <fieldset className="a-field o-profile__fields">
          <legend className="a-field__label">How you&apos;re paid</legend>
          <div className="m-choices -row">
            {(
              [
                ['paypal', 'PayPal'],
                ['wise', 'Wise'],
                ['bank', 'Bank transfer'],
              ] as const
            ).map(([v, label]) => (
              <label className="m-choice" key={v}>
                <input
                  type="radio"
                  name="payout_method"
                  value={v}
                  defaultChecked={(me.payoutMethod ?? 'paypal') === v}
                />
                {label}
              </label>
            ))}
          </div>
          <p className="a-field__help">
            For a bank transfer, the AIC team contacts you at your payout email for the account details: they&apos;re
            never kept in the app.
          </p>
        </fieldset>
        <div className="a-field o-profile__fields">
          <label className="a-field__label" htmlFor="pf-pay-email">
            Payout email
          </label>
          <input
            className="a-input"
            id="pf-pay-email"
            name="payout_email"
            type="email"
            defaultValue={me.payoutEmail}
            aria-describedby="pf-pay-help"
          />
          <p className="a-field__help" id="pf-pay-help">
            The email AIC uses for your payouts.
          </p>
        </div>
      </section>
      <section className="m-card o-profile__sec" aria-labelledby="pf-pw">
        <h2 className="o-settings__title" id="pf-pw">
          Password
        </h2>
        <div className="o-profile__fields">
          {/* a reset link to their own email: the reset page needs the link's code, so it can't be opened directly */}
          <a className="a-button -secondary" href="/forgot-password">
            Change password
          </a>
        </div>
      </section>
      <div className="o-profile__acts">
        <a className="a-button -secondary" href="/sign-out">
          Sign out
        </a>
        <button className="a-button -primary" type="button" onClick={save}>
          Save changes
        </button>
      </div>
    </form>
  );
}

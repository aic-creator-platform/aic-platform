import type { Metadata } from 'next';
import { waysIn } from '@/lib/server/meta/provider';
import { SocialConnections } from '@/components/partials/SocialConnections';
import { CheckedInput, FieldError } from '@/components/ui/Form';
import { Icon } from '@/components/ui/Icon';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { StepForm, StepItem, StepSr, StepView, Steps } from '@/components/ui/Steps';
import { createCreatorAccount, saveCreatorAccounts, saveCreatorPayout } from '@/lib/actions/forms';
import { getCreatorOnboarding, getCreatorOnboardingForViewer } from '@/lib/data/invites';
import { listCreatorConnections } from '@/lib/data/journey';
import { getViewer } from '@/lib/server/viewer';
import { META_STATUS } from '@/lib/meta-status';
import { ROUTES } from '@/lib/routes';
import type { PlacementKind } from '@/lib/types';
import { OnboardingLinks } from './_components/OnboardingLinks';

/* The link in the invite or approval email carries ?t=<token>. Without a valid one the page says the link has
   expired and shows nothing else. The first step sends the token back (hidden field) to create the account and
   signs the creator in; the page then carries on from their session for the later steps. */

export const metadata: Metadata = {
  title: 'Get your links: AIC Creator Platform',
  description: 'Create your account, add your profile, choose your placements and get a tracking link for each one.',
  robots: { index: false },
};

const STEPS: [string, string][] = [
  ['account', 'Account'],
  ['profile', 'Profile'],
  ['placements', 'Placements'],
  ['links', 'Links'],
];
const ACCOUNT_RULES = { email: { error: 'Enter an email we can reply to.' } };
const PLACE_RULES = { placements: { error: 'Choose at least one.', group: true } };

const PLACES: [PlacementKind, string, string, string][] = [
  [
    'manychat',
    'i-chat',
    'ManyChat',
    'Links that ManyChat sends in your DMs, plus a link for your ManyChat growth tools.',
  ],
  ['facebook-bio-button', 'i-tap', 'Facebook bio button', 'The button on your Facebook profile or page.'],
  ['link-in-bio', 'i-bio', 'Link-in-bio', 'The link page in your bio.'],
];

export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string; meta?: string }> }) {
  const sp = await searchParams;
  // a valid invite token, or (after the first step spent it and signed them in) the creator's own session
  const inv = (await getCreatorOnboarding(sp.t)) ?? (await getCreatorOnboardingForViewer());
  if (!inv) return <ExpiredLink />;
  // back from Instagram or Facebook (?meta=...): the creator is signed in, so carry on at the profile step with the
  // accounts they just connected
  const v = await getViewer();
  const back = !!sp.meta && v?.role === 'creator' && !!v.creatorId;
  const connections =
    v?.role === 'creator' && v.creatorId
      ? await listCreatorConnections(v.creatorId)
      : [
          { platform: 'Instagram' as const, status: 'not-connected' as const },
          { platform: 'Facebook' as const, status: 'not-connected' as const },
        ];
  // no token means they're signed in with the account made already (or back from Instagram or Facebook): start after
  // the account step, never offer it again
  const start = back || !inv.token ? 'profile' : 'account';
  const startAt = STEPS.findIndex(([k]) => k === start);
  return (
    <main className="o-appMain -bare" id="main" tabIndex={-1}>
      <Steps initial={start} order={STEPS.map(([k]) => k)}>
        <div className="t-onboard -creator">
          <div className="o-onboard -phone">
            <ol className="m-progress" aria-label="Progress" data-steps="">
              {STEPS.map(([step, label], i) => (
                <StepItem
                  key={step}
                  step={step}
                  className={i < startAt ? 'm-progress__step is-done' : 'm-progress__step'}
                  startNow={step === start}
                >
                  <span>{label}</span>
                  <StepSr start={i === startAt ? ', Current step' : i < startAt ? ', Done' : ', Not started'} />
                </StepItem>
              ))}
            </ol>
            <div className="o-onboard__col">
              <StepView as="section" step="account" aria-labelledby="c-account">
                <h1 className="o-auth__title" id="c-account" tabIndex={-1}>
                  Create your account
                </h1>
                <p className="o-auth__lead">
                  {inv.campaign ? "You're joining " + inv.campaign + ' for ' + inv.brand + '.' : "You're joining AIC."}
                </p>
                <StepForm className="o-auth__fields" next="profile" rules={ACCOUNT_RULES} action={createCreatorAccount}>
                  {inv.token && <input type="hidden" name="t" value={inv.token} />}
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ca-name">
                      Full name
                    </label>
                    <input
                      className="a-input"
                      id="ca-name"
                      name="full_name"
                      type="text"
                      autoComplete="name"
                      defaultValue={inv.name}
                    />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ca-email">
                      Email
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ca-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      aria-describedby="ca-email-err"
                      defaultValue={inv.email}
                      readOnly
                    />
                    <FieldError name="email" id="ca-email-err" />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ca-pw">
                      Password
                    </label>
                    <PasswordInput id="ca-pw" name="password" autoComplete="new-password" />
                  </div>
                  <div className="o-onboard__pin">
                    <button className="a-button -primary -block" type="submit">
                      Continue
                    </button>
                  </div>
                </StepForm>
                <p className="o-auth__more">
                  <a className="a-link" href="/sign-in">
                    Already have an account? Sign in
                  </a>
                </p>
              </StepView>
              <StepView as="section" step="profile" aria-labelledby="c-profile">
                <h2 className="o-auth__title" id="c-profile" tabIndex={-1}>
                  Your profile
                </h2>
                <p className="o-auth__lead">
                  Connect the accounts you post from. Your followers then update on their own.
                </p>
                {/* back from Instagram or Facebook: say what happened, so a failed connect never looks like nothing */}
                {sp.meta && META_STATUS[sp.meta] ? (
                  <div className={'m-banner' + (sp.meta === 'connected' ? '' : ' -warn')} role="status">
                    <Icon name="i-info" />
                    <p className="m-banner__text">{META_STATUS[sp.meta]}</p>
                  </div>
                ) : null}
                <StepForm className="o-auth__fields" next="placements" action={saveCreatorAccounts}>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="cp-name">
                      Display name
                    </label>
                    <input className="a-input" id="cp-name" name="display_name" type="text" />
                  </div>
                  <div className="a-field">
                    <p className="a-field__label">Your accounts</p>
                    <SocialConnections
                      connections={connections}
                      returnTo="onboarding"
                      instagramLogin={waysIn().includes('instagram')}
                    />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="cp-pay">
                      Payout email
                    </label>
                    <input
                      className="a-input"
                      id="cp-pay"
                      name="payout_email"
                      type="email"
                      aria-describedby="cp-pay-help"
                    />
                    <p className="a-field__help" id="cp-pay-help">
                      The email AIC uses for your payouts.
                    </p>
                  </div>
                  <div className="o-onboard__pin">
                    <button className="a-button -primary -block" type="submit">
                      Continue
                    </button>
                  </div>
                </StepForm>
              </StepView>
              <StepView as="section" step="placements" aria-labelledby="c-place">
                <h2 className="o-auth__title" id="c-place" tabIndex={-1}>
                  Where will you share your links?
                </h2>
                <p className="o-auth__lead">
                  Pick every placement you use. You get a separate link for each one, and each can have its own
                  commission rate.
                </p>
                <StepForm className="o-auth__fields" next="links" rules={PLACE_RULES} action={saveCreatorPayout} picks>
                  <fieldset className="a-field" aria-describedby="c-place-err">
                    <legend className="sr-only">Where will you share your links?</legend>
                    <div className="m-placeTiles">
                      {PLACES.map(([value, icon, name, desc]) => (
                        <label key={value} className="m-placeTile">
                          <span className="a-iconTile">
                            <Icon name={icon} />
                          </span>
                          <span>
                            <span className="m-placeTile__name">{name}</span>
                            <span className="m-placeTile__desc">{desc}</span>
                            {inv.rates && (
                              <span className="m-placeTile__rate">{inv.rates[value] + '% commission on sales'}</span>
                            )}
                          </span>
                          <input type="checkbox" name="placements" value={value} defaultChecked />
                        </label>
                      ))}
                    </div>
                    <FieldError name="placements" id="c-place-err" />
                  </fieldset>
                  <div className="o-onboard__pin">
                    <button className="a-button -primary -block" type="submit">
                      Get my links
                    </button>
                  </div>
                </StepForm>
              </StepView>
              <StepView as="section" step="links" aria-labelledby="c-links">
                <h2 className="o-auth__title" id="c-links" tabIndex={-1}>
                  Your links are ready
                </h2>
                <p className="o-auth__lead">
                  Copy each link into the placement it&apos;s named for, so every sale is counted in the right place.
                </p>
                <OnboardingLinks />
                <div className="o-onboard__pin">
                  <a className="a-button -primary -block" href={ROUTES.creator}>
                    Go to your dashboard
                  </a>
                </div>
              </StepView>
            </div>
          </div>
        </div>
      </Steps>
    </main>
  );
}

function ExpiredLink() {
  return (
    <main className="o-appMain -bare" id="main" tabIndex={-1}>
      <div className="t-auth u-onNavy">
        <div className="o-auth">
          <div className="o-auth__form u-onLight">
            <h1 className="o-auth__title">This link has expired</h1>
            <p className="o-auth__lead">
              It may have been used already, or it&apos;s more than 7 days old. Ask the AIC team for a new one, or sign
              in if you already have an account.
            </p>
            <a className="a-button -primary -block" href={ROUTES.signIn}>
              Sign in
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}

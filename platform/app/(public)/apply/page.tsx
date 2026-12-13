import type { Metadata } from 'next';
import { CheckedInput, FieldError } from '@/components/ui/Form';
import { Glyph } from '@/components/partials/SocialConnections';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { StepForm, StepItem, StepSr, StepView, Steps } from '@/components/ui/Steps';
import { applyAsCreator } from '@/lib/actions/forms';
import { OG_IMAGE } from '@/lib/site';

const DESCRIPTION =
  'Tell AIC where you post and how you send people to Amazon. Approved creators can join brand campaigns and get a tracking link for each placement.';

export const metadata: Metadata = {
  title: 'Apply as a creator: AIC Creator Platform',
  description: DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'Apply as a creator: AIC Creator Platform',
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const RULES = {
  full_name: { error: 'Enter your name.' },
  email: { error: 'Enter an email we can reply to.' },
  handle: { error: 'Enter the handle you post from.' },
  placements: { error: 'Choose at least one.', group: true },
};

/* the three places a creator can share a link: one chip each */
const PLACES: [string, string, string][] = [
  ['manychat', 'i-chat', 'ManyChat'],
  ['link-in-bio', 'i-bio', 'Link-in-bio'],
  ['facebook-bio-button', 'i-tap', 'Facebook bio button'],
];

/* what happens after you apply, in the order it happens */
const NEXT: [string, string][] = [
  ['i-check', 'The AIC team reviews your application'],
  ['i-flag', 'Brands invite you to their campaigns'],
  ['i-link', 'You get a tracking link for each placement'],
];

const CHECKLIST: [string, string][] = [
  ['form', 'Received'],
  ['received', 'Under review'],
  ['approved', 'Approved'],
];

export default function Page() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="t-public u-onNavy">
        <div className="u-container o-joinPage">
          <Steps initial="form" order={CHECKLIST.map(([k]) => k)}>
            {/* one composed screen: the pitch on the left and a short form on the right */}
            <StepView step="form" className="o-join">
              <div className="o-join__intro">
                <h1 className="o-join__title">Apply as a creator</h1>
                <p className="o-join__lead">
                  Tell us where you post and where you share links. The AIC team reviews every application.
                </p>
              </div>
              <ol className="o-join__next" aria-label="What happens next">
                {NEXT.map(([icon, text]) => (
                  <li key={text}>
                    <span className="a-iconTile">
                      <Icon name={icon} />
                    </span>
                    {text}
                  </li>
                ))}
              </ol>
              <StepForm className="o-join__card u-onLight" next="received" rules={RULES} action={applyAsCreator}>
                <div className="m-fieldRow">
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ap-name">
                      Full name
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ap-name"
                      name="full_name"
                      type="text"
                      autoComplete="name"
                      aria-describedby="ap-name-err"
                    />
                    <FieldError name="full_name" id="ap-name-err" />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ap-email">
                      Email
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ap-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      aria-describedby="ap-email-err"
                    />
                    <FieldError name="email" id="ap-email-err" />
                  </div>
                </div>
                <div className="m-fieldRow o-join__account">
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ap-platform">
                      Platform
                    </label>
                    <Dropdown
                      id="ap-platform"
                      name="platform"
                      defaultValue="Instagram"
                      options={[
                        { value: 'Instagram', label: 'Instagram', icon: <Glyph platform="Instagram" /> },
                        { value: 'Facebook', label: 'Facebook', icon: <Glyph platform="Facebook" /> },
                      ]}
                    />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ap-handle">
                      Handle
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ap-handle"
                      name="handle"
                      type="text"
                      autoComplete="off"
                      placeholder="@"
                      aria-describedby="ap-handle-err"
                    />
                    <FieldError name="handle" id="ap-handle-err" />
                  </div>
                </div>
                <fieldset className="a-field" aria-describedby="ap-place-err">
                  <legend className="a-field__label">Where you share links</legend>
                  <div className="m-picks">
                    {PLACES.map(([value, icon, name]) => (
                      <label key={value} className="m-pick">
                        <input type="checkbox" name="placements" value={value} />
                        <Icon name={icon} />
                        {name}
                      </label>
                    ))}
                  </div>
                  <FieldError name="placements" id="ap-place-err" />
                </fieldset>
                <button className="a-button -primary -block o-join__submit" type="submit">
                  Send application
                  <Icon name="i-arrow" className="a-svg a-button__arrow" />
                </button>
              </StepForm>
            </StepView>
            {/* Application received (also what open applicants see after onboarding) */}
            <StepView step="received" className="o-joinDone">
              <div className="o-joinDone__intro">
                <span className="a-status -settling">Pending review</span>
                <h2 className="o-join__title" tabIndex={-1}>
                  Thanks, your application is in
                </h2>
                <p className="o-join__lead">
                  The AIC team reviews each application. Once you&apos;re approved, you can accept campaign invites and
                  get your links.
                </p>
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- plain anchor on purpose: every route loads in full (Home's load sequence runs from the head script) */}
                <a className="a-link o-joinDone__back" href="/">
                  Back to home
                </a>
              </div>
              {/* the right half: where the application is, and what comes next */}
              <div className="o-join__card o-joinDone__card u-onLight">
                <p className="o-joinDone__cardTitle">Your application</p>
                <ol className="m-checklist__list o-joinDone__steps" data-steps="">
                  {CHECKLIST.map(([step, label]) => (
                    <StepItem key={step} step={step} className="m-checklist__item">
                      <span className="m-checklist__tile">
                        <Icon name="i-check" />
                      </span>
                      <span>
                        {label}
                        <StepSr />
                      </span>
                    </StepItem>
                  ))}
                </ol>
                <ul className="o-joinDone__next">
                  {NEXT.map(([icon, text]) => (
                    <li key={text}>
                      <span className="a-iconTile">
                        <Icon name={icon} />
                      </span>
                      {text}
                    </li>
                  ))}
                </ul>
                <p className="o-joinDone__note">We&apos;ll email you as soon as it&apos;s reviewed.</p>
              </div>
            </StepView>
          </Steps>
        </div>
      </div>
    </main>
  );
}
